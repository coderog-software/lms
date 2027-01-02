import { randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Worker } from '../src/modules/jobs/index.js';
import {
  addPerson,
  APP_URL,
  asOwner,
  caller,
  freshTenant,
  OWNER_URL,
  startApp,
  type TestTenant,
  withClient,
} from './support.js';

/** The mailbox from compose.test.yaml. */
const MAILBOX = process.env.TEST_MAILBOX ?? 'http://127.0.0.1:8025';

let app: NestFastifyApplication;
let single: NestFastifyApplication;
let tenant: TestTenant;

beforeAll(async () => {
  tenant = await freshTenant();
  const mail = { SMTP_URL: 'smtp://127.0.0.1:1025', MAIL_FROM: 'lms@example.com' };
  app = await startApp(mail);
  single = await startApp({ ...mail, TENANCY_MODE: 'single', SINGLE_TENANT_SLUG: tenant.slug });
});
afterAll(() => Promise.all([app.close(), single.close()]));

const workUntilEmpty = async (server = app) => {
  while (await server.get(Worker).runOne());
};

interface Mail {
  Subject: string;
  Text: string;
  From: { Name: string; Address: string };
}
async function mailTo(address: string): Promise<Mail[]> {
  const search = await fetch(
    `${MAILBOX}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`,
  );
  const { messages } = (await search.json()) as { messages: { ID: string }[] };
  return Promise.all(
    messages.map(
      async ({ ID }) => (await (await fetch(`${MAILBOX}/api/v1/message/${ID}`)).json()) as Mail,
    ),
  );
}
const jobs = () =>
  withClient(OWNER_URL, async (client) => {
    const { rows } = await client.query<{
      payload: object;
      attempts: number;
      last_error: string;
      failed_at: Date | null;
    }>('SELECT * FROM jobs WHERE tenant_id = $1', [tenant.id]);
    return rows;
  });

it('invites people by email in their own language, with a link that works', async () => {
  const owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
  const email = `si-${tenant.slug}@example.com`;
  const reply = await owner.call('POST', '/users', {
    displayName: 'සුනිල්',
    email,
    locale: 'si',
    assignments: [{ role: { preset: 'student' }, orgUnitId: null }],
  });
  expect(reply.json()).toMatchObject({ accessLink: null });
  expect(JSON.stringify(await jobs())).not.toMatch(/token|http|example\.com/);
  await workUntilEmpty();

  const [mail] = await mailTo(email);
  expect(mail).toMatchObject({
    From: { Name: `Tenant ${tenant.slug}`, Address: 'lms@example.com' },
  });
  expect(mail!.Text).toContain('මුරපදය');
  const link = new URL(/http\S+/.exec(mail!.Text)![0]);
  expect(link.origin).toBe(`http://${tenant.host}`);
  const payload = { token: link.hash.slice(1), password: 'a much better one' };
  expect((await caller(app, tenant.host)('POST', '/auth/password', payload)).statusCode).toBe(204);
  expect(await jobs()).toEqual([]);
});

it('emails a reset link only to people with an account, and never says which', async () => {
  const email = `reset-${tenant.slug}@example.com`;
  await addPerson(app, tenant, [{ preset: 'student' }], { email });
  const ask = (address: string) =>
    caller(app, tenant.host)('POST', '/auth/password-reset', { email: address });
  const [known, unknown] = [await ask(email), await ask(`x${email}`)];
  expect([known.statusCode, known.body]).toEqual([202, '']);
  expect([unknown.statusCode, unknown.body]).toEqual([202, '']);
  await workUntilEmpty();
  expect(await mailTo(email)).toHaveLength(1);
  expect(await mailTo(`x${email}`)).toHaveLength(0);

  for (let i = 0; i < 4; i += 1) await ask(email);
  expect((await ask(email)).statusCode).toBe(429);
  await workUntilEmpty();
});

it('ignores a forged address in single mode', async () => {
  const email = `single-${tenant.slug}@example.com`;
  await addPerson(single, tenant, [{ preset: 'student' }], { email });
  await caller(single, 'evil.example')('POST', '/auth/password-reset', { email });
  await workUntilEmpty(single);
  const [mail] = await mailTo(email);
  expect(mail!.Text).toContain('http://lms.test/set-password#');
  expect(mail!.Text).not.toContain('evil.example');
});

it('tries a failed job again later and gives up after five attempts', async () => {
  await asOwner(tenant, (client) => client.query(`SELECT enqueue_job('no.such.job', '{}')`));
  await workUntilEmpty();
  expect(await jobs()).toMatchObject([
    { attempts: 1, failed_at: null, last_error: 'Nothing handles no.such.job jobs' },
  ]);
  for (let i = 0; i < 5; i += 1) {
    await withClient(OWNER_URL, (c) =>
      c.query('UPDATE jobs SET run_at = now() WHERE tenant_id = $1', [tenant.id]),
    );
    await workUntilEmpty();
  }
  expect(await jobs()).toMatchObject([{ attempts: 5, failed_at: expect.any(Date) as Date }]);
});

it('gives each job to one worker', async () => {
  const own = await freshTenant();
  await asOwner(own, (client) =>
    client.query(`SELECT enqueue_job('no.such.job', '{}') FROM generate_series(1, 20)`),
  );
  await Promise.all(Array.from({ length: 8 }, () => workUntilEmpty()));
  const { rows } = await withClient(OWNER_URL, (c) =>
    c.query('SELECT DISTINCT attempts FROM jobs WHERE tenant_id = $1', [own.id]),
  );
  expect(rows).toEqual([{ attempts: 1 }]);
});

describe('signing up', () => {
  const platform = () => caller(app, 'lms.test');
  const open = (value: boolean) =>
    withClient(OWNER_URL, (client) =>
      client.query('UPDATE platform_settings SET signup_open = $1', [value]),
    );
  const request = (slug: string) => ({
    name: 'Kumari Science',
    slug,
    type: 'individual_tutor',
    locale: 'ta',
    timeZone: 'Asia/Colombo',
    currency: 'LKR',
    ownerName: 'Kumari',
    ownerEmail: `${slug}@example.com`,
  });
  const newSlug = () => `s-${randomBytes(6).toString('hex')}`;
  const linkFor = async (slug: string) => {
    // Sign-ups belong to no organization, so the worker of another test file can take this one.
    // It has no mail server and puts the job off, so make it due again until the email is there.
    const mail = await vi.waitFor(
      async () => {
        await withClient(OWNER_URL, (client) =>
          client.query(
            `UPDATE jobs SET run_at = now() FROM platform_signups s
             WHERE type = 'mail.signup' AND failed_at IS NULL
               AND payload->>'signupId' = s.id::text AND s.request->>'ownerEmail' = $1`,
            [`${slug}@example.com`],
          ),
        );
        await workUntilEmpty();
        const [found] = await mailTo(`${slug}@example.com`);
        expect(found).toBeDefined();
        return found!;
      },
      { timeout: 10_000, interval: 100 },
    );
    const link = new URL(/http\S+/.exec(mail.Text)![0]);
    expect(link.href).toMatch(/^http:\/\/lms\.test\/confirm#/);
    return link.hash.slice(1);
  };
  const confirm = (token: string, extra: object = {}) =>
    platform()('POST', '/platform/signup/confirm', {
      token,
      password: 'a much better one',
      ...extra,
    });

  it('is closed until a super admin opens it', async () => {
    await open(false);
    const reply = await platform()('POST', '/platform/signup', request(newSlug()));
    expect(reply.json()).toMatchObject({ status: 403, code: 'signup_closed' });
  });

  it('gives a new tutor their own site after they confirm their address', async () => {
    await open(true);
    const slug = newSlug();
    const reply = await platform()('POST', '/platform/signup', request(slug));
    expect([reply.statusCode, reply.body]).toEqual([202, '']);
    // Nothing exists before the address is confirmed.
    const site = caller(app, `${slug}.lms.test`);
    expect((await site('GET', '/site')).statusCode).toBe(404);

    const token = await linkFor(slug);
    const weak = await confirm(token, { password: 'password123' });
    expect(weak.json()).toMatchObject({ code: 'weak_password' });
    const replies = await Promise.all([confirm(token), confirm(token)]);
    expect(replies.map((item) => item.statusCode).sort()).toEqual([200, 410]);
    const done = replies.find((item) => item.statusCode === 200)!;
    expect(done.json()).toEqual({ url: `http://${slug}.lms.test/login` });

    expect((await site('GET', '/site')).json()).toMatchObject({
      name: 'Kumari Science',
      defaultLocale: 'ta',
    });
    const login = await site('POST', '/auth/login', {
      identifier: `${slug}@example.com`,
      password: 'a much better one',
    });
    const owner = caller(app, `${slug}.lms.test`, login.cookies[0]!.value);
    expect((await owner('GET', '/organization/settings')).statusCode).toBe(200);
  });

  it('lets people choose another address when theirs was taken in the meantime', async () => {
    await open(true);
    const slug = newSlug();
    await platform()('POST', '/platform/signup', request(slug));
    const token = await linkFor(slug);
    await withClient(OWNER_URL, (client) =>
      client.query(
        `INSERT INTO tenants (cell_id, slug, name, type) VALUES ('main', $1, 'Faster', 'institute')`,
        [slug],
      ),
    );
    const taken = await platform()('POST', '/platform/signup', request(slug));
    expect(taken.json()).toMatchObject({ code: 'slug_taken' });
    expect((await confirm(token)).json()).toMatchObject({ code: 'slug_taken' });
    expect((await confirm(token, { slug: `${slug}-2` })).statusCode).toBe(200);
  });
});

it('cannot queue work without a tenant', async () => {
  await withClient(APP_URL, async (client) => {
    await expect(client.query(`SELECT enqueue_job('x', '{}')`)).rejects.toThrow();
  });
});

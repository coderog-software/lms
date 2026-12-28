import { randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  NewOrganizationResult,
  NewPlatformAdminResult,
  OrganizationDetail,
  OrganizationList,
  PlatformAdminList,
  PlatformAuditList,
  PlatformRole,
  TwoFactorSetup,
} from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { invitePlatformAdmin } from '../src/cli/people.js';
import { hashPassword, hashToken, newToken } from '../src/modules/identity/index.js';
import {
  appCode,
  addPerson,
  caller,
  freshTenant,
  OWNER_URL,
  PASSWORD,
  startApp,
  withClient,
} from './support.js';

const PLATFORM = 'lms.test';
const NOBODY = '00000000-0000-7000-8000-000000000000';
type Call = ReturnType<typeof caller>;
interface Admin {
  id: string;
  email: string;
  token: string;
  call: Call;
}

let app: NestFastifyApplication;
let boss: Admin;
let helper: Admin;

beforeAll(async () => {
  app = await startApp();
  [boss, helper] = await Promise.all([addAdmin('super_admin'), addAdmin('platform_admin')]);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await app.close();
});

const passwordHash = hashPassword(PASSWORD);
const visitor: Call = (...args) => caller(app, PLATFORM)(...args);

/** Someone already signed in, with two-factor login on unless told otherwise. */
async function addAdmin(role: PlatformRole, twoFactor = true): Promise<Admin> {
  const token = newToken();
  const email = `${randomBytes(6).toString('hex')}@example.com`;
  const id = await withClient(OWNER_URL, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO platform_admins (display_name, email, role, status, password_hash, totp_enabled_at)
       VALUES ($1, $1, $2, 'active', $3, CASE WHEN $4 THEN now() END) RETURNING id`,
      [email, role, await passwordHash, twoFactor],
    );
    await client.query(
      `INSERT INTO platform_sessions (admin_id, token_hash, expires_at)
       VALUES ($1, $2, now() + interval '1 hour')`,
      [rows[0]!.id, hashToken(token)],
    );
    return rows[0]!.id;
  });
  return { id, email, token, call: caller(app, PLATFORM, token) };
}

const organization = (slug = `o-${randomBytes(6).toString('hex')}`) => ({
  name: `Organization ${slug}`,
  slug,
  type: 'institute',
  locale: 'en',
  timeZone: 'Asia/Colombo',
  currency: 'LKR',
  ownerName: 'New Owner',
  ownerEmail: 'owner@example.com',
});
const code = async (reply: ReturnType<Call>) => {
  const { statusCode, body } = await reply;
  return [statusCode, body ? (JSON.parse(body) as { code?: string }).code : undefined];
};

describe('signing in to the platform', () => {
  it('starts from the command line and always needs two-factor login', async () => {
    vi.stubEnv('TENANCY_MODE', 'multi');
    vi.stubEnv('BASE_DOMAIN', PLATFORM);
    vi.stubEnv('PUBLIC_URL', `https://${PLATFORM}`);
    const email = `${randomBytes(6).toString('hex')}@example.com`;
    const { url } = await withClient(OWNER_URL, (client) =>
      invitePlatformAdmin(client, { name: 'First Admin', email }),
    );
    expect(url).toMatch(/^https:\/\/lms\.test\/set-password#/);
    const token = url.split('#')[1]!;
    const choose = (password: string) =>
      visitor('POST', '/platform/auth/password', { token, password });
    expect(await code(choose('password123'))).toEqual([422, 'weak_password']);
    expect((await choose(PASSWORD)).statusCode).toBe(204);
    expect(await code(choose(PASSWORD))).toEqual([410, 'link_expired']);

    const login = () =>
      visitor('POST', '/platform/auth/login', { identifier: email, password: PASSWORD });
    const first = await login();
    const call = caller(app, PLATFORM, first.cookies[0]!.value);
    expect(await code(call('GET', '/platform/organizations'))).toEqual([
      403,
      'two_factor_setup_required',
    ]);
    expect((await call('GET', '/platform/auth/session')).json()).toMatchObject({
      role: 'super_admin',
      twoFactorSetupRequired: true,
    });

    const setup = await call('POST', '/platform/me/two-factor/setup', { password: PASSWORD });
    const { secret } = setup.json<TwoFactorSetup>();
    const on = await call('POST', '/platform/me/two-factor/enable', { code: appCode(secret, -1) });
    expect(on.statusCode).toBe(200);
    expect((await call('GET', '/platform/organizations')).statusCode).toBe(200);

    const { challenge } = (await login()).json<{ challenge: string }>();
    const finish = (value: string) =>
      visitor('POST', '/platform/auth/two-factor', { challenge, code: value });
    expect(await code(finish('wrong-code'))).toEqual([401, 'invalid_code']);
    const replies = await Promise.all([finish(appCode(secret)), finish(appCode(secret))]);
    expect(replies.map((reply) => reply.statusCode).sort()).toEqual([200, 401]);
  });

  it('gives the same answer for a wrong address and a wrong password, and limits guessing', async () => {
    const admin = await addAdmin('platform_admin');
    const guess = (identifier: string) =>
      visitor('POST', '/platform/auth/login', { identifier, password: 'wrong' });
    const [known, unknown] = [await guess(admin.email), await guess('nobody@example.com')];
    expect({ ...known.json<object>(), requestId: '' }).toEqual({
      ...unknown.json<object>(),
      requestId: '',
    });
    for (let i = 0; i < 4; i += 1) await guess(admin.email);
    expect(await code(guess(admin.email))).toEqual([429, 'too_many_attempts']);
  });

  it('is completely separate from the organizations', async () => {
    const tenant = await freshTenant();
    const owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
    // The platform's pages do not exist on an organization's address, nor the other way round.
    expect(await code(owner.call('GET', '/platform/organizations'))).toEqual([404, 'not_found']);
    expect(
      await code(caller(app, tenant.host, boss.token)('GET', '/platform/organizations')),
    ).toEqual([404, 'not_found']);
    expect(await code(caller(app, tenant.host, boss.token)('GET', '/users'))).toEqual([
      401,
      'not_signed_in',
    ]);
    expect(await code(boss.call('GET', '/users'))).toEqual([404, 'not_found']);
    expect(await code(boss.call('GET', '/site'))).toEqual([404, 'not_found']);
  });

  it('does not exist on a server for one organization', async () => {
    const single = await startApp({ TENANCY_MODE: 'single', SINGLE_TENANT_SLUG: 'nimali' });
    const reply = await caller(single, PLATFORM, boss.token)('GET', '/platform/organizations');
    expect(reply.statusCode).toBe(404);
    await single.close();
  });
});

describe('the two platform roles', () => {
  const BOTH = [
    ['GET', '/platform/overview'],
    ['GET', '/platform/organizations'],
    ['POST', '/platform/organizations', {}],
    ['GET', `/platform/organizations/${NOBODY}`],
    ['PUT', `/platform/organizations/${NOBODY}/status`, { status: 'active' }],
    ['GET', '/platform/auth/session'],
  ] as const;
  const SUPER_ONLY = [
    ['GET', '/platform/admins'],
    ['POST', '/platform/admins', {}],
    ['PATCH', `/platform/admins/${NOBODY}`, {}],
    ['POST', `/platform/admins/${NOBODY}/access-link`],
    ['DELETE', `/platform/admins/${NOBODY}/two-factor`],
    ['GET', '/platform/settings'],
    ['PUT', '/platform/settings', {}],
    ['GET', '/platform/audit-logs'],
  ] as const;

  it.each(BOTH)('both may %s %s', async (method, url, payload?: object) => {
    for (const admin of [boss, helper]) {
      expect([200, 400, 404]).toContain((await admin.call(method, url, payload)).statusCode);
    }
  });
  it.each(SUPER_ONLY)('only a super admin may %s %s', async (method, url, payload?: object) => {
    expect([200, 400, 404]).toContain((await boss.call(method, url, payload)).statusCode);
    expect(await code(helper.call(method, url, payload))).toEqual([403, 'forbidden']);
  });
});

describe('organizations', () => {
  it('are opened with an owner who can sign in', async () => {
    const input = organization();
    const reply = await helper.call('POST', '/platform/organizations', input);
    expect(reply.statusCode).toBe(201);
    const { organization: created, accessLink } = reply.json<NewOrganizationResult>();
    expect(created).toMatchObject({
      status: 'active',
      url: `http://${input.slug}.lms.test/`,
      usage: { activePeople: 0, invitedPeople: 1, branches: 1, lastLoginAt: null },
    });
    const link = new URL(accessLink!.url);
    expect(link.host).toBe(`${input.slug}.lms.test`);
    const site = caller(app, link.host);
    await site('POST', '/auth/password', { token: link.hash.slice(1), password: PASSWORD });
    const login = await site('POST', '/auth/login', {
      identifier: input.ownerEmail,
      password: PASSWORD,
    });
    const owner = caller(app, link.host, login.cookies[0]!.value);
    expect((await owner('GET', '/organization/settings')).json()).toMatchObject({
      name: input.name,
      currency: 'LKR',
    });
    expect((await owner('GET', '/audit-logs')).statusCode).toBe(200);
  });

  it('refuse an address that is taken, reserved or not valid', async () => {
    const input = organization();
    await helper.call('POST', '/platform/organizations', input);
    expect(await code(helper.call('POST', '/platform/organizations', input))).toEqual([
      409,
      'slug_taken',
    ]);
    for (const slug of ['www', 'admin', 'a', '-abc', 'a.b', 'ab_c', 'x'.repeat(41)]) {
      const attempt = helper.call('POST', '/platform/organizations', { ...input, slug });
      expect(await code(attempt)).toEqual([400, 'invalid_input']);
    }
  });

  it('are closed at once when suspended, and work again when reopened', async () => {
    const tenant = await freshTenant();
    const owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
    const change = (status: string, note = '') =>
      helper.call('PUT', `/platform/organizations/${tenant.id}/status`, { status, note });
    expect((await owner.call('GET', '/users')).statusCode).toBe(200);

    const suspended = await change('suspended', 'Unpaid invoice');
    expect(suspended.json<OrganizationDetail>()).toMatchObject({
      status: 'suspended',
      statusNote: 'Unpaid invoice',
    });
    const refused = await owner.call('GET', '/users');
    expect(refused.json()).toMatchObject({ code: 'tenant_suspended' });
    expect(refused.body).not.toContain('Unpaid');

    await change('active');
    expect((await owner.call('GET', '/users')).statusCode).toBe(200);
    const { items } = (
      await boss.call('GET', '/platform/audit-logs?limit=100')
    ).json<PlatformAuditList>();
    const mine = items.filter((item) => item.targetName === `Tenant ${tenant.slug}`);
    expect(mine.map((item) => item.action)).toEqual([
      'organization.reopened',
      'organization.suspended',
    ]);
  });

  it('can be searched and filtered, page by page', async () => {
    const word = randomBytes(5).toString('hex');
    for (const n of [1, 2, 3]) {
      await helper.call('POST', '/platform/organizations', organization(`${word}-${n}`));
    }
    const list = async (query: string) =>
      (await helper.call('GET', `/platform/organizations?${query}`)).json<OrganizationList>();
    const first = await list(`search=${word}&limit=2`);
    const second = await list(`search=${word}&limit=2&cursor=${first.nextCursor}`);
    expect([...first.items, ...second.items].map((item) => item.slug)).toEqual([
      `${word}-3`,
      `${word}-2`,
      `${word}-1`,
    ]);
    expect(second.nextCursor).toBeNull();
    expect((await list(`search=${word}&status=suspended`)).items).toEqual([]);
    expect((await list('search=learn.example.org')).items).toHaveLength(1);
  });

  it('never show the platform who is in them', async () => {
    const tenant = await freshTenant();
    const person = await addPerson(app, tenant, [{ preset: 'student' }], {
      email: 'secret@example.com',
    });
    const reply = await boss.call('GET', `/platform/organizations/${tenant.id}`);
    expect(reply.json<OrganizationDetail>().usage.activePeople).toBe(1);
    expect(reply.body).not.toContain(person.username);
    expect(reply.body).not.toContain('secret@example.com');
  });
});

describe('platform administrators', () => {
  it('are added with a one-time link and lose access at once when turned off', async () => {
    const input = {
      displayName: 'New Helper',
      email: `${randomBytes(6).toString('hex')}@example.com`,
      role: 'platform_admin',
    };
    const reply = await boss.call('POST', '/platform/admins', input);
    const { admin, accessLink } = reply.json<NewPlatformAdminResult>();
    expect(admin).toMatchObject({ status: 'invited', role: 'platform_admin' });
    expect(await code(boss.call('POST', '/platform/admins', input))).toEqual([409, 'email_taken']);
    const off = await boss.call('PATCH', `/platform/admins/${admin.id}`, { disabled: true });
    expect(off.json()).toMatchObject({ status: 'disabled' });
    const token = accessLink.url.split('#')[1];
    expect(
      await code(visitor('POST', '/platform/auth/password', { token, password: PASSWORD })),
    ).toEqual([410, 'link_expired']);

    const other = await addAdmin('platform_admin');
    expect((await other.call('GET', '/platform/overview')).statusCode).toBe(200);
    await boss.call('PATCH', `/platform/admins/${other.id}`, { disabled: true });
    expect((await other.call('GET', '/platform/overview')).statusCode).toBe(401);
  });

  it('cannot change themselves, so a super admin always remains', async () => {
    const own = boss.call('PATCH', `/platform/admins/${boss.id}`, { role: 'platform_admin' });
    expect(await code(own)).toEqual([403, 'forbidden']);

    const [one, two] = await Promise.all([addAdmin('super_admin'), addAdmin('super_admin')]);
    const replies = await Promise.all([
      one.call('PATCH', `/platform/admins/${two.id}`, { disabled: true }),
      two.call('PATCH', `/platform/admins/${one.id}`, { disabled: true }),
    ]);
    expect(replies.filter((reply) => reply.statusCode === 200)).toHaveLength(1);
    const { items } = (await boss.call('GET', '/platform/admins')).json<PlatformAdminList>();
    const left = items.filter(
      (item) => [one.id, two.id].includes(item.id) && item.status === 'active',
    );
    expect(left).toHaveLength(1);
  });

  it('must set two-factor login up again after a reset', async () => {
    const other = await addAdmin('platform_admin');
    expect((await boss.call('DELETE', `/platform/admins/${other.id}/two-factor`)).statusCode).toBe(
      204,
    );
    expect((await other.call('GET', '/platform/overview')).statusCode).toBe(401);
    const login = await visitor('POST', '/platform/auth/login', {
      identifier: other.email,
      password: PASSWORD,
    });
    const call = caller(app, PLATFORM, login.cookies[0]!.value);
    expect(await code(call('GET', '/platform/overview'))).toEqual([
      403,
      'two_factor_setup_required',
    ]);
  });
});

import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { CourseDetail, CreatedWebhook, DeliveryList, WebhookList } from '@coderog/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isPublicAddress } from '../src/http/outbound.js';
import { Worker } from '../src/modules/jobs/index.js';
import {
  addPerson,
  asOwner,
  freshTenant,
  OWNER_URL,
  ownCell,
  type Person,
  startApp,
  type TestTenant,
  withClient,
} from './support.js';

interface Received {
  headers: Record<string, string>;
  body: string;
}
let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Person;
let server: Server;
let received: Received[] = [];
let answer: { status: number; headers?: Record<string, string> } = { status: 200 };
let address: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8').on('data', (part: string) => (body += part));
    request.on('end', () => {
      received.push({ headers: request.headers as Record<string, string>, body });
      response.writeHead(answer.status, answer.headers).end('{}');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  tenant = await freshTenant();
  app = await startApp({ PRIVATE_WEBHOOKS: 'true', CELL_ID: await ownCell(tenant) });
  owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
});
afterAll(async () => {
  await app.close();
  server.close();
});
beforeEach(async () => {
  received = [];
  answer = { status: 200 };
  await asOwner(tenant, (client) => client.query('DELETE FROM webhooks'));
});

const code = async (reply: ReturnType<Person['call']>) => {
  const response = await reply;
  return [response.statusCode, response.json<{ code?: string }>().code];
};
async function hook(events: string[], url = address): Promise<CreatedWebhook> {
  const response = await owner.call('POST', '/webhooks', { url, events });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<CreatedWebhook>();
}
async function publishCourse(...students: Person[]): Promise<string> {
  const made = await owner.call('POST', '/courses', { title: 'Algebra', orgUnitId: null });
  const { id } = made.json<CourseDetail>();
  const userIds = students.map((one) => one.id);
  const reply = await owner.call('POST', `/courses/${id}/students`, { userIds });
  expect(reply.statusCode, reply.body).toBeLessThan(300);
  return id;
}
/** As if enough time had passed for whatever waits. */
async function later(): Promise<void> {
  await asOwner(tenant, async (client) => {
    await client.query(`UPDATE webhook_deliveries SET next_try_at = now()`);
    await client.query(
      'UPDATE jobs SET run_at = now() WHERE failed_at IS NULL AND tenant_id = $1',
      [tenant.id],
    );
  });
  while (await app.get(Worker).runOne());
}
const deliveries = async (id: string) =>
  (await owner.call('GET', `/webhooks/${id}/deliveries`)).json<DeliveryList>().items;
const hooks = async () => (await owner.call('GET', '/webhooks')).json<WebhookList>().items;

describe('a webhook', () => {
  it('gets a signed event with ids only', async () => {
    const { webhook, secret } = await hook(['enrollment.added']);
    const student = await addPerson(app, tenant, [{ preset: 'student' }]);
    const courseId = await publishCourse(student);
    await later();
    expect(received).toHaveLength(1);
    const { headers, body } = received[0]!;
    expect(JSON.parse(body)).toEqual({
      type: 'enrollment.added',
      timestamp: expect.any(String),
      data: { courseId, studentId: student.id },
    });
    const key = Buffer.from(secret.replace('whsec_', ''), 'base64');
    const signed = `${headers['webhook-id']}.${headers['webhook-timestamp']}.${body}`;
    expect(headers['webhook-signature']).toBe(
      `v1,${createHmac('sha256', key).update(signed).digest('base64')}`,
    );
    // The code in the guide finds it genuine, and nothing else.
    const guide = await readFile(new URL('../../../docs/integrations.md', import.meta.url), 'utf8');
    const [, code] = /```js\n([^]*?)```/.exec(guide)!;
    const { isGenuine } = (await import(
      `data:text/javascript,${encodeURIComponent(`${code}\nexport { isGenuine };`)}`
    )) as { isGenuine: (headers: object, body: string, secret: string) => boolean };
    expect(isGenuine(headers, body, secret)).toBe(true);
    expect(isGenuine(headers, `${body} `, secret)).toBe(false);
    expect(isGenuine({ ...headers, 'webhook-timestamp': '1' }, body, secret)).toBe(false);
    expect(await deliveries(webhook.id)).toMatchObject([
      { id: headers['webhook-id'], status: 'sent', attempts: 1, answer: '200' },
    ]);
    expect((await owner.call('GET', '/webhooks')).body).not.toContain(secret);
  });

  it('gets only the events it asked for', async () => {
    await hook(['payment.received']);
    await publishCourse(await addPerson(app, tenant, [{ preset: 'student' }]));
    await later();
    expect(received).toEqual([]);
  });

  it('is tried again with the same id and content, and then given up', async () => {
    const { webhook } = await hook(['enrollment.added']);
    await publishCourse(await addPerson(app, tenant, [{ preset: 'student' }]));
    answer = { status: 500 };
    await later();
    expect(await deliveries(webhook.id)).toMatchObject([
      { status: 'queued', attempts: 1, answer: '500', nextTryAt: expect.any(String) },
    ]);
    // Not before it is time.
    while (await app.get(Worker).runOne());
    expect(received).toHaveLength(1);

    for (let round = 0; round < 12; round += 1) await later();
    expect(received).toHaveLength(10);
    expect(new Set(received.map(({ headers }) => headers['webhook-id'])).size).toBe(1);
    expect(new Set(received.map(({ body }) => body)).size).toBe(1);
    expect(await deliveries(webhook.id)).toMatchObject([{ status: 'failed', attempts: 10 }]);
    expect((await hooks())[0]!.failingSince).not.toBeNull();

    answer = { status: 204 };
    const [failed] = await deliveries(webhook.id);
    const again = await owner.call(
      'POST',
      `/webhooks/${webhook.id}/deliveries/${failed!.id}/retry`,
    );
    expect(again.statusCode, again.body).toBeLessThan(300);
    await later();
    expect(await deliveries(webhook.id)).toMatchObject([{ status: 'sent', answer: '204' }]);
    expect((await hooks())[0]!.failingSince).toBeNull();
  });

  it('is turned off when it is gone, or fails for three days', async () => {
    const { webhook } = await hook(['enrollment.added']);
    await publishCourse(await addPerson(app, tenant, [{ preset: 'student' }]));
    answer = { status: 410 };
    await later();
    expect((await hooks())[0]).toMatchObject({ enabled: false, stopReason: 'gone' });

    answer = { status: 500 };
    await owner.call('PATCH', `/webhooks/${webhook.id}`, { enabled: true });
    expect((await hooks())[0]).toMatchObject({ enabled: true, stopReason: '' });
    await publishCourse(await addPerson(app, tenant, [{ preset: 'student' }]));
    await asOwner(tenant, (client) =>
      client.query(`UPDATE webhooks SET failing_since = now() - interval '4 days'`),
    );
    await later();
    expect((await hooks())[0]).toMatchObject({ enabled: false, stopReason: 'failing' });
  });

  it('gets each of many events once, also from two workers', async () => {
    await hook(['enrollment.added']);
    const students = await Promise.all(
      Array.from({ length: 50 }, () => addPerson(app, tenant, [{ preset: 'student' }])),
    );
    await publishCourse(...students);
    await publishCourse(...students.slice(0, 5));
    await Promise.all([later(), later(), later()]);
    await later();
    expect(received).toHaveLength(55);
    expect(new Set(received.map(({ headers }) => headers['webhook-id'])).size).toBe(55);
  });

  it('is not followed to another address', async () => {
    const { webhook } = await hook(['enrollment.added']);
    await publishCourse(await addPerson(app, tenant, [{ preset: 'student' }]));
    answer = { status: 302, headers: { location: `${address}/other` } };
    await later();
    expect(received).toHaveLength(1);
    expect(await deliveries(webhook.id)).toMatchObject([{ answer: '302' }]);
  });

  it('can be tried, and gets a new secret', async () => {
    const { webhook, secret } = await hook(['payment.received']);
    const tried = await owner.call('POST', `/webhooks/${webhook.id}/test`);
    expect(tried.statusCode, tried.body).toBeLessThan(300);
    await later();
    expect(received).toHaveLength(1);
    const renewed = await owner.call('POST', `/webhooks/${webhook.id}/secret`);
    expect(renewed.json<CreatedWebhook>().secret).not.toBe(secret);
  });

  it('belongs to one organization', async () => {
    const { webhook } = await hook(['enrollment.added']);
    const other = await freshTenant();
    await withClient(OWNER_URL, (client) =>
      client.query('UPDATE tenants SET cell_id = $1 WHERE id = $2', [
        `cell-${tenant.slug}`,
        other.id,
      ]),
    );
    const stranger = await addPerson(app, other, [{ preset: 'owner' }]);
    expect((await stranger.call('GET', '/webhooks')).json<WebhookList>().items).toEqual([]);
    for (const [method, path] of [
      ['GET', '/deliveries'],
      ['POST', '/test'],
      ['POST', '/secret'],
      ['DELETE', ''],
    ] as const) {
      const [status] = await code(stranger.call(method, `/webhooks/${webhook.id}${path}`));
      expect([method, path, status]).toEqual([method, path, 404]);
    }
  });
});

describe('addresses inside the own network', () => {
  it.each([
    ['127.0.0.1', false],
    ['10.1.2.3', false],
    ['172.20.0.2', false],
    ['192.168.1.1', false],
    ['169.254.169.254', false],
    ['100.64.0.1', false],
    ['0.0.0.0', false],
    ['::1', false],
    ['::', false],
    ['fe80::1', false],
    ['fd00::1', false],
    ['::ffff:127.0.0.1', false],
    ['::ffff:7f00:1', false],
    ['64:ff9b::7f00:1', false],
    ['8.8.8.8', true],
    ['2606:4700::1111', true],
  ])('%s is public: %s', (ip, expected) => {
    expect(isPublicAddress(ip)).toBe(expected);
  });

  it('are refused, also when a name leads there', async () => {
    const careful = await startApp({ CELL_ID: `cell-${tenant.slug}` });
    try {
      for (const url of [
        address,
        'https://127.0.0.1/x',
        'https://[::1]/x',
        'https://2130706433/x',
        'https://localhost/x',
        'http://example.com/x',
        'https://user:pass@example.com/x',
      ]) {
        const reply = await careful.inject({
          method: 'POST',
          url: '/api/v1/webhooks',
          headers: { host: tenant.host, cookie: owner.cookie },
          payload: { url, events: ['payment.received'] },
        });
        expect([url, reply.statusCode]).toEqual([url, expect.toSatisfy((s: number) => s >= 400)]);
      }
      // It was allowed when it was saved. The check when it is called counts.
      const { webhook } = await hook(
        ['enrollment.added'],
        address.replace('127.0.0.1', 'localhost'),
      );
      await publishCourse(await addPerson(app, tenant, [{ preset: 'student' }]));
      while (await careful.get(Worker).runOne());
      expect(received).toEqual([]);
      expect(await deliveries(webhook.id)).toMatchObject([{ status: 'queued', answer: 'private' }]);
    } finally {
      await careful.close();
    }
  });
});

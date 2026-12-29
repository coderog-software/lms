import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { CourseDetail, CreatedApiKey, NewApiKey, Permission } from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addPerson,
  asOwner,
  freshTenant,
  type Person,
  startApp,
  type TestTenant,
} from './support.js';

let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Person;

beforeAll(async () => {
  app = await startApp();
  tenant = await freshTenant();
  owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
});
afterAll(() => app.close());

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const withKey =
  (token: string, host = tenant.host) =>
  (method: Method, url: string, payload?: object, headers: Record<string, string> = {}) =>
    app.inject({
      method,
      url: `/api/v1${url}`,
      headers: { host, authorization: `Bearer ${token}`, ...headers },
      ...(payload ? { payload } : {}),
    });
const code = async (reply: ReturnType<Person['call']>) => {
  const response = await reply;
  return [response.statusCode, response.json<{ code?: string }>().code];
};
async function create(
  permissions: Permission[],
  input: Partial<NewApiKey> = {},
  by = owner,
): Promise<CreatedApiKey> {
  const response = await by.call('POST', '/api-keys', { name: 'Website', permissions, ...input });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<CreatedApiKey>();
}

describe('an API key', () => {
  it('does what it was given and nothing else', async () => {
    const { key, token } = await create(['courses.create', 'courses.manage']);
    expect(token).toMatch(/^crog_.{40,}/);
    expect(token.startsWith(key.prefix)).toBe(true);
    const call = withKey(token);
    const made = await call('POST', '/courses', { title: 'By key', orgUnitId: null });
    expect(made.statusCode, made.body).toBe(201);
    const { id } = made.json<CourseDetail>();
    expect((await call('GET', `/courses/${id}`)).statusCode).toBe(200);
    // Its person is an owner and may do all of this.
    for (const url of ['/users', '/invoices', '/audit-logs', '/organization/settings']) {
      expect(await code(call('GET', url)), url).toEqual([403, 'forbidden']);
    }
    // Finding people for a course is enrollments.manage.
    expect(await code(call('POST', `/courses/${id}/students`, { userIds: [owner.id] }))).toEqual([
      403,
      'forbidden',
    ]);

    const log = (await owner.call('GET', '/audit-logs')).json<{
      items: { action: string; details: Record<string, unknown> }[];
    }>();
    expect(log.items.find(({ action }) => action === 'course.created')?.details).toMatchObject({
      apiKey: 'Website',
    });
  });

  it('is shown once, and only a hash is stored', async () => {
    const { key, token } = await create(['users.read']);
    const list = await owner.call('GET', '/api-keys');
    expect(list.body).toContain(key.id);
    expect(list.body).not.toContain(token);
    const stored = await asOwner(tenant, (client) =>
      client.query<{ all: string }>('SELECT k::text AS "all" FROM api_keys k WHERE id = $1', [
        key.id,
      ]),
    );
    expect(stored.rows[0]!.all).not.toContain(token);
  });

  it('cannot get at accounts, keys, webhooks or its own person', async () => {
    const { token } = await create(['users.manage', 'users.read', 'finance.manage']);
    const call = withKey(token);
    for (const [method, url] of [
      ['GET', '/auth/session'],
      ['GET', '/me/sessions'],
      ['GET', '/learning/courses'],
      ['GET', '/api-keys'],
      ['POST', '/api-keys'],
      ['GET', '/webhooks'],
      ['GET', '/integrations'],
      ['GET', '/domains'],
      ['POST', `/users/${owner.id}/access-link`],
      ['DELETE', `/users/${owner.id}/two-factor`],
      ['PUT', '/finance/settings'],
      ['PUT', '/finance/gateways/payhere'],
    ] as const) {
      expect(await code(call(method, url, method === 'GET' ? undefined : {})), url).toEqual([
        403,
        'not_for_api_keys',
      ]);
    }
    expect(
      await code(owner.call('POST', '/api-keys', { name: 'x', permissions: ['roles.manage'] })),
    ).toEqual([400, 'invalid_input']);
  });

  it('cannot take over the account of someone with more rights', async () => {
    const { token } = await create(['users.manage', 'users.read', 'roles.assign']);
    const call = withKey(token);
    const student = await addPerson(app, tenant, [{ preset: 'student' }]);
    const rename = (id: string) => call('PATCH', `/users/${id}`, { displayName: 'By key' });
    expect((await rename(student.id)).statusCode).toBe(200);
    // Its person may change owners. A key with these rights alone may not.
    expect(await code(rename(owner.id))).toEqual([403, 'forbidden']);
    expect(
      await code(
        call('POST', `/users/${student.id}/roles`, { role: { preset: 'admin' }, orgUnitId: null }),
      ),
    ).toEqual([403, 'forbidden']);
  });

  it('can be limited to reading', async () => {
    const { token } = await create(['courses.create', 'courses.manage'], { readOnly: true });
    expect((await withKey(token)('GET', '/courses')).statusCode).toBe(200);
    expect(await code(withKey(token)('POST', '/courses', { title: 'x', orgUnitId: null }))).toEqual(
      [403, 'api_key_read_only'],
    );
  });

  it('never does more than its person may at that moment', async () => {
    const admin = await addPerson(app, tenant, [{ preset: 'admin' }]);
    const { token } = await create(['users.read'], {}, admin);
    const read = () => withKey(token)('GET', '/users');
    expect((await read()).statusCode).toBe(200);

    // Only one branch from now on.
    await asOwner(tenant, (client) =>
      client.query(
        `UPDATE role_assignments SET preset = 'branch_manager', org_unit_id = $2 WHERE user_id = $1`,
        [admin.id, tenant.units.south],
      ),
    );
    const seen = (await read()).json<{ items: { id: string }[] }>().items.map(({ id }) => id);
    expect(seen).not.toContain(owner.id);

    await asOwner(tenant, (client) =>
      client.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [admin.id]),
    );
    expect(await code(read())).toEqual([401, 'invalid_api_key']);
  });

  it('cannot be created with more than I may do', async () => {
    const technician = await addPerson(app, tenant, [{ permissions: ['integrations.manage'] }]);
    expect(
      await code(
        technician.call('POST', '/api-keys', { name: 'x', permissions: ['finance.manage'] }),
      ),
    ).toEqual([403, 'forbidden']);
  });

  it('stops when it expires or is deleted', async () => {
    const { key, token } = await create(['users.read'], { expiresInDays: 1 });
    await asOwner(tenant, (client) =>
      client.query(`UPDATE api_keys SET expires_at = now() WHERE id = $1`, [key.id]),
    );
    expect(await code(withKey(token)('GET', '/users'))).toEqual([401, 'invalid_api_key']);

    const other = await create(['users.read'], { expiresInDays: null });
    expect((await withKey(other.token)('GET', '/users')).statusCode).toBe(200);
    expect((await owner.call('DELETE', `/api-keys/${other.key.id}`)).statusCode).toBe(204);
    expect(await code(withKey(other.token)('GET', '/users'))).toEqual([401, 'invalid_api_key']);
  });

  it('works only in its own organization', async () => {
    const { key, token } = await create(['users.read']);
    const other = await freshTenant();
    const stranger = await addPerson(app, other, [{ preset: 'owner' }]);
    expect(await code(withKey(token, other.host)('GET', '/users'))).toEqual([
      401,
      'invalid_api_key',
    ]);
    // Not even together with somebody's session there.
    expect(
      await code(
        withKey(token, other.host)('GET', '/users', undefined, { cookie: stranger.cookie }),
      ),
    ).toEqual([401, 'invalid_api_key']);
    expect(await code(stranger.call('DELETE', `/api-keys/${key.id}`))).toEqual([
      404,
      'api_key_not_found',
    ]);
  });

  it('may ask 600 times a minute', async () => {
    const { token } = await create(['users.read'], { readOnly: true });
    const call = withKey(token);
    const statuses = new Map<number, number>();
    for (let round = 0; round < 25; round += 1) {
      // Refused after the count, so it is quick.
      const replies = await Promise.all(Array.from({ length: 25 }, () => call('GET', '/api-keys')));
      for (const { statusCode } of replies) {
        statuses.set(statusCode, (statuses.get(statusCode) ?? 0) + 1);
      }
    }
    expect(Object.fromEntries(statuses)).toEqual({ 403: 600, 429: 25 });
  });

  it('leaves other kinds of Authorization to the web server in front', async () => {
    const response = await app.inject({
      url: '/api/v1/users',
      headers: { host: tenant.host, cookie: owner.cookie, authorization: 'Basic eDp5' },
    });
    expect(response.statusCode).toBe(200);
  });
});

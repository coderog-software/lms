import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AuditList,
  BranchList,
  OrganizationSettings,
  OrgUnit,
  OrgUnitList,
  Overview,
  Site,
  UserList,
} from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addPerson,
  caller,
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

const site = async (host = tenant.host) => (await caller(app, host)('GET', '/site')).json<Site>();
const code = async (reply: ReturnType<Person['call']>) => {
  const { statusCode, body } = await reply;
  return [statusCode, body ? (JSON.parse(body) as { code?: string }).code : undefined];
};

describe('settings', () => {
  const settings: OrganizationSettings = {
    name: 'Sunrise Institute',
    type: 'tuition_center',
    primaryColor: '#7c3aed',
    defaultLocale: 'si',
    enabledLocales: ['si', 'en'],
    timeZone: 'Asia/Colombo',
    currency: 'LKR',
  };

  it('change the site at once, and only this site', async () => {
    const other = await freshTenant();
    const before = await site(other.host);
    const reply = await owner.call('PUT', '/organization/settings', settings);
    expect(reply.json()).toEqual(settings);
    expect(await site()).toMatchObject({
      name: 'Sunrise Institute',
      type: 'tuition_center',
      branding: { primaryColor: '#7c3aed' },
      enabledLocales: ['si', 'en'],
      currency: 'LKR',
    });
    expect(await site(other.host)).toEqual(before);
    const { items } = (await owner.call('GET', '/audit-logs?limit=1')).json<AuditList>();
    expect(items[0]).toMatchObject({ action: 'organization.updated' });
    expect(items[0]!.details.fields).toContain('name');
  });

  it.each([
    ['an unknown time zone', { timeZone: 'Mars/Base' }],
    ['an unknown currency', { currency: 'ZZZ' }],
    ['a main language that is not offered', { enabledLocales: ['en'] }],
    ['a colour that is not one', { primaryColor: 'red;}' }],
    ['no name', { name: ' ' }],
  ])('refuse %s', async (_, change) => {
    const reply = owner.call('PUT', '/organization/settings', { ...settings, ...change });
    expect(await code(reply)).toEqual([400, 'invalid_input']);
  });

  it('count people and branches for the start page', async () => {
    const own = await freshTenant();
    const admin = await addPerson(app, own, [{ preset: 'admin' }]);
    expect((await admin.call('GET', '/organization/overview')).json<Overview>()).toEqual({
      activePeople: 1,
      invitedPeople: 0,
      branches: 3,
      courses: 0,
      hasLogo: false,
      deletionAt: null,
    });
  });
});

describe('the logo', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  let cookie: string;
  beforeAll(async () => {
    const login = await caller(app, tenant.host)('POST', '/auth/login', {
      identifier: owner.username,
      password: 'correct horse battery',
    });
    cookie = `coderog=${login.cookies[0]!.value}`;
  });
  const upload = (payload: Buffer, type = 'image/png') =>
    app.inject({
      method: 'PUT',
      url: '/api/v1/organization/logo',
      headers: { host: tenant.host, cookie, 'content-type': type },
      payload,
    });
  const raw = (host: string, url: string) => app.inject({ url, headers: { host } });

  it('is shown on this site and no other', async () => {
    expect((await upload(png)).statusCode).toBe(204);
    const { logoUrl } = (await site()).branding;
    const logo = await raw(tenant.host, logoUrl!);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(logo.headers['cache-control']).toContain('private');
    expect(logo.headers['x-content-type-options']).toBe('nosniff');
    expect(logo.rawPayload).toEqual(png);
    expect((await raw('nimali.lms.test', logoUrl!)).statusCode).toBe(404);

    expect((await owner.call('DELETE', '/organization/logo')).statusCode).toBe(204);
    expect((await site()).branding.logoUrl).toBeNull();
    expect((await raw(tenant.host, logoUrl!)).statusCode).toBe(404);
  });

  it('must really be a small picture', async () => {
    const script = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    expect((await upload(script)).statusCode).toBe(422);
    expect((await upload(script, 'image/svg+xml')).statusCode).toBe(415);
    const large = Buffer.concat([png, Buffer.alloc(256 * 1024)]);
    expect((await upload(large)).statusCode).toBe(413);
  });
});

describe('countries, regions and branches', () => {
  const add = (input: object) => owner.call('POST', '/organization/units', input);
  const change = (id: string, input: object) =>
    owner.call('PUT', `/organization/units/${id}`, input);
  const remove = (id: string) => owner.call('DELETE', `/organization/units/${id}`);

  it('can be added, and pass their values down', async () => {
    const country = (
      await add({ kind: 'country', name: 'Australia', countryCode: 'AU', currency: 'AUD' })
    ).json<OrgUnit>();
    const reply = await add({
      kind: 'branch',
      name: 'Melbourne',
      parentId: country.id,
      timeZone: 'Australia/Melbourne',
    });
    expect(reply.statusCode).toBe(201);
    const { items } = (await caller(app, tenant.host)('GET', '/site/branches')).json<BranchList>();
    expect(items.find((branch) => branch.name === 'Melbourne')).toMatchObject({
      countryCode: 'AU',
      currency: 'AUD',
      timeZone: 'Australia/Melbourne',
    });
    expect(await code(remove(country.id))).toEqual([409, 'org_unit_not_empty']);
    expect(await code(remove(reply.json<OrgUnit>().id))).toEqual([204, undefined]);
    expect(await code(remove(country.id))).toEqual([204, undefined]);
  });

  it('refuse places that make no sense', async () => {
    const { north, south } = tenant.units;
    const wrong = [422, 'org_unit_wrong_place'];
    expect(await code(add({ kind: 'branch', name: 'X', parentId: south }))).toEqual(wrong);
    expect(await code(add({ kind: 'country', name: 'X', parentId: north }))).toEqual(wrong);
    const inner = (await add({ kind: 'region', name: 'Inner', parentId: north })).json<OrgUnit>();
    expect(
      await code(change(north, { kind: 'region', name: 'north', parentId: inner.id })),
    ).toEqual(wrong);
    expect(await code(change(north, { kind: 'region', name: 'north', parentId: north }))).toEqual(
      wrong,
    );
    expect(await code(change(north, { kind: 'branch', name: 'north' }))).toEqual(wrong);
    await remove(inner.id);
  });

  it('never form a loop, even when two are moved at once', async () => {
    const [a, b] = await Promise.all(
      ['A', 'B'].map(async (name) => (await add({ kind: 'region', name })).json<OrgUnit>()),
    );
    const replies = await Promise.all([
      change(a!.id, { kind: 'region', name: 'A', parentId: b!.id }),
      change(b!.id, { kind: 'region', name: 'B', parentId: a!.id }),
    ]);
    expect(replies.map((reply) => reply.statusCode).sort()).toEqual([200, 422]);
  });

  it('stay while people have roles there', async () => {
    await addPerson(app, tenant, [{ preset: 'teacher', place: tenant.units['north-a'] }]);
    expect(await code(remove(tenant.units['north-a']))).toEqual([409, 'org_unit_in_use']);
  });

  it('move the reach of a branch manager with them', async () => {
    const own = await freshTenant();
    const boss = await addPerson(app, own, [{ preset: 'owner' }]);
    const manager = await addPerson(app, own, [
      { preset: 'branch_manager', place: own.units.north },
    ]);
    const student = await addPerson(app, own, [{ preset: 'student', place: own.units['north-a'] }]);
    const sees = async () =>
      (await manager.call('GET', '/users'))
        .json<UserList>()
        .items.some(({ id }) => id === student.id);
    expect(await sees()).toBe(true);
    await boss.call('PUT', `/organization/units/${own.units['north-a']}`, {
      kind: 'branch',
      name: 'north-a',
    });
    expect(await sees()).toBe(false);
  });

  it('always leave one branch', async () => {
    const own = await freshTenant();
    const boss = await addPerson(app, own, [{ preset: 'owner' }]);
    const { south } = own.units;
    for (const unit of ['north-a', 'north-b', 'north'] as const) {
      const reply = boss.call('DELETE', `/organization/units/${own.units[unit]}`);
      expect(await code(reply)).toEqual([204, undefined]);
    }
    expect(await code(boss.call('DELETE', `/organization/units/${south}`))).toEqual([
      409,
      'last_branch',
    ]);
  });

  it('are out of reach for other tenants', async () => {
    const other = await freshTenant();
    const stranger = await addPerson(app, other, [{ preset: 'owner' }]);
    const { south } = tenant.units;
    const input = { kind: 'branch', name: 'Taken' };
    expect(await code(stranger.call('PUT', `/organization/units/${south}`, input))).toEqual([
      404,
      'org_unit_not_found',
    ]);
    expect(await code(stranger.call('DELETE', `/organization/units/${south}`))).toEqual([
      404,
      'org_unit_not_found',
    ]);
    expect(
      await code(stranger.call('POST', '/organization/units', { ...input, parentId: south })),
    ).toEqual([422, 'org_unit_not_found']);
    const { items } = (await stranger.call('GET', '/organization/units')).json<OrgUnitList>();
    expect(items.map((unit) => unit.id)).not.toContain(south);
  });
});

import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  Assignable,
  AuditList,
  CustomRole,
  NewUserResult,
  Permission,
  PresetRoleKey,
  User,
  UserList,
} from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addPerson,
  APP_URL,
  asOwner,
  freshTenant,
  type Person,
  startApp,
  type TestTenant,
  withClient,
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

const at = (unit: keyof TestTenant['units']) => tenant.units[unit];
const role = (preset: PresetRoleKey, orgUnitId: string | null = null) => ({
  role: { preset },
  orgUnitId,
});
const person = (...roles: Parameters<typeof addPerson>[2]) => addPerson(app, tenant, roles);
let counter = 0;
const newUser = (...assignments: object[]) => ({
  displayName: 'New Person',
  username: `new-${(counter += 1)}`,
  assignments,
});
const status = async (reply: Promise<{ statusCode: number }>) => (await reply).statusCode;
const code = async (reply: ReturnType<Person['call']>) =>
  (await reply).json<{ code: string }>().code;

describe('adding people', () => {
  it('creates an account with a one-time link when there is no email', async () => {
    const reply = await owner.call('POST', '/users', {
      ...newUser(role('teacher', at('north-a')), role('accountant')),
      username: 'S/2027-001',
    });
    expect(reply.statusCode).toBe(201);
    const { user, accessLink } = reply.json<NewUserResult>();
    expect(user).toMatchObject({ username: 's/2027-001', status: 'invited', canManage: true });
    expect(user.assignments).toMatchObject([
      { preset: 'teacher', orgUnitName: 'north-a' },
      { preset: 'accountant', orgUnitId: null },
    ]);
    const token = accessLink!.url.split('#')[1];
    const set = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      headers: { host: tenant.host },
      payload: { token, password: 'a much better one' },
    });
    expect(set.statusCode).toBe(204);
    expect((await owner.call('GET', `/users/${user.id}`)).json<User>().status).toBe('active');
  });

  it('refuses a name that is taken, in this tenant only', async () => {
    const input = { ...newUser(role('student')), email: 'Same@Example.com' };
    expect(await status(owner.call('POST', '/users', input))).toBe(201);
    const second = { ...input, username: 'another' };
    expect(await code(owner.call('POST', '/users', second))).toBe('email_taken');
    expect(await code(owner.call('POST', '/users', { ...input, email: null }))).toBe(
      'username_taken',
    );

    const other = await freshTenant();
    const neighbour = await addPerson(app, other, [{ preset: 'owner' }]);
    expect(await status(neighbour.call('POST', '/users', input))).toBe(201);
  });

  it.each([
    ['no name to sign in with', { displayName: 'X', assignments: [role('student')] }],
    ['no role', { displayName: 'X', username: 'xx', assignments: [] }],
    [
      'a username that looks like an email',
      { displayName: 'X', username: 'a@b.c', assignments: [role('student')] },
    ],
    [
      'an unknown role',
      {
        displayName: 'X',
        username: 'xx',
        assignments: [{ role: { preset: 'super_admin' }, orgUnitId: null }],
      },
    ],
  ])('refuses %s', async (_, input) => {
    expect(await code(owner.call('POST', '/users', input))).toBe('invalid_input');
  });

  it('refuses owner and admin for a single branch', async () => {
    for (const preset of ['owner', 'admin'] as const) {
      const reply = owner.call('POST', '/users', newUser(role(preset, at('north'))));
      expect(await code(reply)).toBe('role_needs_whole_organization');
    }
  });
});

describe('people limited to a branch', () => {
  let manager: Person;
  let inside: Person;
  let outside: Person;
  let both: Person;
  let everywhere: Person;
  beforeAll(async () => {
    manager = await person({ preset: 'branch_manager', place: at('north') });
    inside = await person({ preset: 'student', place: at('north-a') });
    outside = await person({ preset: 'student', place: at('south') });
    both = await person(
      { preset: 'student', place: at('north-b') },
      { preset: 'student', place: at('south') },
    );
    everywhere = await person({ preset: 'student' });
  });

  it('see only people in their branch', async () => {
    const { items } = (await manager.call('GET', '/users')).json<UserList>();
    const ids = items.map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining([manager.id, inside.id, both.id]));
    for (const hidden of [outside, everywhere, owner]) expect(ids).not.toContain(hidden.id);
    expect(items.find((item) => item.id === inside.id)!.canManage).toBe(true);
    expect(items.find((item) => item.id === both.id)!.canManage).toBe(false);
    const search = await manager.call('GET', `/users?search=${outside.username}`);
    expect(search.json<UserList>().items).toEqual([]);
    for (const hidden of [outside, everywhere, owner]) {
      expect(await status(manager.call('GET', `/users/${hidden.id}`))).toBe(404);
    }
  });

  it('change only people who are entirely in their branch', async () => {
    const rename = (target: Person) =>
      status(manager.call('PATCH', `/users/${target.id}`, { displayName: 'Renamed' }));
    expect(await rename(inside)).toBe(200);
    expect(await rename(both)).toBe(403);
    expect(await rename(outside)).toBe(404);
    expect(await rename(owner)).toBe(404);
  });

  it('add people and give roles only in their branch', async () => {
    const add = (...roles: object[]) => status(manager.call('POST', '/users', newUser(...roles)));
    expect(await add(role('teacher', at('north-a')))).toBe(201);
    expect(await add(role('teacher', at('south')))).toBe(403);
    expect(await add(role('teacher'))).toBe(403);
    expect(await add(role('teacher', at('north')), role('teacher', at('south')))).toBe(403);
    expect(await add(role('admin'))).toBe(403);
    const give = (target: Person, value: object) =>
      status(manager.call('POST', `/users/${target.id}/roles`, value));
    expect(await give(inside, role('parent', at('north-b')))).toBe(201);
    expect(await give(inside, role('parent', at('south')))).toBe(403);
    expect(await give(outside, role('parent', at('north')))).toBe(404);
  });

  it('are offered only what they may give', async () => {
    const offer = (await manager.call('GET', '/users/assignable-roles')).json<Assignable>();
    expect(offer.wholeOrganization).toBe(false);
    expect(offer.orgUnits.map((unit) => unit.name)).toEqual(['north', 'north-a', 'north-b']);
    expect(offer.presets).not.toContain('owner');
    expect(offer.presets).not.toContain('admin');
    expect(offer.presets).toContain('teacher');
    const all = (await owner.call('GET', '/users/assignable-roles')).json<Assignable>();
    expect(all.presets).toHaveLength(10);
  });
});

describe('nobody can raise their own power', () => {
  const MANAGE: Permission[] = ['users.read', 'users.manage', 'roles.read', 'roles.assign'];

  it('by giving a role with more than they have', async () => {
    const admin = await person({ preset: 'admin' });
    const helper = await person({ permissions: ['users.read', 'roles.assign'] });
    for (const [who, wanted] of [
      [admin, 'owner'],
      [helper, 'admin'],
      [helper, 'support_staff'],
    ] as const) {
      expect(await status(who.call('POST', `/users/${who.id}/roles`, role(wanted)))).toBe(403);
      expect(await status(who.call('POST', '/users', newUser(role(wanted))))).toBe(403);
    }
  });

  it('by taking over an account that can do more', async () => {
    const admin = await person({ preset: 'admin' });
    const support = await person({ preset: 'support_staff' });
    for (const [who, target] of [
      [admin, owner],
      [support, admin],
      [support, owner],
    ] as const) {
      const url = `/users/${target.id}`;
      expect(await status(who.call('POST', `${url}/access-link`))).toBe(403);
      expect(await status(who.call('PATCH', url, { email: 'mine@example.com' }))).toBe(403);
      expect(await status(who.call('PATCH', url, { disabled: true }))).toBe(403);
      expect(await status(who.call('DELETE', `${url}/two-factor`))).toBe(403);
      const { assignments } = (await owner.call('GET', url)).json<User>();
      expect(await status(who.call('DELETE', `${url}/roles/${assignments[0]!.id}`))).toBe(403);
    }
  });

  it('by writing a stronger custom role', async () => {
    const limited = await person({ permissions: [...MANAGE, 'roles.manage'] });
    const make = (permissions: string[], name = `Role ${(counter += 1)}`) =>
      limited.call('POST', '/roles', { name, permissions });
    expect(await status(make(['audit.read']))).toBe(403);
    expect(await status(make(['no.such.permission']))).toBe(400);
    const weak = (await make(['users.read'])).json<CustomRole>();
    const change = (id: string, permissions: string[]) =>
      limited.call('PUT', `/roles/${id}`, { name: `Role ${(counter += 1)}`, permissions });
    expect(await status(change(weak.id, ['users.read', 'security.manage']))).toBe(403);

    const strong = (
      await owner.call('POST', '/roles', { name: 'Auditor', permissions: ['audit.read'] })
    ).json<CustomRole>();
    expect(await status(change(strong.id, []))).toBe(403);
    expect(await status(limited.call('DELETE', `/roles/${strong.id}`))).toBe(403);
    expect(
      await status(
        owner.call('POST', '/roles', { name: 'Boss', permissions: ['organization.own'] }),
      ),
    ).toBe(403);
  });

  it('by using a branch role for the whole organization', async () => {
    const branchAdmin = await person({
      permissions: [...MANAGE, 'roles.manage', 'audit.read', 'security.manage'],
      place: at('north'),
    });
    expect(await status(branchAdmin.call('GET', '/audit-logs'))).toBe(403);
    expect(await status(branchAdmin.call('POST', '/roles', { name: 'X', permissions: [] }))).toBe(
      403,
    );
    expect(await status(branchAdmin.call('GET', '/security-settings'))).toBe(403);
  });

  it('and nobody can change their own account through the people screen', async () => {
    expect(await status(owner.call('PATCH', `/users/${owner.id}`, { disabled: true }))).toBe(403);
  });
});

describe('the last owner', () => {
  it('cannot be removed, even by two owners at the same moment', async () => {
    const small = await freshTenant();
    const [one, two] = await Promise.all([
      addPerson(app, small, [{ preset: 'owner' }]),
      addPerson(app, small, [{ preset: 'owner' }]),
    ]);
    const answers = await Promise.all([
      one.call('PATCH', `/users/${two.id}`, { disabled: true }),
      two.call('PATCH', `/users/${one.id}`, { disabled: true }),
    ]);
    expect(answers.filter((answer) => answer.statusCode === 200)).toHaveLength(1);
    const [last] = answers[0].statusCode === 200 ? [one] : [two];
    const { assignments } = (await last.call('GET', `/users/${last.id}`)).json<User>();
    const remove = last.call('DELETE', `/users/${last.id}/roles/${assignments[0]!.id}`);
    expect(await code(remove)).toBe('last_owner');
    expect(await status(last.call('GET', '/audit-logs'))).toBe(200);
  });
});

describe('turning an account off', () => {
  it('signs the person out at once and can be undone', async () => {
    const target = await person({ preset: 'teacher' });
    await owner.call('PATCH', `/users/${target.id}`, { disabled: true });
    expect(await status(target.call('GET', '/auth/session'))).toBe(401);
    expect(await code(owner.call('POST', `/users/${target.id}/access-link`))).toBe('user_disabled');
    const on = await owner.call('PATCH', `/users/${target.id}`, { disabled: false });
    expect(on.json<User>().status).toBe('active');
  });
});

describe('custom roles', () => {
  it('can be created, given, changed for everyone and deleted once unused', async () => {
    const make = await owner.call('POST', '/roles', {
      name: 'Front desk',
      permissions: ['users.read'],
    });
    const { id } = make.json<CustomRole>();
    expect(await code(owner.call('POST', '/roles', { name: 'FRONT DESK', permissions: [] }))).toBe(
      'role_name_taken',
    );

    const target = await person({ preset: 'teacher' });
    expect(await status(target.call('GET', '/users'))).toBe(403);
    const value = { role: { roleId: id }, orgUnitId: null };
    const given = (await owner.call('POST', `/users/${target.id}/roles`, value)).json<User>();
    expect(await code(owner.call('POST', `/users/${target.id}/roles`, value))).toBe(
      'already_assigned',
    );
    expect(await status(target.call('GET', '/users'))).toBe(200);

    await owner.call('PUT', `/roles/${id}`, { name: 'Front desk', permissions: [] });
    expect(await status(target.call('GET', '/users'))).toBe(403);
    expect(await code(owner.call('DELETE', `/roles/${id}`))).toBe('role_in_use');
    const assignment = given.assignments.find((item) => item.roleId === id)!;
    expect(await status(owner.call('DELETE', `/users/${target.id}/roles/${assignment.id}`))).toBe(
      204,
    );
    expect(await status(owner.call('DELETE', `/roles/${id}`))).toBe(204);
  });
});

describe('another tenant', () => {
  it('is out of reach for its owner, exactly like records that do not exist', async () => {
    const other = await freshTenant();
    const intruder = await addPerson(app, other, [{ preset: 'owner' }]);
    const target = await person({ preset: 'student', place: at('south') });
    const { assignments } = (await owner.call('GET', `/users/${target.id}`)).json<User>();
    const custom = (
      await owner.call('POST', '/roles', { name: 'Ours', permissions: [] })
    ).json<CustomRole>();
    const url = `/users/${target.id}`;
    const attempts = [
      intruder.call('GET', url),
      intruder.call('PATCH', url, { displayName: 'Hacked' }),
      intruder.call('POST', `${url}/access-link`),
      intruder.call('DELETE', `${url}/two-factor`),
      intruder.call('POST', `${url}/roles`, role('student')),
      intruder.call('DELETE', `${url}/roles/${assignments[0]!.id}`),
      intruder.call('PUT', `/roles/${custom.id}`, { name: 'Hacked', permissions: [] }),
      intruder.call('DELETE', `/roles/${custom.id}`),
    ];
    for (const reply of await Promise.all(attempts)) expect(reply.statusCode).toBe(404);
    const foreignRole = { role: { roleId: custom.id }, orgUnitId: null };
    expect(await code(intruder.call('POST', '/users', newUser(foreignRole)))).toBe(
      'role_not_found',
    );
    expect(await code(intruder.call('POST', '/users', newUser(role('student', at('south')))))).toBe(
      'org_unit_not_found',
    );

    const list = async (path: string) => JSON.stringify((await intruder.call('GET', path)).json());
    expect(await list('/users?limit=100')).not.toContain(target.id);
    expect(await list('/roles')).not.toContain(custom.id);
    expect(await list('/audit-logs')).not.toContain(tenant.slug);
    expect((await owner.call('GET', url)).json<User>().displayName).toBe(target.username);
  });
});

describe('lists', () => {
  it('continue from page to page without gaps', async () => {
    const seen: string[] = [];
    for (let cursor: string | null = ''; cursor !== null;) {
      const reply = await owner.call('GET', `/users?limit=7${cursor && `&cursor=${cursor}`}`);
      const page = reply.json<UserList>();
      seen.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
    }
    const { rows } = await asOwner(tenant, (c) =>
      c.query<{ n: number }>('SELECT count(*)::int AS n FROM users'),
    );
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(rows[0]!.n);
  });
  it('treat search text literally', async () => {
    expect((await owner.call('GET', '/users?search=%25')).json<UserList>().items).toEqual([]);
  });
});

describe('the activity log', () => {
  it('records who did what, without secrets', async () => {
    const added = await owner.call('POST', '/users', newUser(role('student')));
    const { user, accessLink } = added.json<NewUserResult>();
    const { items } = (await owner.call('GET', '/audit-logs?limit=1')).json<AuditList>();
    expect(items[0]).toMatchObject({
      action: 'user.created',
      actorName: owner.username,
      targetName: user.displayName,
      details: { roles: [{ role: 'student', place: null }] },
    });
    expect(JSON.stringify(items)).not.toContain(accessLink!.url.split('#')[1]);
  });

  it('cannot be changed or deleted by the application', async () => {
    await withClient(APP_URL, async (client) => {
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [tenant.id]);
      expect((await client.query('SELECT 1 FROM audit_logs')).rowCount).toBeGreaterThan(0);
      await expect(client.query(`UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(/denied/);
      await expect(client.query('DELETE FROM audit_logs')).rejects.toThrow(/denied/);
      await expect(client.query('TRUNCATE audit_logs')).rejects.toThrow(/denied/);
    });
  });

  it('does not record a change that failed', async () => {
    const count = () =>
      asOwner(tenant, async (c) => (await c.query('SELECT 1 FROM audit_logs')).rowCount);
    const before = await count();
    await owner.call('POST', '/users', { ...newUser(role('student')), username: owner.username });
    expect(await count()).toBe(before);
  });
});

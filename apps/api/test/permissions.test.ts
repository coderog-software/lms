import { type INestApplicationContext, RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PRESET_ROLE_KEYS, type PresetRoleKey } from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_RULE, type AccessRule } from '../src/modules/access/index.js';
import {
  addPerson,
  asOwner,
  caller,
  freshTenant,
  type Person,
  startApp,
  type TestTenant,
} from './support.js';

let app: NestFastifyApplication;
let tenant: TestTenant;
let people: Record<PresetRoleKey, Person>;

beforeAll(async () => {
  app = await startApp();
  tenant = await freshTenant();
  const all = await Promise.all(
    PRESET_ROLE_KEYS.map(async (preset) => [preset, await addPerson(app, tenant, [{ preset }])]),
  );
  people = Object.fromEntries(all);
});
afterAll(() => app.close());

const NOBODY = '00000000-0000-7000-8000-000000000000';
const OWNER_ADMIN: PresetRoleKey[] = ['owner', 'admin'];
const MANAGERS: PresetRoleKey[] = [...OWNER_ADMIN, 'branch_manager', 'support_staff'];
const READERS: PresetRoleKey[] = [...MANAGERS, 'academic_coordinator'];
const COURSE_CREATORS: PresetRoleKey[] = [
  ...OWNER_ADMIN,
  'branch_manager',
  'academic_coordinator',
  'teacher',
];

const ANNOUNCERS: PresetRoleKey[] = [...OWNER_ADMIN, 'branch_manager', 'academic_coordinator'];

const MONEY: PresetRoleKey[] = [...OWNER_ADMIN, 'branch_manager', 'accountant'];
const MONEY_SETTINGS: PresetRoleKey[] = [...OWNER_ADMIN, 'accountant'];
const REPORTERS: PresetRoleKey[] = [...OWNER_ADMIN, 'branch_manager', 'academic_coordinator'];
const PERIOD = 'from=2027-01-01&to=2027-01-31';
const REASON = { reason: 'A test' };

/**
 * Written out by hand on purpose: if the code gives a role more or less than this, a test fails.
 * Requests are harmless or aimed at a record that does not exist, so an allowed call answers with
 * something other than 401 or 403.
 */
const MATRIX: [
  string,
  'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  string,
  PresetRoleKey[],
  object?,
][] = [
  ['see people', 'GET', '/users', [...READERS, 'accountant']],
  ['see one person', 'GET', `/users/${NOBODY}`, [...READERS, 'accountant']],
  ['change people', 'PATCH', `/users/${NOBODY}`, MANAGERS, { displayName: 'New name' }],
  ['add people', 'POST', '/users', MANAGERS, {}],
  ['create an access link', 'POST', `/users/${NOBODY}/access-link`, MANAGERS],
  ['reset two-factor login', 'DELETE', `/users/${NOBODY}/two-factor`, MANAGERS],
  ['see roles to give', 'GET', '/users/assignable-roles', MANAGERS],
  [
    'give a role',
    'POST',
    `/users/${NOBODY}/roles`,
    MANAGERS,
    { role: { preset: 'student' }, orgUnitId: null },
  ],
  ['take a role away', 'DELETE', `/users/${NOBODY}/roles/${NOBODY}`, MANAGERS],
  ['see roles', 'GET', '/roles', READERS],
  ['create a role', 'POST', '/roles', OWNER_ADMIN, {}],
  ['change a role', 'PUT', `/roles/${NOBODY}`, OWNER_ADMIN, { name: 'Role', permissions: [] }],
  ['delete a role', 'DELETE', `/roles/${NOBODY}`, OWNER_ADMIN],
  ['read the activity log', 'GET', '/audit-logs', OWNER_ADMIN],
  ['see sign-in rules', 'GET', '/security-settings', OWNER_ADMIN],
  [
    'change sign-in rules',
    'PUT',
    '/security-settings',
    OWNER_ADMIN,
    { staffTwoFactorRequired: false },
  ],
  ['see the overview', 'GET', '/organization/overview', OWNER_ADMIN],
  ['see the settings', 'GET', '/organization/settings', OWNER_ADMIN],
  ['change the settings', 'PUT', '/organization/settings', OWNER_ADMIN, {}],
  ['change the logo', 'PUT', '/organization/logo', OWNER_ADMIN, {}],
  ['remove the logo', 'DELETE', '/organization/logo', OWNER_ADMIN],
  ['see all places', 'GET', '/organization/units', OWNER_ADMIN],
  ['ask for all data', 'POST', '/organization/export', ['owner'], { password: 'wrong' }],
  ['take all data out', 'GET', '/organization/export?key=x', ['owner']],
  ['see when it will be deleted', 'GET', '/organization/deletion', ['owner']],
  ['delete the organization', 'POST', '/organization/deletion', ['owner'], {}],
  ['keep the organization', 'DELETE', '/organization/deletion', ['owner']],
  ['add a branch', 'POST', '/organization/units', OWNER_ADMIN, {}],
  [
    'change a branch',
    'PUT',
    `/organization/units/${NOBODY}`,
    OWNER_ADMIN,
    { kind: 'branch', name: 'New name' },
  ],
  ['delete a branch', 'DELETE', `/organization/units/${NOBODY}`, OWNER_ADMIN],
  ['see where to open a course', 'GET', '/courses/places', COURSE_CREATORS],
  ['open a course', 'POST', '/courses', COURSE_CREATORS, {}],
  ['see where to announce', 'GET', '/announcements/places', ANNOUNCERS],
  ['see personal details', 'GET', `/users/${NOBODY}/profile`, MANAGERS],
  ['change personal details', 'PUT', `/users/${NOBODY}/profile`, MANAGERS, {}],
  ['see guardians', 'GET', `/users/${NOBODY}/guardians`, MANAGERS],
  ['add a guardian', 'PUT', `/users/${NOBODY}/guardians/${NOBODY}`, MANAGERS],
  ['remove a guardian', 'DELETE', `/users/${NOBODY}/guardians/${NOBODY}`, MANAGERS],
  ['see the plan', 'GET', '/organization/plan', OWNER_ADMIN],
  ['see the totals of money', 'GET', '/finance/overview', MONEY],
  ['see who to bill', 'GET', '/finance/students', MONEY],
  ['see what a student owes', 'GET', `/finance/students/${NOBODY}`, MONEY],
  [
    'give a scholarship',
    'PUT',
    `/finance/students/${NOBODY}/scholarship`,
    MONEY,
    { percent: 5000 },
  ],
  ['end a scholarship', 'DELETE', `/finance/students/${NOBODY}/scholarship`, MONEY],
  [
    'give more time to pay',
    'PUT',
    `/finance/students/${NOBODY}/extension`,
    MONEY,
    { endsOn: '2099-01-01' },
  ],
  ['end the extra time', 'DELETE', `/finance/students/${NOBODY}/extension`, MONEY],
  ['see what can have a fee', 'GET', '/finance/billable', MONEY],
  ['see fees', 'GET', '/fees', MONEY],
  ['set a fee', 'POST', '/fees', MONEY, {}],
  ['change a fee', 'PATCH', `/fees/${NOBODY}`, MONEY, { active: false }],
  ['see coupons', 'GET', '/coupons', MONEY],
  ['add a coupon', 'POST', '/coupons', MONEY, {}],
  ['change a coupon', 'PATCH', `/coupons/${NOBODY}`, MONEY, { active: false }],
  ['see invoices', 'GET', '/invoices', MONEY],
  ['write an invoice', 'POST', '/invoices', MONEY, {}],
  ['see an invoice', 'GET', `/invoices/${NOBODY}`, MONEY],
  ['use a coupon for a student', 'POST', `/invoices/${NOBODY}/coupon`, MONEY, { code: 'ABC' }],
  ['credit an invoice', 'POST', `/invoices/${NOBODY}/credit`, MONEY, { amount: 1, ...REASON }],
  ['cancel an invoice', 'POST', `/invoices/${NOBODY}/void`, MONEY, REASON],
  ['see payments', 'GET', '/payments', MONEY],
  ['record a payment', 'POST', '/payments', MONEY, {}],
  ['see a payment', 'GET', `/payments/${NOBODY}`, MONEY],
  ['approve a slip', 'POST', `/payments/${NOBODY}/approve`, MONEY, { amount: 1 }],
  ['reject a slip', 'POST', `/payments/${NOBODY}/reject`, MONEY, REASON],
  ['refund a payment', 'POST', `/payments/${NOBODY}/refunds`, MONEY, {}],
  ['decide an open refund', 'POST', `/payments/${NOBODY}/refund-decision`, MONEY, {}],
  ['stop a saved card', 'DELETE', `/finance/students/${NOBODY}/card`, MONEY],
  ['use what is left of a payment', 'POST', `/payments/${NOBODY}/allocations`, MONEY, {}],
  ['see the money settings', 'GET', '/finance/settings', MONEY_SETTINGS],
  ['change the money settings', 'PUT', '/finance/settings', MONEY_SETTINGS, {}],
  ['see the payment service', 'GET', '/finance/gateways/payhere', MONEY_SETTINGS],
  ['change the payment service', 'PUT', '/finance/gateways/payhere', MONEY_SETTINGS, {}],
  ['try the API key', 'POST', '/finance/gateways/payhere/check', MONEY_SETTINGS],
  ['export invoices', 'GET', `/exports/invoices?${PERIOD}`, MONEY],
  ['export payments', 'GET', `/exports/payments?${PERIOD}`, MONEY],
  ['see how a person is reached', 'GET', `/users/${NOBODY}/contact`, MANAGERS],
  ['change how a person is reached', 'PUT', `/users/${NOBODY}/contact`, MANAGERS, {}],
  ['see what went out', 'GET', '/messages', OWNER_ADMIN],
  ['send a test message', 'POST', '/messages/test', OWNER_ADMIN, {}],
  ['send a message again', 'POST', `/messages/${NOBODY}/retry`, OWNER_ADMIN],
  ['see the message settings', 'GET', '/message-settings', OWNER_ADMIN],
  ['choose channels', 'PUT', '/message-settings/rules', OWNER_ADMIN, {}],
  ['set up SMS', 'PUT', '/message-settings/sms', OWNER_ADMIN, {}],
  ['set up WhatsApp', 'PUT', '/message-settings/whatsapp', OWNER_ADMIN, {}],
  ['see the words of messages', 'GET', '/message-templates?locale=en', OWNER_ADMIN],
  ['change the words of a message', 'PUT', '/message-templates/invoice/en', OWNER_ADMIN, {}],
  ['reset the words of a message', 'DELETE', '/message-templates/invoice/en', OWNER_ADMIN],
  ['see whose reports there are', 'GET', '/report-places', REPORTERS],
  ['see the analytics', 'GET', `/analytics?${PERIOD}`, REPORTERS],
  ['see the grades of the organization', 'GET', '/report-settings', REPORTERS],
  ['change the grades of the organization', 'PUT', '/report-settings', REPORTERS, {}],
  ['open a term', 'POST', '/terms', REPORTERS, {}],
  ['change a term', 'PUT', `/terms/${NOBODY}`, REPORTERS, {}],
  ['delete a term', 'DELETE', `/terms/${NOBODY}`, REPORTERS],
  ['publish report cards', 'POST', `/terms/${NOBODY}/publish`, REPORTERS],
  ['withdraw report cards', 'POST', `/terms/${NOBODY}/withdraw`, REPORTERS],
  ['see who gets a report card', 'GET', `/terms/${NOBODY}/students`, REPORTERS],
  ['see a report card', 'GET', `/terms/${NOBODY}/students/${NOBODY}`, REPORTERS],
  ['see API keys', 'GET', '/api-keys', OWNER_ADMIN],
  ['create an API key', 'POST', '/api-keys', OWNER_ADMIN, {}],
  ['delete an API key', 'DELETE', `/api-keys/${NOBODY}`, OWNER_ADMIN],
  ['see webhooks', 'GET', '/webhooks', OWNER_ADMIN],
  ['add a webhook', 'POST', '/webhooks', OWNER_ADMIN, {}],
  ['change a webhook', 'PATCH', `/webhooks/${NOBODY}`, OWNER_ADMIN, {}],
  ['delete a webhook', 'DELETE', `/webhooks/${NOBODY}`, OWNER_ADMIN],
  ['change the secret of a webhook', 'POST', `/webhooks/${NOBODY}/secret`, OWNER_ADMIN],
  ['try a webhook', 'POST', `/webhooks/${NOBODY}/test`, OWNER_ADMIN],
  ['see what a webhook got', 'GET', `/webhooks/${NOBODY}/deliveries`, OWNER_ADMIN],
  ['send an event again', 'POST', `/webhooks/${NOBODY}/deliveries/${NOBODY}/retry`, OWNER_ADMIN],
  ['see the services', 'GET', '/integrations', OWNER_ADMIN],
  ['set up a service', 'PUT', '/integrations/none', OWNER_ADMIN, {}],
  ['connect a service', 'POST', '/integrations/none/connection', OWNER_ADMIN],
  ['come back from a service', 'GET', '/integrations/none/callback', OWNER_ADMIN],
  ['disconnect a service', 'DELETE', '/integrations/none/connection', OWNER_ADMIN],
  ['see the web addresses', 'GET', '/domains', OWNER_ADMIN],
  ['add a web address', 'POST', '/domains', OWNER_ADMIN, {}],
  ['choose the main web address', 'PUT', '/domains/preferred', OWNER_ADMIN, {}],
  ['check a web address', 'POST', '/domains/none.example/check', OWNER_ADMIN],
  ['remove a web address', 'DELETE', '/domains/none.example', OWNER_ADMIN],
  ['see the courses they run', 'GET', '/courses', PRESET_ROLE_KEYS],
  ['see the courses they learn', 'GET', '/learning/courses', PRESET_ROLE_KEYS],
  ['see their own session', 'GET', '/auth/session', PRESET_ROLE_KEYS],
  ['see their own devices', 'GET', '/me/sessions', PRESET_ROLE_KEYS],
];

describe.each(PRESET_ROLE_KEYS)('%s', (role) => {
  it.each(
    MATRIX.map(([name, method, url, allowed, payload]) => ({
      name: `${allowed.includes(role) ? 'may' : 'may not'} ${name}`,
      method,
      url,
      payload,
      allowed: allowed.includes(role),
    })),
  )('$name', async ({ method, url, payload, allowed }) => {
    const response = await people[role].call(method, url, payload);
    if (allowed) expect([200, 204, 302, 400, 404, 410, 422]).toContain(response.statusCode);
    else expect([response.statusCode, response.json().code]).toEqual([403, 'forbidden']);
  });
});

describe('every route', () => {
  const PUBLIC = [
    'GET /api/v1/site',
    'GET /api/v1/site/branches',
    'GET /api/v1/site/branches/:id',
    'GET /api/v1/site/certificates/:code',
    'GET /api/v1/site/courses',
    'GET /api/v1/site/logo',
    'GET /health/live',
    'GET /health/ready',
    'GET /internal/tls-check',
    'POST /api/v1/auth/login',
    'POST /api/v1/auth/password',
    'POST /api/v1/auth/password-reset',
    'POST /api/v1/auth/two-factor',
    'POST /api/v1/payments/notify/:gateway',
    'POST /api/v1/payments/notify/:gateway/cards',
    'POST /api/v1/platform/auth/login',
    'POST /api/v1/platform/auth/password',
    'POST /api/v1/platform/auth/two-factor',
    'POST /api/v1/platform/signup',
    'POST /api/v1/platform/signup/confirm',
  ];

  it('has an access rule, and only the listed ones are public', () => {
    const all = routes(app);
    expect(all.length).toBeGreaterThan(PUBLIC.length);
    expect(all.filter((route) => !route.rule)).toEqual([]);
    expect(
      all
        .filter((r) => r.rule?.kind === 'public')
        .map((r) => r.name)
        .sort(),
    ).toEqual(PUBLIC);
  });

  it('is checked in the matrix when it needs a permission', () => {
    const checked = MATRIX.map(
      ([, method, url]) =>
        `${method} /api/v1${url
          .replace(/\?.*/, '')
          .replaceAll(NOBODY, ':id')
          .replace('/invoice/en', '/:kind/:locale')
          .replace('/integrations/none', '/integrations/:key')
          .replace('/none.example', '/:hostname')}`,
    );
    const needed = routes(app)
      .filter((route) => route.rule?.kind === 'permission')
      .map((route) => route.name.replace(/:(assignment|delivery|guardian|student)Id/, ':id'));
    expect(needed.filter((name) => !checked.includes(name))).toEqual([]);
  });

  it('refuses visitors who are not signed in', async () => {
    for (const { rule, name } of routes(app)) {
      if (rule?.kind === 'public') continue;
      const [method, path = ''] = name.split(' ');
      const url = path.replace('/api/v1', '').replace(/:\w+/g, NOBODY);
      // The platform's routes exist only on the platform's own address.
      const host = rule?.kind === 'platform' ? 'lms.test' : tenant.host;
      const response = await caller(app, host)(method as 'GET', url);
      expect([name, response.statusCode]).toEqual([name, 401]);
    }
  });
});

it('a changed role takes effect on the next request', async () => {
  const person = await addPerson(app, tenant, [{ preset: 'admin' }]);
  expect((await person.call('GET', '/audit-logs')).statusCode).toBe(200);
  await asOwner(tenant, (client) =>
    client.query('DELETE FROM role_assignments WHERE user_id = $1', [person.id]),
  );
  expect((await person.call('GET', '/audit-logs')).statusCode).toBe(403);
});

function routes(context: INestApplicationContext) {
  const found: { name: string; rule: AccessRule | undefined }[] = [];
  for (const module of context.get(ModulesContainer).values()) {
    for (const { metatype } of module.controllers.values()) {
      if (typeof metatype !== 'function') continue;
      const base = Reflect.getMetadata('path', metatype) as string;
      const prototype = metatype.prototype as Record<string, unknown>;
      for (const key of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[key];
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata('method', handler) as RequestMethod | undefined;
        if (method === undefined) continue;
        const path = `/${base}/${Reflect.getMetadata('path', handler) as string}`;
        found.push({
          name: `${RequestMethod[method]} ${path.replace(/\/+/g, '/').replace(/\/$/, '')}`,
          rule: (Reflect.getMetadata(ACCESS_RULE, handler) ??
            Reflect.getMetadata(ACCESS_RULE, metatype)) as AccessRule | undefined,
        });
      }
    }
  }
  return found;
}

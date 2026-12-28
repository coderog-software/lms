import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { DeviceList, SessionInfo } from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentStep, totpCode } from '../src/modules/identity/totp.js';
import {
  addPerson,
  asOwner,
  caller,
  freshTenant,
  PASSWORD,
  type Person,
  startApp,
  type TestTenant,
} from './support.js';

let app: NestFastifyApplication;
let secureApp: NestFastifyApplication;
let tenant: TestTenant;

beforeAll(async () => {
  [app, secureApp, tenant] = await Promise.all([
    startApp(),
    startApp({ TRUST_PROXY: 'true' }),
    freshTenant(),
  ]);
});
afterAll(() => Promise.all([app.close(), secureApp.close()]));

const visitor = (method: 'GET' | 'POST', url: string, payload?: object, host = tenant.host) =>
  caller(app, host)(method, url, payload);
const login = (identifier: string, password = PASSWORD, host = tenant.host) =>
  visitor('POST', '/auth/login', { identifier, password }, host);
const tokenOf = (response: Awaited<ReturnType<typeof login>>) =>
  response.cookies.find((cookie) => cookie.name === 'coderog')?.value ?? '';
const outcome = (response: Awaited<ReturnType<typeof login>>) => [
  response.statusCode,
  response.body ? response.json<{ code?: string }>().code : undefined,
];
const log = (person: Pick<Person, 'id'>) =>
  asOwner(tenant, async (client) => {
    const { rows } = await client.query<{ action: string; details: object }>(
      'SELECT action, details FROM audit_logs WHERE $1 IN (actor_id, target_id) ORDER BY id',
      [person.id],
    );
    return rows;
  });

/** The six digits of the app, with the step they belong to. */
function code(secretText: string, offset = 0): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secretText].map((c) => letters.indexOf(c).toString(2).padStart(5, '0')).join('');
  const bytes = (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2));
  return totpCode(Buffer.from(bytes), currentStep() + offset);
}

async function turnOnTwoFactor(person: Person) {
  const setup = await person.call('POST', '/me/two-factor/setup', { password: PASSWORD });
  const { secret } = setup.json<{ secret: string }>();
  // One step back, so the current step is still unused for the test itself.
  const enabled = await person.call('POST', '/me/two-factor/enable', { code: code(secret, -1) });
  expect(enabled.statusCode).toBe(200);
  return { secret, recoveryCodes: enabled.json<{ recoveryCodes: string[] }>().recoveryCodes };
}
const challenge = async (person: Person) =>
  (await login(person.username)).json<{ challenge: string }>().challenge;

describe('signing in', () => {
  it('works with a username or an email address, in any case', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'teacher' }], {
      email: 'a@example.com',
    });
    for (const name of [person.username, ` ${person.username.toUpperCase()} `, 'A@Example.com']) {
      const response = await login(name);
      expect(response.json()).toEqual({ status: 'signed_in' });
      const session = await caller(app, tenant.host, tokenOf(response))('GET', '/auth/session');
      expect(session.json<SessionInfo>().user).toMatchObject({
        id: person.id,
        email: 'a@example.com',
      });
    }
    const token = tokenOf(await login(person.username));
    const { rows } = await asOwner(tenant, (client) =>
      client.query<{ stored: string }>(
        `SELECT string_agg(encode(token_hash, 'escape'), ' ') AS stored FROM sessions`,
      ),
    );
    expect(rows[0]!.stored).not.toContain(token);
  });

  it('gives the same answer for a wrong name, a wrong password and a disabled account', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    const off = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    await asOwner(tenant, (c) =>
      c.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [off.id]),
    );
    const answers = await Promise.all([
      login('nobody'),
      login(person.username, 'wrong'),
      login(off.username),
    ]);
    const bodies = answers.map((answer) => ({ ...answer.json<object>(), requestId: '' }));
    expect(answers.map((answer) => answer.statusCode)).toEqual([401, 401, 401]);
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
    expect(await log(person)).toEqual([{ action: 'login.failed', details: { step: 'password' } }]);
  });

  it('protects the cookie', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'student' }]);
    const overHttps = await secureApp.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { host: tenant.host, 'x-forwarded-proto': 'https', 'x-forwarded-for': '192.0.2.7' },
      payload: { identifier: person.username, password: PASSWORD },
    });
    expect(overHttps.headers['set-cookie']).toMatch(
      /^__Host-coderog=[\w-]{43}; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
    );
    expect(overHttps.headers['cache-control']).toBe('no-store');
  });

  it('is limited after ten wrong passwords, but only for that address', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'student' }]);
    const from = (ip: string, password: string) =>
      secureApp.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { host: tenant.host, 'x-forwarded-for': ip },
        payload: { identifier: person.username, password },
      });
    const attempts = await Promise.all(
      Array.from({ length: 14 }, () => from('198.51.100.1', 'wrong')),
    );
    expect(attempts.filter((attempt) => attempt.statusCode === 429)).toHaveLength(4);
    const blocked = await from('198.51.100.1', PASSWORD);
    expect(blocked.json()).toMatchObject({ code: 'too_many_attempts' });
    expect(blocked.json<{ retryAfterSeconds: number }>().retryAfterSeconds).toBeGreaterThan(800);
    expect((await from('198.51.100.2', PASSWORD)).statusCode).toBe(200);
  });

  it('is never limited by correct passwords', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'student' }]);
    for (let i = 0; i < 12; i += 1) expect((await login(person.username)).statusCode).toBe(200);
  });

  it('refuses a request from another website', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'student' }]);
    const send = (headers: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: { host: tenant.host, ...headers },
        payload: { identifier: person.username, password: PASSWORD },
      });
    const foreign = [
      { origin: 'https://evil.example' },
      { origin: 'http://nimali.lms.test', 'sec-fetch-site': 'same-site' },
      { origin: 'null' },
      { 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of foreign) {
      expect(outcome(await send(headers as Record<string, string>))).toEqual([
        403,
        'foreign_origin',
      ]);
    }
    const own = await send({ origin: `http://${tenant.host}`, 'sec-fetch-site': 'same-origin' });
    expect(own.statusCode).toBe(200);
  });
});

describe('sessions', () => {
  it('end on logout, after a week without use and after thirty days', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'student' }]);
    expect((await person.call('POST', '/auth/logout')).statusCode).toBe(204);
    expect((await person.call('GET', '/auth/session')).statusCode).toBe(401);

    for (const change of [`last_seen_at = now() - interval '8 days'`, 'expires_at = now()']) {
      const other = await addPerson(app, tenant, [{ preset: 'student' }]);
      expect((await other.call('GET', '/auth/session')).statusCode).toBe(200);
      await asOwner(tenant, (c) =>
        c.query(`UPDATE sessions SET ${change} WHERE user_id = $1`, [other.id]),
      );
      expect((await other.call('GET', '/auth/session')).statusCode).toBe(401);
    }
  });

  it('can be ended one device at a time, and only by their owner', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'student' }]);
    const stranger = await addPerson(app, tenant, [{ preset: 'owner' }]);
    const phone = caller(app, tenant.host, tokenOf(await login(person.username)));
    const { items } = (await phone('GET', '/me/sessions')).json<DeviceList>();
    expect(items.map((item) => item.current).sort()).toEqual([false, true]);
    const other = items.find((item) => !item.current)!;

    expect((await stranger.call('DELETE', `/me/sessions/${other.id}`)).statusCode).toBe(404);
    expect((await person.call('GET', '/auth/session')).statusCode).toBe(200);
    expect((await phone('DELETE', `/me/sessions/${other.id}`)).statusCode).toBe(204);
    expect((await person.call('GET', '/auth/session')).statusCode).toBe(401);
    expect((await phone('GET', '/auth/session')).statusCode).toBe(200);
  });

  it('do not work in another tenant', async () => {
    const other = await freshTenant();
    const person = await addPerson(app, tenant, [{ preset: 'owner' }]);
    const token = tokenOf(await login(person.username));
    expect((await caller(app, tenant.host, token)('GET', '/auth/session')).statusCode).toBe(200);
    expect((await caller(app, other.host, token)('GET', '/auth/session')).statusCode).toBe(401);
    expect((await login(person.username, PASSWORD, other.host)).statusCode).toBe(401);
  });
});

describe('changing a password', () => {
  it('needs the current one and signs out other devices', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'student' }]);
    const phone = caller(app, tenant.host, tokenOf(await login(person.username)));
    const change = (currentPassword: string, newPassword: string) =>
      phone('POST', '/me/password', { currentPassword, newPassword });

    expect(outcome(await change('wrong', 'a much better one'))).toEqual([422, 'wrong_password']);
    expect(outcome(await change(PASSWORD, 'password123'))).toEqual([422, 'weak_password']);
    expect(outcome(await change(PASSWORD, 'short'))).toEqual([400, 'invalid_input']);
    expect((await change(PASSWORD, 'a much better one')).statusCode).toBe(204);
    expect((await phone('GET', '/auth/session')).statusCode).toBe(200);
    expect((await person.call('GET', '/auth/session')).statusCode).toBe(401);
    expect((await login(person.username)).statusCode).toBe(401);
    expect((await login(person.username, 'a much better one')).statusCode).toBe(200);
  });
});

describe('one-time links', () => {
  const link = async (person: Person) => {
    const owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
    const response = await owner.call('POST', `/users/${person.id}/access-link`);
    const { url } = response.json<{ url: string }>();
    expect(url).toMatch(`http://${tenant.host}/set-password#`);
    return url.split('#')[1]!;
  };
  const use = (token: string, password = 'a much better one', host = tenant.host) =>
    visitor('POST', '/auth/password', { token, password }, host);

  it('set a password once and sign out every device', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'student' }]);
    const [token, spare] = [await link(person), await link(person)];
    const other = await freshTenant();
    expect((await use(token, undefined, other.host)).statusCode).toBe(410);
    expect(outcome(await use(token, 'password123'))).toEqual([422, 'weak_password']);

    const results = await Promise.all([use(token), use(token), use(token)]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([204, 410, 410]);
    expect((await use(spare)).statusCode).toBe(410);
    expect((await person.call('GET', '/auth/session')).statusCode).toBe(401);
    expect((await login(person.username, 'a much better one')).statusCode).toBe(200);
  });

  it('expire, and stop working when the account is turned off', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'student' }]);
    const token = await link(person);
    await asOwner(tenant, (c) =>
      c.query('UPDATE user_tokens SET expires_at = now() WHERE user_id = $1', [person.id]),
    );
    expect((await use(token)).statusCode).toBe(410);

    const second = await link(person);
    const owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
    await owner.call('PATCH', `/users/${person.id}`, { disabled: true });
    expect((await use(second)).statusCode).toBe(410);
  });

  it('are not offered by email when the server cannot send any', async () => {
    const response = await visitor('POST', '/auth/password-reset', { email: 'a@example.com' });
    expect(outcome(response)).toEqual([409, 'email_disabled']);
  });
});

describe('two-factor login', () => {
  it('asks for a code that works once', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    const { secret } = await turnOnTwoFactor(person);
    const first = await login(person.username);
    expect(first.json()).toMatchObject({ status: 'two_factor_required' });
    expect(first.cookies).toEqual([]);

    const digits = code(secret);
    const finish = async (value: string) =>
      visitor('POST', '/auth/two-factor', { challenge: await challenge(person), code: value });
    const wrong = digits === '000000' ? '111111' : '000000';
    expect(outcome(await finish(wrong))).toEqual([401, 'invalid_code']);
    const answers = await Promise.all([finish(digits), finish(digits), finish(digits)]);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 401, 401]);
    const session = answers.find((answer) => answer.statusCode === 200)!;
    expect(
      (await caller(app, tenant.host, tokenOf(session))('GET', '/auth/session')).statusCode,
    ).toBe(200);
  });

  it('does not treat the first step as signed in', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    await turnOnTwoFactor(person);
    const step = await challenge(person);
    expect((await caller(app, tenant.host, step)('GET', '/auth/session')).statusCode).toBe(401);
    expect(
      (await visitor('POST', '/auth/password', { token: step, password: 'a much better one' }))
        .statusCode,
    ).toBe(410);
    await asOwner(tenant, (c) =>
      c.query('UPDATE user_tokens SET expires_at = now() WHERE user_id = $1', [person.id]),
    );
    const late = await visitor('POST', '/auth/two-factor', { challenge: step, code: '123456' });
    expect(outcome(late)).toEqual([401, 'challenge_expired']);
  });

  it('accepts each recovery code once', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    const { recoveryCodes } = await turnOnTwoFactor(person);
    const use = async () =>
      visitor('POST', '/auth/two-factor', {
        challenge: await challenge(person),
        code: ` ${recoveryCodes[0]!.toUpperCase()} `,
      });
    expect((await use()).statusCode).toBe(200);
    expect((await use()).statusCode).toBe(401);
    expect((await log(person)).map((entry) => entry.action)).toContain(
      'two_factor.recovery_code_used',
    );
  });

  it('limits guessing, also across many first steps', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    await turnOnTwoFactor(person);
    const codes: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      const response = await visitor('POST', '/auth/two-factor', {
        challenge: await challenge(person),
        code: 'wrong-code',
      });
      codes.push(response.statusCode);
    }
    expect(codes).toEqual([...Array<number>(10).fill(401), 429]);
  });

  it('stores the secret encrypted', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    const setup = await person.call('POST', '/me/two-factor/setup', { password: PASSWORD });
    const { secret, uri } = setup.json<{ secret: string; uri: string }>();
    expect(uri).toContain(`secret=${secret}`);
    const { rows } = await asOwner(tenant, (c) =>
      c.query<{ totp_secret: Buffer }>('SELECT totp_secret FROM users WHERE id = $1', [person.id]),
    );
    expect(rows[0]!.totp_secret).toHaveLength(12 + 16 + 20);
  });

  it('needs the password to turn on or off', async () => {
    const person = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    const wrong = { password: 'wrong' };
    expect((await person.call('POST', '/me/two-factor/setup', wrong)).statusCode).toBe(422);
    await turnOnTwoFactor(person);
    expect((await person.call('POST', '/me/two-factor/disable', wrong)).statusCode).toBe(422);
    const again = await person.call('POST', '/me/two-factor/setup', { password: PASSWORD });
    expect(outcome(again)).toEqual([409, 'two_factor_already_enabled']);
    expect(
      (await person.call('POST', '/me/two-factor/disable', { password: PASSWORD })).statusCode,
    ).toBe(204);
    expect((await login(person.username)).json()).toEqual({ status: 'signed_in' });
  });

  it('can be required for staff, who can do nothing else until it is on', async () => {
    const strict = await freshTenant();
    const owner = await addPerson(app, strict, [{ preset: 'owner' }]);
    const student = await addPerson(app, strict, [{ preset: 'student' }]);
    const custom = await addPerson(app, strict, [{ permissions: ['users.read'] }]);
    await owner.call('PUT', '/security-settings', { staffTwoFactorRequired: true });

    for (const person of [owner, custom]) {
      expect(outcome(await person.call('GET', '/users'))).toEqual([
        403,
        'two_factor_setup_required',
      ]);
      const session = await person.call('GET', '/auth/session');
      expect(session.json()).toMatchObject({ twoFactorSetupRequired: true });
    }
    expect((await student.call('GET', '/me/sessions')).statusCode).toBe(200);

    await turnOnTwoFactor(owner);
    expect((await owner.call('GET', '/users')).statusCode).toBe(200);
    const off = await owner.call('POST', '/me/two-factor/disable', { password: PASSWORD });
    expect(outcome(off)).toEqual([409, 'two_factor_required_by_organization']);
  });
});

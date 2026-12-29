import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AssessmentDetail,
  Checkout,
  ClassDetail,
  CourseDetail,
  Integration,
  IntegrationList,
  InvoiceDetail,
  MessageSettings,
  PaymentOptions,
  SuggestedQuestions,
  Timetable,
} from '@coderog/contracts';
import { aiQuestions } from '@coderog/plugin-ai-questions';
import { checkPlugin, type Plugin } from '@coderog/plugin-sdk';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadPlugins } from '../src/modules/integrations/index.js';
import {
  addPerson,
  asOwner,
  freshTenant,
  ownCell,
  type Person,
  startApp,
  type TestTenant,
  workNow,
} from './support.js';

const EXAMPLES = path.resolve(import.meta.dirname, '../../../examples/plugins');
let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Person;

beforeAll(async () => {
  const plugins = await loadPlugins({
    PLUGINS: ['./acme-pay', './acme-notify', '@coderog/plugin-ai-questions'],
    PLUGINS_PATH: EXAMPLES,
  });
  tenant = await freshTenant();
  app = await startApp({ CELL_ID: await ownCell(tenant) }, plugins);
  owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
});
afterAll(() => app.close());
afterEach(() => vi.unstubAllGlobals());

type Reply = ReturnType<Person['call']>;
async function ok<T>(reply: Reply): Promise<T> {
  const response = await reply;
  expect(response.statusCode, response.body).toBeLessThan(300);
  return (response.body ? response.json() : undefined) as T;
}
const code = async (reply: Reply) => {
  const response = await reply;
  return [response.statusCode, response.json<{ code?: string }>().code];
};

interface Call {
  method: string;
  url: string;
  body: string;
  headers: Record<string, string>;
}
type Answer = object | [number, object] | Error;
/** Answers in place of the services, and keeps what they were asked. */
function services(answer: (call: Call) => Answer): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', (input: string | URL | Request, init: RequestInit = {}) => {
    const call = {
      method: init.method ?? 'GET',
      url: input instanceof Request ? input.url : String(input),
      body:
        init.body instanceof URLSearchParams
          ? init.body.toString()
          : typeof init.body === 'string'
            ? init.body
            : '',
      headers: Object.fromEntries(new Headers(init.headers)),
    };
    calls.push(call);
    const reply = answer(call);
    if (reply instanceof Error) return Promise.reject(reply);
    const [status, body] = Array.isArray(reply) ? (reply as [number, object]) : [200, reply];
    return Promise.resolve(
      new Response(status === 204 ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  });
  return calls;
}
const setUp = (key: string, settings: Record<string, string | boolean>, enabled = true) =>
  owner.call('PUT', `/integrations/${key}`, { enabled, settings });

let titles = 0;
async function openClass(meeting?: object): Promise<ClassDetail> {
  const course = await ok<CourseDetail>(
    owner.call('POST', '/courses', { title: `Course ${(titles += 1)}`, orgUnitId: null }),
  );
  await ok(owner.call('PATCH', `/courses/${course.id}`, { status: 'published' }));
  return ok<ClassDetail>(
    owner.call('POST', '/classes', {
      courseId: course.id,
      name: 'Group A',
      startsOn: new Date().toISOString().slice(0, 10),
      slots: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        startTime: '12:00',
        durationMinutes: 60,
      })),
      ...(meeting ? { meeting } : {}),
    }),
  );
}
/** Where this person gets when they join a lesson that is about to start. */
async function enter(who: Person, classId: string) {
  const query = new URLSearchParams({
    from: new Date().toISOString(),
    to: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    classId,
  });
  const { items } = await ok<Timetable>(owner.call('GET', `/timetable?${query.toString()}`));
  const { id } = items[0]!;
  await asOwner(tenant, (client) =>
    client.query(
      `UPDATE class_sessions SET starts_at = now(), ends_at = now() + interval '1 hour'
       WHERE id = $1`,
      [id],
    ),
  );
  return who.call('GET', `/sessions/${id}/meeting`);
}

describe('Zoom', () => {
  const ACCOUNT = {
    accountId: 'acc',
    clientId: 'client',
    clientSecret: 'zoom-secret',
    host: 'teacher@example.com',
  };
  const TOKEN = { access_token: 'zoom-token', scope: 'meeting:write:meeting:admin' };
  let meetings = 0;
  const zoom = ({ url, method }: Call): Answer => {
    if (url === 'https://zoom.us/oauth/token') return TOKEN;
    if (method === 'POST') {
      meetings += 1;
      return [201, { id: meetings, join_url: `https://zoom.us/j/${meetings}?pwd=x` }];
    }
    if (method === 'DELETE') return [204, {}];
    return { start_url: 'https://zoom.us/s/start?zak=secret' };
  };

  it('is checked before it is turned on, and its secret is never shown', async () => {
    services(() => [400, { reason: 'Invalid client_id or client_secret' }]);
    const refused = await setUp('zoom', ACCOUNT);
    expect(refused.statusCode).toBe(502);
    expect(refused.json()).toMatchObject({
      code: 'service_failed',
      title: expect.stringContaining('Invalid client_id'),
    });
    services(() => ({ ...TOKEN, scope: 'user:read:admin' }));
    expect((await setUp('zoom', ACCOUNT)).body).toContain('Add the scope');
    expect(await code(setUp('zoom', { ...ACCOUNT, host: 'nobody' }))).toEqual([
      400,
      'invalid_input',
    ]);

    services(zoom);
    const saved = await setUp('zoom', ACCOUNT);
    expect(saved.json()).toMatchObject({ enabled: true, savedSecrets: ['clientSecret'] });
    // An empty secret keeps the old one.
    const again = await setUp('zoom', { ...ACCOUNT, clientSecret: '' });
    expect(again.json()).toMatchObject({ enabled: true, savedSecrets: ['clientSecret'] });
    expect((await owner.call('GET', '/integrations')).body).not.toContain('zoom-secret');
    const stored = await asOwner(tenant, (client) =>
      client.query<{ secrets: Buffer; settings: object }>(
        'SELECT secrets, settings FROM integrations',
      ),
    );
    expect(stored.rows[0]!.secrets.toString()).not.toContain('zoom-secret');
    expect(JSON.stringify(stored.rows[0]!.settings)).not.toContain('zoom-secret');
  });

  it('makes one meeting for a class, and lets only teachers in as the host', async () => {
    const calls = services(zoom);
    expect(await ok(owner.call('GET', '/classes/meeting-providers'))).toEqual({
      items: [{ key: 'zoom', name: 'Zoom', hosts: true }],
    });
    const group = await openClass({ kind: 'provider', provider: 'zoom', host: 'b@example.com' });
    expect(group.meetingState).toEqual({ name: 'Zoom', ready: true, error: '' });
    const made = calls.filter(({ url }) => url.endsWith('/meetings'));
    expect(made).toHaveLength(1);
    expect(made[0]!.url).toBe('https://api.zoom.us/v2/users/b%40example.com/meetings');
    expect(JSON.parse(made[0]!.body)).toMatchObject({ topic: 'Group A', type: 3 });

    const student = await addPerson(app, tenant, [{ preset: 'student' }]);
    await ok(owner.call('POST', `/classes/${group.id}/students`, { userIds: [student.id] }));
    const [join, start] = [await enter(student, group.id), await enter(owner, group.id)];
    expect(join.headers.location).toBe(`https://zoom.us/j/${meetings}?pwd=x`);
    expect(start.headers.location).toBe('https://zoom.us/s/start?zak=secret');
    // Nobody gets the address outside of a lesson.
    expect((await student.call('GET', '/learning/classes')).body).not.toContain('zoom.us');

    // Another name does not make another meeting. Another place gives this one back.
    await ok(owner.call('PATCH', `/classes/${group.id}`, { name: 'Group B' }));
    await ok(owner.call('PATCH', `/classes/${group.id}`, { meeting: { kind: 'none' } }));
    await workNow(app, tenant, 'classes.meeting_remove');
    expect(calls.filter(({ url }) => url.endsWith('/meetings'))).toHaveLength(1);
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      url: `https://api.zoom.us/v2/meetings/${meetings}`,
    });
  });

  it('keeps the class when Zoom has a problem, and tries again', async () => {
    services((call) =>
      call.url.endsWith('/meetings') ? [429, { message: 'Daily limit' }] : zoom(call),
    );
    const group = await openClass({ kind: 'provider', provider: 'zoom' });
    expect(group.meetingState).toEqual({ name: 'Zoom', ready: false, error: 'Zoom: Daily limit' });
    expect(await code(owner.call('POST', `/classes/${group.id}/meeting`))).toEqual([
      502,
      'service_failed',
    ]);
    // The browser shows a page of its own, because it opens the lesson in a new tab.
    const waiting = (await enter(owner, group.id)).raw.req.url!;
    const shown = await app.inject({
      url: waiting,
      headers: { host: tenant.host, cookie: owner.cookie, 'sec-fetch-dest': 'document' },
    });
    const lesson = waiting.split('/').at(-2);
    expect([shown.statusCode, shown.headers.location]).toEqual([
      302,
      `/meetings/${lesson}?problem=service_failed`,
    ]);
    services(zoom);
    const fixed = await ok<ClassDetail>(owner.call('POST', `/classes/${group.id}/meeting`));
    expect(fixed.meetingState).toMatchObject({ ready: true, error: '' });
  });

  it('makes a new meeting when someone deleted the old one there', async () => {
    services(zoom);
    const group = await openClass({ kind: 'provider', provider: 'zoom' });
    const old = meetings;
    services((call) =>
      call.method === 'GET' && call.url.endsWith(`/${old}`) ? [404, {}] : zoom(call),
    );
    expect((await enter(owner, group.id)).headers.location).toContain('zoom.us/s/start');
    expect(meetings).toBe(old + 1);
  });

  it('makes one meeting when many people come at the same time', async () => {
    services(() => new Error('offline'));
    const group = await openClass({ kind: 'provider', provider: 'zoom' });
    services(zoom);
    const before = meetings;
    await Promise.all(
      Array.from({ length: 10 }, () => owner.call('POST', `/classes/${group.id}/meeting`)),
    );
    expect(meetings).toBe(before + 1);
  });

  it('cannot be chosen when it is off, or by another organization', async () => {
    services(zoom);
    await ok(setUp('zoom', { ...ACCOUNT, clientSecret: '' }, false));
    const group = await openClass();
    const meeting = { kind: 'provider', provider: 'zoom' };
    expect(await code(owner.call('PATCH', `/classes/${group.id}`, { meeting }))).toEqual([
      409,
      'meeting_provider_off',
    ]);
    await ok(setUp('zoom', { ...ACCOUNT, clientSecret: '' }));
  });
});

describe('Google Meet', () => {
  const SCOPE = 'https://www.googleapis.com/auth/meetings.space.created';
  const idToken = `x.${Buffer.from('{"email":"office@example.com"}').toString('base64url')}.x`;
  const google = ({ url, body }: Call): Answer => {
    if (url.includes('oauth2')) {
      return body.includes('authorization_code')
        ? { refresh_token: 'google-refresh', scope: `openid ${SCOPE}`, id_token: idToken }
        : { access_token: 'google-access' };
    }
    return { name: 'spaces/abc', meetingUri: 'https://meet.google.com/abc-defg-hij' };
  };
  const connect = async () => {
    const { url } = await ok<{ url: string }>(
      owner.call('POST', '/integrations/google-meet/connection'),
    );
    return new URL(url).searchParams;
  };
  const back = (who: Person, params: Record<string, string>) =>
    who.call('GET', `/integrations/google-meet/callback?${new URLSearchParams(params).toString()}`);
  const outcome = (reply: Awaited<Reply>) => [reply.statusCode, reply.headers.location];

  it('is connected by signing in at Google', async () => {
    const calls = services(google);
    expect(await code(owner.call('POST', '/integrations/google-meet/connection'))).toEqual([
      409,
      'settings_first',
    ]);
    const settings = { clientId: 'client', clientSecret: 'google-secret', open: true };
    expect(await code(setUp('google-meet', settings))).toEqual([409, 'connect_first']);
    await ok(setUp('google-meet', settings, false));

    const asked = await connect();
    expect(asked.get('scope')).toContain(SCOPE);
    const redirect = `http://${tenant.host}/api/v1/integrations/google-meet/callback`;
    expect(asked.get('redirect_uri')).toBe(redirect);
    const state = asked.get('state')!;

    // A link that someone else made must not connect their account.
    const admin = await addPerson(app, tenant, [{ preset: 'admin' }]);
    expect(outcome(await back(admin, { code: 'x', state }))).toEqual([
      302,
      '/integrations?connection=connection_expired',
    ]);
    expect(outcome(await back(owner, { error: 'access_denied', state }))).toEqual([
      302,
      '/integrations?connection=refused',
    ]);
    expect(outcome(await back(owner, { code: 'x', state }))).toEqual([
      302,
      '/integrations?connection=connected',
    ]);
    expect(calls.at(-1)!.body).toContain(encodeURIComponent(redirect));
    const { items } = await ok<IntegrationList>(owner.call('GET', '/integrations'));
    expect(items.find(({ key }) => key === 'google-meet')).toMatchObject({
      enabled: true,
      connection: { connected: true, account: 'office@example.com' },
    });
  });

  it('makes a room for a class', async () => {
    const calls = services(google);
    const group = await openClass({ kind: 'provider', provider: 'google-meet' });
    expect(group.meetingState).toMatchObject({ name: 'Google Meet', ready: true });
    expect(JSON.parse(calls.at(-1)!.body)).toEqual({ config: { accessType: 'OPEN' } });
    expect((await enter(owner, group.id)).headers.location).toBe(
      'https://meet.google.com/abc-defg-hij',
    );
  });

  it('says what to do when Google ended the connection, and forgets it on request', async () => {
    services(() => [400, { error: 'invalid_grant' }]);
    const group = await openClass({ kind: 'provider', provider: 'google-meet' });
    expect(group.meetingState!.error).toContain('Connect it again');
    await ok(owner.call('DELETE', '/integrations/google-meet/connection'));
    expect(
      await code(setUp('google-meet', { clientId: 'client', clientSecret: '', open: true })),
    ).toEqual([409, 'connect_first']);
  });

  it('needs a new connection for another client', async () => {
    services(google);
    await ok(setUp('google-meet', { clientId: 'client', clientSecret: '' }, false));
    await back(owner, { code: 'x', state: (await connect()).get('state')! });
    const other = await setUp('google-meet', { clientId: 'other', clientSecret: '' }, false);
    expect(other.json<Integration>().connection!.connected).toBe(false);
  });
});

describe('a plugin', () => {
  it('for payments takes money like PayHere', async () => {
    const student = await addPerson(app, tenant, [{ preset: 'student' }]);
    const options = () => ok<PaymentOptions>(student.call('GET', '/learning/payment-options'));
    expect((await options()).online).toEqual([]);
    await ok(setUp('acme-pay', { shop: '77', secret: 'pay-secret', testing: true }));
    expect((await options()).online).toEqual([
      { gateway: 'acme-pay', name: 'Acme Pay', currencies: ['LKR', 'USD'], sandbox: true },
    ]);

    const bill = () =>
      ok<InvoiceDetail>(
        owner.call('POST', '/invoices', {
          studentId: student.id,
          currency: 'USD',
          dueOn: '2099-01-01',
          lines: [{ text: 'Books', quantity: 1, unitAmount: 100_00 }],
        }),
      );
    const { id } = await bill();
    const checkout = (gateway: string) =>
      student.call('POST', '/learning/payments/checkout', {
        gateway,
        invoiceIds: [id],
        payer: {
          firstName: 'A',
          lastName: 'B',
          email: 'a@example.com',
          phone: '1',
          address: 'x',
          city: 'y',
          country: 'z',
        },
      });
    services(() => [500, {}]);
    const failed = await checkout('acme-pay');
    expect(failed.json()).toMatchObject({
      code: 'service_failed',
      title: 'Acme Pay did not accept this payment',
    });
    services(() => ({ page: 'https://evil.example/1' }));
    expect(await code(checkout('acme-pay'))).toEqual([502, 'service_failed']);
    expect((await checkout('payhere')).statusCode).toBe(409);

    const calls = services(() => ({ page: 'https://pay.acme-pay.example/1' }));
    const { paymentId, url, fields } = await ok<Checkout>(checkout('acme-pay'));
    expect([url, fields]).toEqual(['https://pay.acme-pay.example/1', null]);
    const sent = JSON.parse(calls[0]!.body) as { notify: string; order: string };
    expect(sent.order).toBe(paymentId);

    const notify = (
      content: object,
      secret = 'pay-secret',
      { path = new URL(sent.notify).pathname, host = tenant.host } = {},
    ) => {
      const payload = JSON.stringify(content, null, 1);
      return app.inject({
        method: 'POST',
        url: path,
        headers: {
          host,
          'content-type': 'application/json',
          'x-acme-signature': createHmac('sha256', secret).update(payload).digest('hex'),
        },
        payload,
      });
    };
    const paid = { order: paymentId, id: 'ref-1', state: 'paid', currency: 'USD', amount: 100_00 };
    const due = async () => (await ok<InvoiceDetail>(owner.call('GET', `/invoices/${id}`))).due;
    expect((await notify(paid, 'wrong')).statusCode).toBe(400);
    expect((await notify(paid, 'x', { path: '/api/v1/payments/notify/zoom' })).statusCode).toBe(
      404,
    );
    expect((await notify({ ...paid, amount: 0.5 })).statusCode).toBe(400);
    expect(await due()).toBe(100_00);
    // Also after it was turned off, because the person has paid.
    await ok(setUp('acme-pay', { shop: '77', secret: '', testing: true }, false));
    expect((await notify(paid)).statusCode).toBe(200);
    expect((await notify(paid)).statusCode).toBe(200);
    expect(await due()).toBe(0);
    await ok(setUp('acme-pay', { shop: '77', secret: '', testing: true }));

    // The browser may go to its page.
    const page = await app.inject({ url: '/api/v1/site', headers: { host: tenant.host } });
    expect(page.headers['content-security-policy']).toContain('https://pay.acme-pay.example');
  });

  it('for SMS sends messages, and tries again only when that is safe', async () => {
    const calls = services(({ url }) => (url.endsWith('/ping') ? {} : { id: 'sms-1' }));
    const sms = { provider: 'plugin', plugin: 'acme-notify', enabled: true };
    expect(await code(owner.call('PUT', '/message-settings/sms', sms))).toEqual([
      409,
      'plugin_off',
    ]);
    await ok(setUp('acme-notify', { token: 't', officePhone: '+94110000000' }));
    const saved = await ok<MessageSettings>(owner.call('PUT', '/message-settings/sms', sms));
    expect(saved.sms).toMatchObject({
      enabled: true,
      plugin: 'acme-notify',
      plugins: [{ key: 'acme-notify', name: 'Acme Notify' }],
    });
    const contact = { phone: '+94771234567', email: false, sms: true, whatsapp: false };
    await ok(owner.call('PUT', '/me/contact', contact));
    const test = () => ok(owner.call('POST', '/messages/test', { channel: 'sms' }));
    const last = async () =>
      (
        await ok<{ items: { status: string; error: string }[] }>(
          owner.call('GET', '/messages?show=all'),
        )
      ).items[0];
    await test();
    await workNow(app, tenant, 'messages%');
    expect(await last()).toMatchObject({ status: 'sent' });
    expect(JSON.parse(calls.at(-1)!.body)).toMatchObject({ to: '+94771234567' });

    let tries = 0;
    services(() => ((tries += 1), [500, {}]));
    await test();
    await workNow(app, tenant, 'messages%');
    expect(await last()).toMatchObject({ status: 'failed' });
    expect(tries).toBe(1);

    services(() => ((tries += 1), tries < 4 ? [429, {}] : { id: 'x' }));
    await test();
    for (let round = 0; round < 3; round += 1) {
      await asOwner(tenant, async (client) => {
        await client.query('UPDATE messages SET next_try_at = now()');
        await client.query(`SELECT enqueue_job('messages.send', '{}')`);
      });
      await workNow(app, tenant, 'messages%');
    }
    expect(await last()).toMatchObject({ status: 'sent' });
    expect(tries).toBe(4);
  });

  it('hears about events', async () => {
    const calls = services(() => ({ id: 'x' }));
    const student = await addPerson(app, tenant, [{ preset: 'student' }]);
    const { id } = await ok<InvoiceDetail>(
      owner.call('POST', '/invoices', {
        studentId: student.id,
        currency: 'USD',
        dueOn: '2099-01-01',
        lines: [{ text: 'Books', quantity: 1, unitAmount: 500 }],
      }),
    );
    await workNow(app, tenant, 'plugins.event');
    expect(calls).toEqual([]);
    const paidOn = new Date().toISOString().slice(0, 10);
    await ok(
      owner.call('POST', '/payments', { invoiceIds: [id], amount: 500, method: 'cash', paidOn }),
    );
    await workNow(app, tenant, 'plugins.event');
    expect(calls.map(({ body }) => JSON.parse(body) as object)).toEqual([
      { to: '+94110000000', text: 'A payment arrived.', key: expect.any(String) },
    ]);
  });

  it('belongs to the organization that turned it on', async () => {
    const other = await freshTenant();
    const plugins = await loadPlugins({ PLUGINS: ['./acme-pay'], PLUGINS_PATH: EXAMPLES });
    const second = await startApp({}, plugins);
    try {
      const stranger = await addPerson(second, other, [{ preset: 'owner' }]);
      const { items } = await ok<IntegrationList>(stranger.call('GET', '/integrations'));
      expect(items.map(({ key, enabled, savedSecrets }) => [key, enabled, savedSecrets])).toEqual([
        ['zoom', false, []],
        ['google-meet', false, []],
        ['acme-pay', false, []],
      ]);
      const options = await ok<PaymentOptions>(stranger.call('GET', '/learning/payment-options'));
      expect(options.online).toEqual([]);
    } finally {
      await second.close();
    }
  });
});

describe('help with quiz questions', () => {
  const QUESTIONS = [
    {
      kind: 'single',
      text: 'What is 2 + 2?',
      explanation: 'Two and two make four.',
      options: [
        { text: '4', correct: true },
        { text: '5', correct: false },
      ],
      correct: false,
      accepted: [],
    },
    {
      kind: 'true_false',
      text: '7 is prime',
      explanation: '',
      options: [],
      correct: true,
      accepted: [],
    },
    {
      kind: 'short',
      text: 'The capital of Sri Lanka?',
      explanation: '',
      options: [],
      correct: false,
      accepted: ['Kotte'],
    },
    // Two right answers do not fit this kind, so nobody sees it.
    {
      kind: 'single',
      text: 'Broken',
      explanation: '',
      options: [
        { text: 'a', correct: true },
        { text: 'b', correct: true },
      ],
      correct: false,
      accepted: [],
    },
  ];
  const message = (fields: object = {}) => ({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-6',
    stop_reason: 'end_turn',
    stop_details: null,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
    content: [
      { type: 'thinking', thinking: '', signature: 'x' },
      { type: 'text', text: JSON.stringify({ questions: QUESTIONS }) },
    ],
    ...fields,
  });
  const input = { material: 'Numbers', count: 5, kinds: ['single', 'true_false', 'short'] };
  let quiz: string;
  const suggest = (who = owner, body: object = input) =>
    who.call('POST', `/assessments/${quiz}/question-suggestions`, body);

  beforeAll(async () => {
    const { courseId } = await openClass();
    ({ id: quiz } = await ok<AssessmentDetail>(
      owner.call('POST', '/assessments', { courseId, kind: 'quiz', title: 'Quiz' }),
    ));
  });

  it('is off until the organization turns it on', async () => {
    expect(await ok(owner.call('GET', '/question-assistant'))).toEqual({ assistant: null });
    expect(await code(suggest())).toEqual([409, 'assistant_off']);
    const calls = services(({ url }) =>
      url.includes('/models/') ? { id: 'claude-opus-5-6', type: 'model' } : message(),
    );
    await ok(setUp('ai-questions', { apiKey: 'ai-secret', model: '' }));
    expect(calls.map(({ url }) => url)).toEqual([
      'https://api.anthropic.com/v1/models/claude-opus-5-6',
    ]);
    expect(await ok(owner.call('GET', '/question-assistant'))).toMatchObject({
      assistant: { name: 'Claude (Anthropic)', dataNotice: { en: expect.any(String) } },
    });
  });

  it('suggests questions that fit, and saves nothing', async () => {
    const calls = services(() => message());
    const { items } = await ok<SuggestedQuestions>(suggest());
    expect(items.map(({ kind, text }) => [kind, text])).toEqual([
      ['single', 'What is 2 + 2?'],
      ['true_false', '7 is prime'],
      ['short', 'The capital of Sri Lanka?'],
    ]);
    const { questions } = await ok<AssessmentDetail>(owner.call('GET', `/assessments/${quiz}`));
    expect(questions).toEqual([]);

    const sent = JSON.parse(calls[0]!.body) as Record<string, unknown>;
    expect(sent).toMatchObject({
      model: 'claude-opus-5-6',
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
    });
    expect(calls[0]!.headers.authorization).toBe('Bearer ai-secret');
    // Nothing about people goes out.
    expect(calls[0]!.body).not.toContain(owner.username);

    // A teacher can add one as it is.
    const added = await owner.call('POST', `/assessments/${quiz}/questions`, {
      question: items[0],
    });
    expect(added.statusCode, added.body).toBe(201);
  });

  it.each([
    [[401, { type: 'error', error: { type: 'authentication_error', message: 'x' } }], 'API key'],
    [message({ stop_reason: 'refusal', content: [] }), 'did not want'],
    [message({ stop_reason: 'max_tokens' }), 'too long'],
    [message({ stop_reason: 'schema_enforcement_failed' }), 'Try again'],
    [message({ content: [{ type: 'text', text: '{"questions":[]}' }] }), 'no question'],
  ] as [Answer, string][])('explains a problem (%#)', async (answer, words) => {
    services(() => answer);
    const reply = await suggest();
    expect(reply.json()).toMatchObject({
      code: 'service_failed',
      title: expect.stringContaining(words),
    });
  });

  it('is for the teachers of the quiz, and not without end', async () => {
    services(() => message());
    const student = await addPerson(app, tenant, [{ preset: 'student' }]);
    expect((await suggest(student)).statusCode).toBe(404);
    const teacher = await addPerson(app, tenant, [{ preset: 'admin' }]);
    for (let i = 0; i < 30; i += 1) await ok(suggest(teacher));
    expect(await code(suggest(teacher))).toEqual([429, 'too_many_attempts']);
  });
});

describe('loading plugins', () => {
  const load = (...names: string[]) => loadPlugins({ PLUGINS: names, PLUGINS_PATH: EXAMPLES });

  it('stops the server with a clear message', async () => {
    await expect(load('./missing')).rejects.toThrow('The plugin ./missing cannot be loaded');
    await expect(load('lru-cache')).rejects.toThrow('has to export an object');
    await expect(load('./acme-pay', './acme-pay')).rejects.toThrow('"acme-pay" is already used');
  });

  it('names everything that is wrong', () => {
    const wrong = checkPlugin({
      apiVersion: 2,
      key: 'My Plugin',
      name: '',
      settings: [
        { key: 'a', label: 'A', type: 'text', pattern: '(' },
        { key: 'a', label: 'A', type: 'choice' },
      ],
      payments: { currencies: ['usd'], origins: ['https://x.example/path'], checkout: true },
    });
    expect(wrong).toEqual([
      'apiVersion has to be 1, but is 2',
      expect.stringContaining('key has to be'),
      'name is missing',
      'settings[0].pattern is not valid',
      'settings[1].key "a" is there twice',
      'settings[1].options needs a value and a label for each choice',
      'payments needs the functions checkout and read',
      expect.stringContaining('payments.currencies'),
      expect.stringContaining('payments.origins'),
    ]);
    expect(checkPlugin(aiQuestions() satisfies Plugin)).toEqual([]);
  });

  it('works with exactly the examples in the guide', async () => {
    const guide = await readFile(path.join(EXAMPLES, '../../docs/plugins.md'), 'utf8');
    for (const name of ['acme-pay', 'acme-notify']) {
      const code = await readFile(path.join(EXAMPLES, name, 'index.js'), 'utf8');
      expect(guide.includes(code), name).toBe(true);
    }
    const [, hello] = /```js\n(export default \{[^]*?)```/.exec(guide)!;
    const { default: plugin } = (await import(
      `data:text/javascript,${encodeURIComponent(hello!)}`
    )) as { default: Plugin };
    expect(checkPlugin(plugin)).toEqual([]);
    const account = { tenantId: 'x', settings: { server: 'video.example.com' } };
    const request = { title: 'Group A', timeZone: 'UTC', host: null };
    const { joinUrl } = await plugin.meetings!.create(account, request);
    expect(joinUrl).toMatch(/^https:\/\/video\.example\.com\/[0-9a-f-]{36}\?title=Group%20A$/);
  });
});

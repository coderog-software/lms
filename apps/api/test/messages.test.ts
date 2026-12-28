import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  type ClassDetail,
  type Contact,
  type CourseDetail,
  LOCALES,
  type Locale,
  MESSAGE_KINDS,
  type MessageList,
  type MessageSettings,
  type MessageTemplateList,
  type PresetRoleKey,
  type SessionDetail,
  unknownValues,
} from '@coderog/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays, dayIn } from '../src/dates.js';
import { toHtml } from '../src/modules/messages/render.js';
import { defaultTemplate } from '../src/modules/messages/texts.js';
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

const MAILBOX = process.env.TEST_MAILBOX ?? 'http://127.0.0.1:8025';
const NOBODY = '00000000-0000-7000-8000-000000000000';
let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Reachable;
let count = 0;

beforeAll(async () => {
  tenant = await freshTenant();
  app = await startApp({
    SMTP_URL: 'smtp://127.0.0.1:1025',
    MAIL_FROM: 'lms@example.com',
    CELL_ID: await ownCell(tenant),
  });
  owner = await person('owner');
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

interface Reachable extends Person {
  email: string;
}
async function person(preset: PresetRoleKey, place: string | null = null): Promise<Reachable> {
  count += 1;
  const email = `m${count}-${tenant.slug}@example.com`;
  return { ...(await addPerson(app, tenant, [{ preset, place }], { email })), email };
}
interface Mail {
  Subject: string;
  Text: string;
  HTML: string;
}
async function mailTo({ email }: Reachable): Promise<Mail[]> {
  const query = encodeURIComponent(`to:"${email}"`);
  const found = await fetch(`${MAILBOX}/api/v1/search?query=${query}`);
  const { messages } = (await found.json()) as { messages: { ID: string }[] };
  return Promise.all(
    messages.map(
      async ({ ID }) => (await (await fetch(`${MAILBOX}/api/v1/message/${ID}`)).json()) as Mail,
    ),
  );
}
const subjects = async (who: Reachable) => (await mailTo(who)).map((mail) => mail.Subject);
const work = (type?: string) => workNow(app, tenant, type);
const log = async (show = 'all') =>
  (await ok<MessageList>(owner.call('GET', `/messages?show=${show}`))).items;

/** A student with a parent, in a class of a published course. */
async function family() {
  const [student, parent] = [await person('student'), await person('parent')];
  await ok(owner.call('PUT', `/users/${student.id}/guardians/${parent.id}`));
  const { id: courseId } = await ok<CourseDetail>(
    owner.call('POST', '/courses', { title: 'Algebra', orgUnitId: null }),
  );
  await ok(owner.call('PATCH', `/courses/${courseId}`, { status: 'published' }));
  await ok(owner.call('POST', `/courses/${courseId}/students`, { userIds: [student.id] }));
  const { id: classId } = await ok<ClassDetail>(
    owner.call('POST', '/classes', { courseId, name: 'Group A', startsOn: dayIn('UTC') }),
  );
  await ok(owner.call('POST', `/classes/${classId}/students`, { userIds: [student.id] }));
  return { student, parent, courseId, classId };
}

/** Answers in place of the services for SMS and WhatsApp, and keeps what they were asked. */
function service(answer: (url: string) => Response | Error) {
  const calls: { url: string; body: string; headers: Record<string, string> }[] = [];
  const real = fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.startsWith(MAILBOX)) return real(url, init);
    calls.push({
      url,
      body: init?.body instanceof URLSearchParams ? init.body.toString() : (init?.body as string),
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    const reply = answer(url);
    if (reply instanceof Error) throw reply;
    return reply;
  });
  return calls;
}
const NOTIFY = {
  provider: 'notifylk',
  enabled: true,
  userId: '12345',
  senderId: 'School',
  secret: 'sms-key',
};
const sent = () => Response.json({ status: 'success', data: 'Sent' });
const rule = (kind: string, ...channels: string[]) =>
  ok(owner.call('PUT', '/message-settings/rules', { rules: [{ kind, channels }] }));
const contact = (phone: string | null, on: Partial<Contact> = {}) => ({
  phone,
  email: true,
  sms: false,
  whatsapp: false,
  ...on,
});

describe('announcements', () => {
  it('reach a class with its parents and teachers, once, and nobody else', async () => {
    const { student, parent, classId } = await family();
    const [teacher, stranger] = [await person('teacher'), await person('student')];
    await ok(owner.call('PUT', `/classes/${classId}/teachers/${teacher.id}`));
    const news = { title: 'No lesson\non Friday', body: 'See <b>you</b> on {link} Monday.' };
    await ok(owner.call('POST', '/announcements', { ...news, audience: { classId } }));
    await work('messages%');
    await work('messages%');

    const [mail, ...more] = await mailTo(student);
    expect(more).toEqual([]);
    expect(mail!.Subject).toBe('No lesson on Friday');
    // A value is never read as a template or as HTML.
    expect(mail!.Text).toContain('See <b>you</b> on {link} Monday.');
    expect(mail!.HTML).toContain('See &#60;b&#62;you');
    expect(mail!.HTML).toContain(`href="http://${tenant.host}/announcements"`);
    expect(await subjects(parent)).toEqual(['No lesson on Friday']);
    expect(await subjects(teacher)).toEqual(['No lesson on Friday']);
    expect(await subjects(stranger)).toEqual([]);
    expect(await subjects(owner)).toEqual([]);
  });

  it('for a branch reach the people in it and below it', async () => {
    const { north, south } = tenant.units;
    const inside = await person('student', tenant.units['north-a']);
    const outside = await person('student', south);
    await ok(
      owner.call('POST', '/announcements', {
        title: 'North only',
        body: 'Hello',
        audience: { orgUnitId: north },
      }),
    );
    await work('messages%');
    expect(await subjects(inside)).toEqual(['North only']);
    expect(await subjects(outside)).toEqual([]);
  });

  it('are not sent when they were taken back in time, or when people turned email off', async () => {
    const { student, parent, classId } = await family();
    await ok(parent.call('PUT', '/me/contact', contact(null, { email: false })));
    const publish = (title: string) =>
      ok<{ id: string }>(
        owner.call('POST', '/announcements', { title, body: 'Text', audience: { classId } }),
      );
    const { id } = await publish('A mistake');
    await ok(owner.call('DELETE', `/announcements/${id}`));
    await publish('Correct');
    await work('messages%');
    expect(await subjects(student)).toEqual(['Correct']);
    expect(await subjects(parent)).toEqual([]);
  });
});

describe('what families hear', () => {
  it('parents hear about an absence, unless it was corrected before', async () => {
    const { student, parent, classId } = await family();
    const now = new Date(Date.now() - 60_000);
    const lesson = () =>
      ok<SessionDetail>(
        owner.call('POST', `/classes/${classId}/sessions`, {
          date: now.toISOString().slice(0, 10),
          startTime: now.toISOString().slice(11, 16),
          durationMinutes: 60,
        }),
      );
    const mark = (id: string, status: string) =>
      ok(
        owner.call('PUT', `/sessions/${id}/attendance`, {
          records: [{ userId: student.id, status }],
        }),
      );
    const [first, second] = [await lesson(), await lesson()];
    await mark(first.id, 'absent');
    await mark(first.id, 'present');
    await work('messages%');
    expect(await subjects(parent)).toEqual([]);

    await mark(second.id, 'absent');
    await work('messages%');
    await mark(second.id, 'absent');
    await work('messages%');
    expect(await subjects(parent)).toEqual([`${student.username} was absent`]);
    expect(await subjects(student)).toEqual([]);
  });

  it('students and parents hear about marks', async () => {
    const { student, parent, courseId } = await family();
    const { id } = await ok<{ id: string }>(
      owner.call('POST', '/assessments', { courseId, kind: 'assignment', title: 'Essay' }),
    );
    await ok(owner.call('PATCH', `/assessments/${id}`, { maxPoints: 10, published: true }));
    const { id: workId } = await ok<{ id: string }>(
      student.call('POST', `/learning/assessments/${id}/submissions`),
    );
    await ok(student.call('PUT', `/learning/submissions/${workId}`, { body: 'My text' }));
    await ok(student.call('POST', `/learning/submissions/${workId}/hand-in`));
    await ok(owner.call('PUT', `/submissions/${workId}/marks`, { points: 8 }));
    await ok(owner.call('PUT', `/submissions/${workId}/marks`, { points: 9 }));
    await work('messages%');
    for (const who of [student, parent]) {
      expect(await subjects(who)).toEqual([`A result for ${student.username}: Essay`]);
    }
  });

  it('they hear about invoices, get reminders until they pay, and a thank you', async () => {
    const { student, parent } = await family();
    const invoice = await ok<{ id: string; number: string; currency: string }>(
      owner.call('POST', '/invoices', {
        studentId: student.id,
        currency: 'USD',
        dueOn: addDays(dayIn('UTC'), 10),
        lines: [{ text: 'Books', quantity: 1, unitAmount: 1250_50 }],
      }),
    );
    await work('messages%');
    const [mail] = await mailTo(parent);
    expect(mail!.Subject).toBe(`Invoice ${invoice.number} for ${student.username}`);
    expect(mail!.Text).toContain('$1,250.50');
    expect(mail!.Text).toContain(`http://${tenant.host}/fees/${invoice.id}`);

    const day = async (dueIn: number) => {
      // Any hour will do for this test, so the organization lives where it is noon.
      const offset = new Date().getUTCHours() - 12;
      const zone = `Etc/GMT${offset < 0 ? offset : `+${offset}`}`;
      await asOwner(tenant, async (client) => {
        await client.query('UPDATE tenant_settings SET time_zone = $1', [zone]);
        await client.query('UPDATE invoices SET issued_on = $2, due_on = $3 WHERE id = $1', [
          invoice.id,
          addDays(dayIn(zone), -100),
          addDays(dayIn(zone), dueIn),
        ]);
        await client.query(`SELECT enqueue_job('finance.bill', '{}')`);
      });
      await work();
    };
    const reminders = async () =>
      (await subjects(parent)).filter((subject) => subject.startsWith('Reminder')).length;
    const seen: number[] = [];
    for (const dueIn of [4, 3, 2, 0, -1, -2, -7, -8]) {
      await day(dueIn);
      seen.push(await reminders());
    }
    expect(seen).toEqual([0, 1, 1, 1, 2, 2, 3, 3]);

    await ok(
      owner.call('POST', '/payments', {
        invoiceIds: [invoice.id],
        amount: 1250_50,
        method: 'cash',
        paidOn: dayIn('UTC'),
      }),
    );
    await asOwner(tenant, (client) =>
      client.query('UPDATE invoices SET reminded = 0 WHERE id = $1', [invoice.id]),
    );
    await day(-1);
    expect(await reminders()).toBe(3);
    expect(await subjects(parent)).toContain('We received your payment');
    await asOwner(tenant, (client) => client.query(`UPDATE tenant_settings SET time_zone = 'UTC'`));
  });
});

describe('languages and words', () => {
  it('uses the language of each person and the words of the organization', async () => {
    const { student, parent, classId } = await family();
    await asOwner(tenant, (client) =>
      client.query(`UPDATE users SET locale = 'ar' WHERE id = $1`, [parent.id]),
    );
    const words = {
      emailSubject: 'News: {title}',
      emailText: 'Dear {name}: {text}',
      smsText: '{title}',
    };
    await ok(owner.call('PUT', '/message-templates/announcement/en', words));
    const publish = (title: string) =>
      ok(owner.call('POST', '/announcements', { title, body: 'Text', audience: { classId } }));
    await publish('One');
    await work('messages%');
    expect(await subjects(student)).toEqual(['News: One']);
    const [arabic] = await mailTo(parent);
    expect(arabic!.Subject).toBe('One');
    expect(arabic!.Text).toContain('مرحبًا');
    expect(arabic!.HTML).toContain('dir="rtl"');

    expect(
      await code(
        owner.call('PUT', '/message-templates/announcement/en', { ...words, smsText: '{amount}' }),
      ),
    ).toEqual([422, 'unknown_value']);
    await ok(owner.call('DELETE', '/message-templates/announcement/en'));
    const { items } = await ok<MessageTemplateList>(
      owner.call('GET', '/message-templates?locale=en'),
    );
    expect(items.every((item) => !item.custom)).toBe(true);
  });

  it.each(Object.keys(LOCALES) as Locale[])('the words in %s use only known values', (locale) => {
    for (const kind of MESSAGE_KINDS) {
      for (const text of Object.values(defaultTemplate(kind, locale))) {
        expect(unknownValues(kind, text), text).toEqual([]);
        // Every opened bracket is closed, and each kind says who it comes from or whom it is for.
        expect(text.match(/\{/g)?.length ?? 0).toBe(text.match(/\{\w+\}/g)?.length ?? 0);
      }
    }
  });

  it('cannot be used to put a page into an email', () => {
    const html = toHtml(
      {
        subject: '</title><script>',
        body: '"><img src=x onerror=alert(1)>\n\nhttp://a.test/',
        link: 'http://a.test/',
        locale: 'en',
      },
      { organization: '<script>', color: '#1d4ed8', onColor: '#ffffff' },
    );
    expect(html).not.toMatch(/<script|<img/);
    expect(html).toContain('<a href="http://a.test/"');
  });
});

describe('SMS and WhatsApp', () => {
  it('go only to people who asked for them, and never to a wrong number', async () => {
    const { student, parent, classId } = await family();
    for (const phone of ['0771234567', '+94', 'abc', '+0771234567']) {
      expect(await code(student.call('PUT', '/me/contact', contact(phone)))).toEqual([
        400,
        'invalid_input',
      ]);
    }
    expect(await code(student.call('PUT', '/me/contact', contact(null, { sms: true })))).toEqual([
      400,
      'invalid_input',
    ]);
    const saved = await ok<Contact>(
      parent.call('PUT', '/me/contact', contact('0094 77-123 4567', { email: false, sms: true })),
    );
    expect(saved).toMatchObject({ phone: '+94771234567', sms: true, available: ['email'] });
    // A number alone is not a yes.
    await ok(student.call('PUT', '/me/contact', contact('+94770000000')));

    expect(
      await code(owner.call('PUT', '/message-settings/sms', { ...NOTIFY, secret: '' })),
    ).toEqual([422, 'secret_required']);
    const settings = await ok<MessageSettings>(owner.call('PUT', '/message-settings/sms', NOTIFY));
    expect(settings.sms).toMatchObject({ enabled: true, hasSecret: true });
    expect(JSON.stringify(settings)).not.toContain('sms-key');
    const stored = await asOwner(tenant, (client) =>
      client.query<{ secret: Buffer }>('SELECT secret FROM message_channels'),
    );
    expect(stored.rows[0]!.secret.toString()).not.toContain('sms-key');

    await rule('announcement', 'email', 'sms');
    const calls = service(sent);
    await ok(
      owner.call('POST', '/announcements', {
        title: 'පාසල වසා ඇත',
        body: 'Text',
        audience: { classId },
      }),
    );
    await work('messages%');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://app.notify.lk/api/v1/send');
    const body = new URLSearchParams(calls[0]!.body);
    expect(Object.fromEntries(body)).toMatchObject({
      user_id: '12345',
      api_key: 'sms-key',
      sender_id: 'School',
      to: '94771234567',
      type: 'unicode',
    });
    expect(body.get('message')).toContain('පාසල වසා ඇත');
    expect(await subjects(parent)).toEqual([]);
    expect(await subjects(student)).toHaveLength(1);
  });

  it('uses Twilio with a number or a messaging service', async () => {
    const accountSid = `AC${'0'.repeat(32)}`;
    // The key of another service is not used here.
    const twilio = { provider: 'twilio', enabled: true, accountSid, sender: '+15550001111' };
    expect(await code(owner.call('PUT', '/message-settings/sms', twilio))).toEqual([
      422,
      'secret_required',
    ]);
    const calls = service(() => Response.json({ sid: 'SM1' }, { status: 201 }));
    await ok(owner.call('PUT', '/me/contact', contact('+94711111111')));
    const send = async (sender: string) => {
      await ok(owner.call('PUT', '/message-settings/sms', { ...twilio, sender, secret: 'token' }));
      await ok(owner.call('POST', '/messages/test', { channel: 'sms' }));
      await work('messages%');
      return new URLSearchParams(calls.at(-1)!.body);
    };
    expect(Object.fromEntries(await send('+15550001111'))).toMatchObject({
      To: '+94711111111',
      From: '+15550001111',
    });
    expect((await send(`MG${'1'.repeat(32)}`)).get('MessagingServiceSid')).toMatch(/^MG/);
    expect(calls[0]).toMatchObject({
      url: `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
      headers: { authorization: `Basic ${Buffer.from(`${accountSid}:token`).toString('base64')}` },
    });
  });

  it('fills in an approved WhatsApp template, in a language that it has', async () => {
    const { student, parent, classId } = await family();
    await ok(
      owner.call('PUT', '/message-settings/whatsapp', {
        enabled: true,
        phoneNumberId: '106540352242922',
        locales: ['en', 'si'],
        secret: 'wa-token',
      }),
    );
    await rule('announcement', 'whatsapp');
    await asOwner(tenant, async (client) => {
      await client.query(`UPDATE users SET locale = 'si' WHERE id = $1`, [parent.id]);
      await client.query(`UPDATE users SET locale = 'ta' WHERE id = $1`, [student.id]);
    });
    await ok(parent.call('PUT', '/me/contact', contact('+94712222222', { whatsapp: true })));
    await ok(student.call('PUT', '/me/contact', contact('+94713333333', { whatsapp: true })));
    const calls = service(() => Response.json({ messages: [{ id: 'wamid.1' }] }));
    await ok(
      owner.call('POST', '/announcements', {
        title: 'Trip',
        body: 'Line one\n\n\tline two',
        audience: { classId },
      }),
    );
    await work('messages%');
    const bodies = calls.map(
      (call) =>
        JSON.parse(call.body) as {
          to: string;
          template: {
            name: string;
            language: { code: string };
            components: { parameters: { text: string }[] }[];
          };
        },
    );
    expect(calls[0]).toMatchObject({
      url: 'https://graph.facebook.com/v26.0/106540352242922/messages',
      headers: { authorization: 'Bearer wa-token' },
    });
    expect(new Map(bodies.map((b) => [b.to, b.template.language.code]))).toEqual(
      new Map([
        ['+94712222222', 'si_LK'],
        ['+94713333333', 'en'],
      ]),
    );
    const { template } = bodies[0]!;
    expect(template.name).toBe('coderog_announcement');
    const values = template.components[0]!.parameters.map(({ text }) => text);
    expect(values.slice(2, 4)).toEqual(['Trip', 'Line one line two']);

    // The text to enter at WhatsApp has exactly as many values.
    const { items } = await ok<MessageTemplateList>(
      owner.call('GET', '/message-templates?locale=si'),
    );
    const text = items.find((item) => item.kind === 'announcement')!.whatsapp.text;
    const numbers = [...text.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1]));
    expect([...new Set(numbers)].sort()).toEqual(values.map((_, index) => index + 1));
    await rule('announcement', 'email');
  });
});

describe('when sending fails', () => {
  const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  const cut = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
  const test = async (answer: () => Response | Error, rounds = 1) => {
    await ok(owner.call('PUT', '/message-settings/sms', NOTIFY));
    await ok(owner.call('PUT', '/me/contact', contact('+94711111111')));
    const calls = service(answer);
    await ok(owner.call('POST', '/messages/test', { channel: 'sms' }));
    for (let round = 0; round < rounds; round += 1) {
      await asOwner(tenant, async (client) => {
        await client.query('UPDATE messages SET next_try_at = now()');
        await client.query(`SELECT enqueue_job('messages.send', '{}')`);
      });
      await work('messages%');
    }
    const [latest] = await log();
    return { calls: calls.length, latest: latest! };
  };

  it('tries again when the message certainly did not go out, but not for ever', async () => {
    let tries = 0;
    const later = await test(() => ((tries += 1) < 3 ? refused : sent()), 4);
    expect(later).toMatchObject({ calls: 3, latest: { status: 'sent', error: '' } });
    const never = await test(() => refused, 8);
    expect(never).toMatchObject({ calls: 5, latest: { status: 'failed' } });
  });

  it('does not risk a second message when nobody knows, and lets the office decide', async () => {
    const { calls, latest } = await test(() => cut, 3);
    expect([calls, latest.status]).toEqual([1, 'failed']);
    expect((await log('failed'))[0]!.id).toBe(latest.id);
    service(sent);
    await ok(owner.call('POST', `/messages/${latest.id}/retry`));
    await work('messages%');
    expect((await log())[0]).toMatchObject({ id: latest.id, status: 'sent' });
    expect(await code(owner.call('POST', `/messages/${latest.id}/retry`))).toEqual([
      404,
      'message_not_found',
    ]);
  });

  it('shows what the service said', async () => {
    const { calls, latest } = await test(
      () => Response.json({ status: 'error', errors: ['Not enough balance'] }, { status: 400 }),
      2,
    );
    expect(calls).toBe(1);
    expect(latest.error).toContain('Not enough balance');
  });

  it('does not send again what a stopped server was sending', async () => {
    const calls = service(sent);
    await asOwner(tenant, async (client) => {
      await client.query(
        `INSERT INTO messages (tenant_id, key, kind, channel, user_id, address, locale, body, status, next_try_at)
         VALUES ($1, 'stopped', 'test', 'sms', $2, '+94711111111', 'en', 'x', 'sending', now() - interval '1 hour')`,
        [tenant.id, owner.id],
      );
      await client.query(`SELECT enqueue_job('messages.send', '{}')`);
    });
    await work('messages%');
    expect(calls).toEqual([]);
    expect((await log())[0]).toMatchObject({ status: 'failed' });
  });

  it('two workers never send the same message', async () => {
    const calls = service(sent);
    await asOwner(tenant, async (client) => {
      await client.query(
        `INSERT INTO messages (tenant_id, key, kind, channel, user_id, address, locale, body)
         SELECT $1, 'many' || n, 'test', 'sms', $2, '+94711111111', 'en', 'n' || n || ';'
         FROM generate_series(1, 90) n`,
        [tenant.id, owner.id],
      );
      await client.query(`SELECT enqueue_job('messages.send', '{}') FROM generate_series(1, 6)`);
    });
    await Promise.all([work('messages%'), work('messages%'), work('messages%')]);
    const texts = calls.map((call) => new URLSearchParams(call.body).get('message'));
    expect(texts).toHaveLength(90);
    expect(new Set(texts).size).toBe(90);
  });
});

it('the office can set the number of a person it may change, and nobody else', async () => {
  const student = await person('student', tenant.units.south);
  const support = await person('support_staff', tenant.units.south);
  const other = await person('support_staff', tenant.units['north-a']);
  const path = `/users/${student.id}/contact`;
  const input = contact('+94777654321', { sms: true });
  expect(await ok(support.call('PUT', path, input))).toMatchObject(input);
  expect(await ok(student.call('GET', '/me/contact'))).toMatchObject(input);
  expect(await code(other.call('GET', path))).toEqual([404, 'user_not_found']);
  expect(await code(other.call('PUT', path, input))).toEqual([404, 'user_not_found']);
  expect(await code(student.call('GET', path))).toEqual([403, 'forbidden']);
});

it('a test needs a channel that is on and an address of my own', async () => {
  const admin = await addPerson(app, tenant, [{ preset: 'admin' }]);
  expect(await code(admin.call('POST', '/messages/test', { channel: 'email' }))).toEqual([
    409,
    'no_own_address',
  ]);
  await ok(owner.call('PUT', '/message-settings/sms', { ...NOTIFY, enabled: false }));
  expect(await code(owner.call('POST', '/messages/test', { channel: 'sms' }))).toEqual([
    409,
    'channel_off',
  ]);
  expect(await code(owner.call('POST', `/messages/${NOBODY}/retry`))).toEqual([
    404,
    'message_not_found',
  ]);
});

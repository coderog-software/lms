import { createHash } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  CardPage,
  CardState,
  FinanceOverview,
  Invoice,
  MyCourseList,
  PaymentDetail,
  PaymentList,
  StudentAccount,
} from '@coderog/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Billing } from '../src/modules/finance/index.js';
import { runAsTenant } from '../src/modules/tenancy/index.js';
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

let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Person;
let cell: string;
const MERCHANT = '1211149';
const SECRET = 'a-merchant-secret';
const APP_SECRET = 'an-app-secret';
const TOKEN = '59AFEE022CC69CA39D325E1B59130862';
const PAYER = {
  firstName: 'Test',
  lastName: 'Payer',
  email: 'payer@example.com',
  phone: '0000000000',
  address: 'Street 1',
  city: 'Town',
  country: 'Sri Lanka',
};
const md5 = (text: string) => createHash('md5').update(text).digest('hex').toUpperCase();

// --- An imitation of PayHere, with answers like those in its documentation ---------------------

interface Made {
  payment_id: number;
  order_id: string;
  currency: string;
  amount: number;
}
interface Request {
  path: string;
  authorization: string;
  body: Record<string, unknown>;
}
const payhere = {
  /** What the next charges and refunds meet. `lost`: done, but the answer never arrives. */
  mode: 'ok' as 'ok' | 'refused' | 'lost' | 'offline' | 'not_allowed' | 'broken',
  made: [] as Made[],
  refunds: [] as { payment_id: string; amount?: string }[],
  requests: [] as Request[],
  keys: 0,
  expired: false,
};
let numbers = 0;

function answer(path: string, authorization: string, body: Record<string, unknown>) {
  if (path === 'oauth/token') {
    const right = `Basic ${Buffer.from(`app-1:${APP_SECRET}`).toString('base64')}`;
    if (authorization !== right) return [401, { error: 'invalid_client' }];
    payhere.keys += 1;
    payhere.expired = false;
    return [200, { access_token: `key-${payhere.keys}`, token_type: 'bearer', expires_in: 599 }];
  }
  if (payhere.expired || authorization !== `Bearer key-${payhere.keys}`) {
    return [401, { error: 'invalid_token', error_description: 'Access token expired' }];
  }
  if (payhere.mode === 'not_allowed') {
    return [200, { status: -2, msg: 'Authentication error', data: null }];
  }
  if (payhere.mode === 'broken') return [502, {}];
  if (path.startsWith('payment/search')) {
    const id = new URL(path, 'http://x').searchParams.get('order_id');
    const data = payhere.made
      .filter((one) => one.order_id === id)
      .map((one) => ({ ...one, status: 'RECEIVED' }));
    return data.length > 0
      ? [200, { status: 1, msg: `Payments with order_id:${id}`, data }]
      : [200, { status: -1, msg: 'No payments found', data: null }];
  }
  if (path === 'payment/refund') {
    if (payhere.mode === 'refused') {
      return [200, { status: -1, msg: 'Error processing refund', data: null }];
    }
    payhere.refunds.push(body as unknown as (typeof payhere.refunds)[number]);
    return [200, { status: 1, msg: 'Successfully processed the refund', data: 560034010257 }];
  }
  const charge = body as unknown as Omit<Made, 'payment_id'>;
  const facts = {
    order_id: charge.order_id,
    currency: charge.currency,
    amount: charge.amount,
    payment_id: 320_025_000_000 + (numbers += 1),
  };
  if (payhere.mode === 'refused') {
    const data = { ...facts, status_code: -2, status_message: 'Insufficient funds' };
    return [200, { status: -1, msg: 'Payment failed', data }];
  }
  payhere.made.push(facts);
  const data = { ...facts, status_code: 2, status_message: 'Successfully completed' };
  return [200, { status: 1, msg: 'Automatic payment charged successfully', data }];
}

beforeEach(() => {
  Object.assign(payhere, { mode: 'ok', made: [], refunds: [], requests: [] });
  vi.stubGlobal('fetch', (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://sandbox.payhere.lk/merchant/v1/', '');
    if (payhere.mode === 'offline') {
      return Promise.reject(
        Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }),
      );
    }
    const text = typeof init.body === 'string' ? init.body : '{}';
    const body = JSON.parse(text) as Record<string, unknown>;
    const authorization = new Headers(init.headers).get('authorization') ?? '';
    payhere.requests.push({ path, authorization, body });
    const [status, json] = answer(path, authorization, body) as [number, object];
    if (payhere.mode === 'lost' && init.method === 'POST' && path.startsWith('payment/')) {
      return Promise.reject(new DOMException('Too late', 'TimeoutError'));
    }
    return Promise.resolve(new Response(JSON.stringify(json), { status }));
  });
});
afterEach(() => vi.unstubAllGlobals());

// --- The organization ---------------------------------------------------------------------------

const account = {
  enabled: true,
  sandbox: true,
  merchantId: MERCHANT,
  merchantSecret: SECRET,
  appId: 'app-1',
  appSecret: APP_SECRET,
};

beforeAll(async () => {
  tenant = await freshTenant();
  cell = await ownCell(tenant);
  app = await startApp({
    CELL_ID: cell,
    // Nothing listens there. The messages are only counted.
    SMTP_URL: 'smtp://127.0.0.1:9',
    MAIL_FROM: 'lms@example.com',
  });
  owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
  expect((await owner.call('PUT', '/finance/gateways/payhere', account)).statusCode).toBe(200);
  await setHour(12);
});
afterAll(() => app.close());

/** Moves the organization to a time zone where it is this hour now. */
async function setHour(hour: number): Promise<void> {
  let offset = hour - new Date().getUTCHours();
  if (offset > 12) offset -= 24;
  if (offset < -11) offset += 24;
  // These names count the other way round.
  const zone = offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
  await asOwner(tenant, (client) =>
    client.query('UPDATE tenant_settings SET time_zone = $1', [zone]),
  );
}

const inTenant = <T>(work: () => Promise<T>) =>
  runAsTenant(
    { ...tenant, name: tenant.slug, type: 'institute', status: 'active', cellId: cell, host: null },
    work,
  );
/** What the worker does every hour. */
async function hour(): Promise<void> {
  await sql(`INSERT INTO jobs (tenant_id, type, payload) VALUES ($1, 'finance.bill', '{}')`, [
    tenant.id,
  ]);
  await workNow(app, tenant, 'finance.%');
}
const sql = <T extends object>(text: string, values: unknown[] = []) =>
  asOwner(tenant, async (client) => (await client.query<T>(text, values)).rows);

/** A student in a course with a monthly fee. */
async function student(amount = 100_00, currency = 'USD'): Promise<Person> {
  const person = await addPerson(app, tenant, [{ preset: 'student', place: tenant.units.south }]);
  const [course] = await sql<{ id: string }>(
    `INSERT INTO courses (tenant_id, org_unit_id, title, status)
     VALUES ($1, $2, 'Mathematics', 'published') RETURNING id`,
    [tenant.id, tenant.units.south],
  );
  await sql('INSERT INTO enrollments (tenant_id, course_id, user_id) VALUES ($1, $2, $3)', [
    tenant.id,
    course!.id,
    person.id,
  ]);
  const made = await owner.call('POST', '/fees', {
    courseId: course!.id,
    name: 'Tuition',
    schedule: 'monthly',
    amount,
    currency,
    dueDays: 7,
    taxRate: 0,
    startsOn: '2020-01-01',
  });
  expect(made.statusCode).toBe(201);
  return person;
}

async function openPage(by: Person, studentId?: string): Promise<CardPage['fields'] & object> {
  const page = await by.call('POST', '/learning/cards', { studentId, payer: PAYER });
  expect(page.statusCode).toBe(201);
  return page.json<CardPage>().fields!;
}

/** The message about a card, as PayHere sends it. */
function cardMessage(orderId: string, changes: Record<string, string> = {}, host = tenant.host) {
  const status = changes.status_code ?? '2';
  const [amount, currency] = ['0.51', 'USD'];
  const form = {
    merchant_id: MERCHANT,
    order_id: orderId,
    payment_id: `3200${(numbers += 1)}`,
    payhere_amount: amount,
    payhere_currency: currency,
    status_code: status,
    md5sig: md5(MERCHANT + orderId + amount + currency + status + md5(SECRET)),
    customer_token: TOKEN,
    method: 'VISA',
    card_holder_name: 'A Name That Nobody Needs',
    card_no: '************4564',
    card_expiry: '1230',
    ...changes,
  };
  return app.inject({
    method: 'POST',
    url: '/api/v1/payments/notify/payhere/cards',
    headers: { host, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(form).toString(),
  });
}

async function saveCard(by: Person, studentId?: string, last4 = '4564'): Promise<string> {
  const { order_id: id } = await openPage(by, studentId);
  const sent = await cardMessage(id!, { card_no: `************${last4}` });
  expect(sent.statusCode).toBe(200);
  return id!;
}

const cardOf = async (person: Person, query = '') =>
  (await person.call('GET', `/learning/cards${query}`)).json<CardState>().card;
const invoicesOf = async (person: Person) =>
  (await person.call('GET', '/learning/invoices')).json<{ items: Invoice[] }>().items;
const paymentsOf = async (person: Person) =>
  (await owner.call('GET', `/payments?studentId=${person.id}&show=all`)).json<PaymentList>().items;
const detail = async (id: string) =>
  (await owner.call('GET', `/payments/${id}`)).json<PaymentDetail>();
const codeOf = (response: { statusCode: number; json: () => { code: string } }) =>
  [response.statusCode, response.json().code] as const;
const charges = () => payhere.requests.filter(({ path }) => path === 'payment/charge');
/** The next try may happen now. */
const tryAgainNow = (id: string) =>
  sql('UPDATE payment_cards SET next_try_at = now() WHERE id = $1', [id]);

describe('saving a card', () => {
  it('opens a signed page, and keeps only a sealed token and four digits', async () => {
    const person = await student();
    const fields = await openPage(person);
    expect(fields).toMatchObject({
      merchant_id: MERCHANT,
      currency: 'USD',
      notify_url: `http://${tenant.host}/api/v1/payments/notify/payhere/cards`,
      hash: md5(`${MERCHANT}${fields.order_id}0.51USD${md5(SECRET)}`),
    });
    expect(fields).not.toHaveProperty('amount');
    expect(await cardOf(person)).toMatchObject({ status: 'pending' });
    expect((await cardMessage(fields.order_id!)).statusCode).toBe(200);
    expect(await cardOf(person)).toEqual({
      id: fields.order_id,
      status: 'active',
      brand: 'VISA',
      last4: '4564',
      endedReason: null,
      nextTryAt: null,
    });
    const [row] = await sql<{ token: Buffer }>('SELECT * FROM payment_cards WHERE id = $1', [
      fields.order_id,
    ]);
    expect(row!.token.toString('latin1')).not.toContain(TOKEN);
    const stored = JSON.stringify({ ...row, token: '' });
    for (const text of ['A Name That', PAYER.email, '1230']) expect(stored).not.toContain(text);
    const logs = await sql<{ actor_id: string }>(
      `SELECT * FROM audit_logs WHERE action = 'card.added' AND target_id = $1`,
      [person.id],
    );
    expect(logs).toMatchObject([{ actor_id: person.id }]);
    expect(JSON.stringify(logs)).not.toContain(TOKEN);
  });

  it('refuses messages that are not genuine', async () => {
    const person = await student();
    const { order_id: id } = await openPage(person);
    const forgeries: Record<string, string>[] = [
      { md5sig: md5('guess') },
      { merchant_id: '1' },
      { customer_token: '' },
      { payhere_amount: '1.00' },
    ];
    for (const changes of forgeries) {
      expect(codeOf(await cardMessage(id!, changes))).toEqual([400, 'invalid_signature']);
    }
    expect(codeOf(await cardMessage('nothing'))).toEqual([404, 'card_not_found']);
    const other = await freshTenant();
    // That organization is in another cell, so it is not even served here.
    expect((await cardMessage(id!, {}, other.host)).statusCode).toBeGreaterThanOrEqual(400);
    expect(await cardOf(person)).toMatchObject({ status: 'pending' });
  });

  it('a refused card can still work, but a removed one stays removed', async () => {
    const person = await student();
    const { order_id: id } = await openPage(person);
    await cardMessage(id!, { status_code: '-2', customer_token: '' });
    expect(await cardOf(person)).toMatchObject({ status: 'ended', endedReason: 'declined' });
    await cardMessage(id!);
    expect(await cardOf(person)).toMatchObject({ status: 'active' });
    expect((await person.call('DELETE', `/learning/cards/${id}`)).statusCode).toBe(204);
    await cardMessage(id!);
    expect(await cardOf(person)).toMatchObject({ status: 'ended', endedReason: 'removed' });
    expect(await sql('SELECT token FROM payment_cards WHERE id = $1', [id])).toEqual([
      { token: null },
    ]);
  });

  it('a student has one card at most, also when two arrive at the same moment', async () => {
    const person = await student();
    const ids = [(await openPage(person)).order_id!, (await openPage(person)).order_id!];
    const answers = await Promise.all(ids.map((id) => cardMessage(id)));
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    const rows = await sql<{ status: string }>(
      'SELECT status FROM payment_cards WHERE student_id = $1 ORDER BY status',
      [person.id],
    );
    expect(rows).toEqual([{ status: 'active' }, { status: 'ended' }]);
  });

  it('belongs to the student and the guardians, and the office can stop it', async () => {
    const child = await student();
    const [parent, stranger, elsewhere, reader] = await Promise.all([
      addPerson(app, tenant, [{ preset: 'parent' }]),
      addPerson(app, tenant, [{ preset: 'parent' }]),
      addPerson(app, tenant, [{ preset: 'accountant', place: tenant.units.north }]),
      addPerson(app, tenant, [{ permissions: ['finance.read'], place: tenant.units.south }]),
    ]);
    await sql(
      'INSERT INTO guardianships (tenant_id, student_id, guardian_id) VALUES ($1, $2, $3)',
      [tenant.id, child.id, parent.id],
    );
    const id = await saveCard(parent, child.id);
    const query = `?studentId=${child.id}`;
    expect(await cardOf(child)).toMatchObject({ id });
    expect(await cardOf(parent, query)).toMatchObject({ id });
    expect((await stranger.call('GET', `/learning/cards${query}`)).statusCode).toBe(404);
    const start = { studentId: child.id, payer: PAYER };
    expect((await stranger.call('POST', '/learning/cards', start)).statusCode).toBe(404);
    expect((await stranger.call('DELETE', `/learning/cards/${id}`)).statusCode).toBe(404);
    // A parent alone is not a student with fees.
    expect((await parent.call('GET', '/learning/cards')).statusCode).toBe(404);
    const path = `/finance/students/${child.id}`;
    expect((await elsewhere.call('DELETE', `${path}/card`)).statusCode).toBe(404);
    expect((await reader.call('DELETE', `${path}/card`)).statusCode).toBe(403);
    expect((await reader.call('GET', path)).json<StudentAccount>().card).toMatchObject({ id });
    expect((await owner.call('DELETE', `${path}/card`)).statusCode).toBe(204);
    expect((await owner.call('GET', path)).json<StudentAccount>().card).toMatchObject({
      status: 'ended',
      endedReason: 'removed',
    });
  });
});

describe('charging', () => {
  it('pays a new monthly fee once, however often the work runs', async () => {
    // The cards of the tests above have something to pay too.
    await hour();
    payhere.requests = [];
    payhere.made = [];
    const person = await student(123_45);
    const id = await saveCard(person);
    await hour();
    await Promise.all([hour(), hour()]);
    expect(charges()).toHaveLength(1);
    const [invoice] = await invoicesOf(person);
    const [payment] = await paymentsOf(person);
    expect(charges()[0]).toMatchObject({
      authorization: `Bearer key-${payhere.keys}`,
      body: {
        type: 'PAYMENT',
        order_id: payment!.id,
        items: invoice!.number,
        currency: 'USD',
        amount: 123.45,
        customer_token: TOKEN,
        notify_url: `http://${tenant.host}/api/v1/payments/notify/payhere`,
      },
    });
    expect(invoice).toMatchObject({ state: 'paid', due: 0 });
    expect(await detail(payment!.id)).toMatchObject({
      status: 'succeeded',
      amount: 123_45,
      available: 0,
      gatewayRef: String(payhere.made[0]!.payment_id),
    });
    // The message about the same payment changes nothing.
    const form = {
      merchant_id: MERCHANT,
      order_id: payment!.id,
      payment_id: String(payhere.made[0]!.payment_id),
      payhere_amount: '123.45',
      payhere_currency: 'USD',
      status_code: '2',
      md5sig: md5(`${MERCHANT}${payment!.id}123.45USD2${md5(SECRET)}`),
    };
    const sent = await app.inject({
      method: 'POST',
      url: '/api/v1/payments/notify/payhere',
      headers: { host: tenant.host, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams(form).toString(),
    });
    expect(sent.statusCode).toBe(200);
    expect(await paymentsOf(person)).toHaveLength(1);
    expect(await cardOf(person)).toMatchObject({ id, status: 'active', nextTryAt: null });
  });

  it('keeps the lessons open while a working card is about to pay', async () => {
    const [person, before, byHand] = await Promise.all([student(), student(), student()]);
    const ids = [person, before, byHand].map((one) => one.id);
    await sql(
      `UPDATE fees SET lesson_lock = 'unpaid' WHERE course_id IN
         (SELECT course_id FROM enrollments WHERE user_id = ANY($1))`,
      [ids],
    );
    const isClosed = async (one: Person) =>
      (await one.call('GET', '/learning/courses')).json<MyCourseList>().items[0]!.locked;
    const id = await saveCard(person);
    await setHour(3);
    await hour();
    // The card of this student came after the invoice, which is therefore paid by hand.
    await saveCard(before);
    expect(await invoicesOf(person)).toMatchObject([{ state: 'open' }]);
    expect(await Promise.all([person, before, byHand].map(isClosed))).toEqual([false, true, true]);

    // The last day to pay counts for everyone.
    const due = (days: number) =>
      sql('UPDATE invoices SET due_on = current_date + $2::int WHERE student_id = $1', [
        person.id,
        days,
      ]);
    await due(-3);
    expect(await isClosed(person)).toBe(true);
    await due(7);
    expect(await isClosed(person)).toBe(false);

    await setHour(12);
    payhere.mode = 'refused';
    await hour();
    expect(await isClosed(person)).toBe(true);
    payhere.mode = 'ok';
    await tryAgainNow(id);
    await hour();
    expect(await invoicesOf(person)).toMatchObject([{ state: 'paid' }]);
    expect(await isClosed(person)).toBe(false);
  });

  it('takes monthly fees only, and none from before the card', async () => {
    const person = await student();
    await inTenant(() => app.get(Billing).run());
    await saveCard(person);
    const books = await owner.call('POST', '/invoices', {
      studentId: person.id,
      currency: 'USD',
      dueOn: '2030-01-01',
      lines: [{ text: 'Books', quantity: 1, unitAmount: 50_00 }],
    });
    expect(books.statusCode).toBe(201);
    await hour();
    expect(charges()).toHaveLength(0);
    // The next month.
    await sql(`UPDATE invoices SET period = '2020-01' WHERE student_id = $1 AND period <> ''`, [
      person.id,
    ]);
    await hour();
    expect(charges()).toHaveLength(1);
    expect((await invoicesOf(person)).map(({ state }) => state)).toEqual(['paid', 'open', 'open']);
  });

  it('a new card goes on where the last one stopped', async () => {
    const person = await student();
    await saveCard(person);
    await inTenant(() => app.get(Billing).run());
    await saveCard(person, undefined, '1111');
    await hour();
    expect(charges()).toHaveLength(1);
    expect(await cardOf(person)).toMatchObject({ last4: '1111' });
  });

  it('waits for the morning', async () => {
    const person = await student();
    await saveCard(person);
    await setHour(3);
    try {
      await hour();
      expect(charges()).toHaveLength(0);
    } finally {
      await setHour(12);
    }
    await hour();
    expect(charges()).toHaveLength(1);
  });

  it('leaves out what someone is already paying', async () => {
    const [slip, page] = [await student(), await student()];
    await owner.call('PUT', '/finance/settings', {
      invoicePrefix: '',
      invoiceDetails: '',
      bankDetails: 'Account 123',
      taxName: '',
      taxRate: 0,
    });
    for (const person of [slip, page]) await saveCard(person);
    await inTenant(() => app.get(Billing).run());
    const [first] = await invoicesOf(slip);
    const [second] = await invoicesOf(page);
    const sent = await slip.call('POST', '/learning/payments/slips', {
      invoiceIds: [first!.id],
      amount: 100_00,
      paidOn: new Date().toISOString().slice(0, 10),
    });
    const opened = await page.call('POST', '/learning/payments/checkout', {
      invoiceIds: [second!.id],
      payer: PAYER,
    });
    expect([sent.statusCode, opened.statusCode]).toEqual([201, 201]);
    await hour();
    expect(charges()).toHaveLength(0);
    // The page was left without paying.
    await sql(`UPDATE payments SET created_at = now() - interval '2 hours' WHERE student_id = $1`, [
      page.id,
    ]);
    await hour();
    expect(charges()).toHaveLength(1);
  });

  it('tries a refused card three times, tells the family each time, and then stops', async () => {
    const person = await student();
    await sql(`UPDATE users SET email = $2 WHERE id = $1`, [person.id, `${person.id}@example.com`]);
    const id = await saveCard(person);
    payhere.mode = 'refused';
    await hour();
    await hour();
    expect(charges()).toHaveLength(1);
    const waiting = await cardOf(person);
    expect(waiting).toMatchObject({ status: 'active' });
    expect(new Date(waiting!.nextTryAt!).getTime()).toBeGreaterThan(Date.now() + 86_400_000);
    await tryAgainNow(id);
    await hour();
    expect(await cardOf(person)).toMatchObject({ status: 'active' });
    await tryAgainNow(id);
    await hour();
    await hour();
    expect(charges()).toHaveLength(3);
    expect(await cardOf(person)).toMatchObject({ status: 'ended', endedReason: 'failed' });
    expect(await invoicesOf(person)).toMatchObject([{ state: 'open', due: 100_00 }]);
    const [last] = await paymentsOf(person);
    expect(await detail(last!.id)).toMatchObject({ status: 'failed', note: 'Insufficient funds' });
    await workNow(app, tenant, 'messages.prepare');
    const told = await sql<{ body: string }>(
      `SELECT body FROM messages WHERE user_id = $1 AND kind = 'card_failed'`,
      [person.id],
    );
    expect(told).toHaveLength(3);
    expect(told[0]!.body).toContain('4564');
  });

  it('a payment after a refusal starts the count again', async () => {
    const person = await student();
    const id = await saveCard(person);
    payhere.mode = 'refused';
    await hour();
    payhere.mode = 'ok';
    await tryAgainNow(id);
    await hour();
    expect(await invoicesOf(person)).toMatchObject([{ state: 'paid' }]);
    expect(
      await sql('SELECT failures, next_try_at FROM payment_cards WHERE id = $1', [id]),
    ).toEqual([{ failures: 0, next_try_at: null }]);
  });

  it('never charges again while an answer is missing, and finds out what happened', async () => {
    const person = await student();
    await saveCard(person);
    payhere.mode = 'lost';
    await hour();
    await hour();
    expect(charges()).toHaveLength(1);
    expect(await paymentsOf(person)).toMatchObject([{ status: 'pending' }]);
    const [invoice] = await invoicesOf(person);
    expect(invoice).toMatchObject({ state: 'open' });
    // Nor can the family pay the same twice, or a new card do it.
    const page = await person.call('POST', '/learning/payments/checkout', {
      invoiceIds: [invoice!.id],
      payer: PAYER,
    });
    expect(codeOf(page)).toEqual([409, 'charge_running']);
    payhere.mode = 'ok';
    await saveCard(person, undefined, '2222');
    await hour();
    expect(charges()).toHaveLength(1);
    await sql(
      `UPDATE payments SET created_at = now() - interval '11 minutes' WHERE student_id = $1`,
      [person.id],
    );
    await hour();
    expect(charges()).toHaveLength(1);
    expect(await invoicesOf(person)).toMatchObject([{ state: 'paid' }]);
    expect(await paymentsOf(person)).toMatchObject([{ status: 'succeeded' }]);
  });

  it('charges again only when the service is sure that nothing was made', async () => {
    const person = await student();
    const id = await saveCard(person);
    payhere.mode = 'broken';
    await hour();
    expect(charges()).toHaveLength(1);
    const age = (time: string) =>
      sql(`UPDATE payments SET created_at = now() - $2::interval WHERE student_id = $1`, [
        person.id,
        time,
      ]);
    // It cannot say, so nothing changes.
    await age('5 hours');
    await hour();
    expect(await paymentsOf(person)).toMatchObject([{ status: 'pending' }]);
    // It knows nothing, but the charge could still be on its way.
    payhere.mode = 'ok';
    await age('20 minutes');
    await hour();
    expect(await paymentsOf(person)).toMatchObject([{ status: 'pending' }]);
    await age('2 hours');
    await hour();
    expect(await paymentsOf(person)).toMatchObject([{ status: 'failed' }]);
    expect(charges()).toHaveLength(1);
    await tryAgainNow(id);
    await hour();
    expect(charges()).toHaveLength(2);
    expect(await invoicesOf(person)).toMatchObject([{ state: 'paid' }]);
  });

  it('does not blame the card when our own account is refused, and tells the office', async () => {
    const person = await student();
    const id = await saveCard(person);
    const problem = async () =>
      (await owner.call('GET', '/finance/overview')).json<FinanceOverview>().gatewayProblem;
    for (const mode of ['not_allowed', 'offline'] as const) {
      payhere.mode = mode;
      await tryAgainNow(id);
      await hour();
      expect(await sql('SELECT failures, status FROM payment_cards WHERE id = $1', [id])).toEqual([
        { failures: 0, status: 'active' },
      ]);
      expect(await problem()).toBe(true);
    }
    payhere.mode = 'ok';
    await tryAgainNow(id);
    await hour();
    expect(await problem()).toBe(false);
    expect(await invoicesOf(person)).toMatchObject([{ state: 'paid' }]);
  });

  it('gets a new access key when the old one has expired', async () => {
    const person = await student();
    await saveCard(person);
    // Makes sure that a key is in memory.
    await owner.call('POST', '/finance/gateways/payhere/check');
    const before = payhere.keys;
    payhere.expired = true;
    await hour();
    expect(payhere.keys).toBe(before + 1);
    expect(payhere.made).toHaveLength(1);
  });

  it('stops when the person who agreed is no longer a guardian', async () => {
    const child = await student();
    const parent = await addPerson(app, tenant, [{ preset: 'parent' }]);
    await sql(
      'INSERT INTO guardianships (tenant_id, student_id, guardian_id) VALUES ($1, $2, $3)',
      [tenant.id, child.id, parent.id],
    );
    await saveCard(parent, child.id);
    await sql('DELETE FROM guardianships WHERE guardian_id = $1', [parent.id]);
    await hour();
    expect(charges()).toHaveLength(0);
    expect(await cardOf(child)).toMatchObject({ status: 'ended', endedReason: 'not_related' });
  });

  it('a card belongs to the account where it was saved', async () => {
    const person = await student();
    await saveCard(person);
    await owner.call('PUT', '/finance/gateways/payhere', { ...account, enabled: false });
    await hour();
    expect(charges()).toHaveLength(0);
    expect(await cardOf(person)).toMatchObject({ status: 'active' });
    await owner.call('PUT', '/finance/gateways/payhere', { ...account, merchantId: '99' });
    await hour();
    await owner.call('PUT', '/finance/gateways/payhere', account);
    expect(charges()).toHaveLength(0);
    expect(await cardOf(person)).toMatchObject({ status: 'ended', endedReason: 'account_changed' });
  });
});

describe('the API key', () => {
  it('is optional, checked on request and never shown', async () => {
    const put = (changes: object) =>
      owner.call('PUT', '/finance/gateways/payhere', { ...account, ...changes });
    const person = await student();
    const off = await put({ appId: '' });
    expect(off.json()).toMatchObject({ appId: '', hasAppSecret: false });
    expect((await person.call('GET', '/learning/cards')).json()).toEqual({
      service: null,
      card: null,
    });
    const start = await person.call('POST', '/learning/cards', { payer: PAYER });
    expect(codeOf(start)).toEqual([409, 'saved_cards_off']);
    expect(codeOf(await owner.call('POST', '/finance/gateways/payhere/check'))).toEqual([
      422,
      'app_secret_required',
    ]);
    expect(codeOf(await put({ appSecret: undefined }))).toEqual([422, 'app_secret_required']);
    const check = async () =>
      (await owner.call('POST', '/finance/gateways/payhere/check')).json<{ problem: string }>();
    await put({ appSecret: 'wrong' });
    expect((await check()).problem).toContain('App ID');
    const saved = await put({});
    expect(saved.json()).toMatchObject({ appId: 'app-1', hasAppSecret: true, problem: '' });
    // Someone who already takes payments adds the key without the merchant secret.
    await put({ appId: '' });
    const added = await put({ merchantSecret: undefined });
    expect(added.statusCode).toBe(200);
    expect(added.json()).toMatchObject({ hasSecret: true, hasAppSecret: true });
    expect(saved.body).not.toContain(APP_SECRET);
    expect(await check()).toEqual({ problem: '' });
    const accountant = await addPerson(app, tenant, [
      { preset: 'accountant', place: tenant.units.north },
    ]);
    const refused = await accountant.call('POST', '/finance/gateways/payhere/check');
    expect(refused.statusCode).toBe(403);
  });
});

describe('refunds through PayHere', () => {
  async function paid(): Promise<{ person: Person; id: string }> {
    const person = await student();
    await saveCard(person);
    await hour();
    const [payment] = await paymentsOf(person);
    expect(payment).toMatchObject({ status: 'succeeded' });
    return { person, id: payment!.id };
  }
  const refund = (id: string, amount = 100_00, changes: object = {}) =>
    owner.call('POST', `/payments/${id}/refunds`, {
      amount,
      reason: 'The class was cancelled',
      owesAgain: false,
      online: true,
      ...changes,
    });
  /** An answer cannot come any more. */
  const later = (id: string) =>
    sql(
      `UPDATE gateway_refunds SET created_at = now() - interval '3 minutes' WHERE payment_id = $1`,
      [id],
    );

  it('pays everything or a part back, and writes it down', async () => {
    const all = await paid();
    expect(await detail(all.id)).toMatchObject({ refundService: 'PayHere', openRefund: null });
    const answer = await refund(all.id);
    expect(answer.statusCode).toBe(201);
    expect(answer.json()).toMatchObject({
      refunded: 100_00,
      refundService: null,
      refunds: [{ kind: 'refund', amount: 100_00 }],
    });
    const part = await paid();
    expect((await refund(part.id, 25_50, { owesAgain: true })).json()).toMatchObject({
      refunded: 25_50,
      refundService: 'PayHere',
    });
    expect(payhere.refunds).toEqual([
      { payment_id: expect.any(String) as string, description: 'The class was cancelled' },
      {
        payment_id: expect.any(String) as string,
        description: 'The class was cancelled',
        amount: '25.50',
      },
    ]);
    expect(await invoicesOf(part.person)).toMatchObject([{ state: 'open', due: 25_50 }]);
    // What the student owes again is an old invoice for the card: it takes it back the next time.
    expect(await invoicesOf(all.person)).toMatchObject([{ state: 'paid' }]);
  });

  it('writes nothing down when it is refused', async () => {
    const { id } = await paid();
    for (const mode of ['refused', 'not_allowed', 'offline'] as const) {
      payhere.mode = mode;
      expect(codeOf(await refund(id))).toEqual([409, 'refund_refused']);
      expect(await detail(id)).toMatchObject({ refunded: 0, refunds: [], openRefund: null });
    }
    payhere.mode = 'ok';
    expect((await refund(id)).statusCode).toBe(201);
  });

  it('asks a person when the answer was lost, and never pays back twice', async () => {
    const decide = (id: string, paidBack: boolean) =>
      owner.call('POST', `/payments/${id}/refund-decision`, { paidBack });
    for (const paidBack of [true, false]) {
      const { id } = await paid();
      payhere.mode = 'lost';
      const answer = await refund(id);
      expect(answer.json()).toMatchObject({ refunded: 0, openRefund: { amount: 100_00 } });
      payhere.mode = 'ok';
      expect(codeOf(await refund(id))).toEqual([409, 'refund_open']);
      expect(codeOf(await refund(id, 100_00, { online: false }))).toEqual([409, 'refund_open']);
      expect(codeOf(await decide(id, paidBack))).toEqual([409, 'refund_running']);
      await later(id);
      expect((await decide(id, paidBack)).json()).toMatchObject({
        refunded: paidBack ? 100_00 : 0,
        openRefund: null,
      });
      expect(codeOf(await decide(id, paidBack))).toEqual([409, 'no_open_refund']);
    }
  });

  it('pays back once when two people press the button together', async () => {
    const { id } = await paid();
    const answers = await Promise.all([refund(id), refund(id), refund(id)]);
    // The others find it open, or already done and nothing left.
    expect(answers.filter(({ statusCode }) => statusCode === 201)).toHaveLength(1);
    expect(payhere.refunds).toHaveLength(1);
    expect(await detail(id)).toMatchObject({ refunded: 100_00 });
  });

  it('is only for online payments, and for people who may do it', async () => {
    const { person, id } = await paid();
    const [reader, elsewhere] = await Promise.all([
      addPerson(app, tenant, [{ permissions: ['finance.read'], place: tenant.units.south }]),
      addPerson(app, tenant, [{ preset: 'accountant', place: tenant.units.north }]),
    ]);
    const body = { amount: 1, reason: 'x', owesAgain: false, online: true };
    for (const [by, status] of [
      [person, 403],
      [reader, 403],
      [elsewhere, 404],
    ] as const) {
      const decision = { paidBack: true };
      expect((await by.call('POST', `/payments/${id}/refunds`, body)).statusCode).toBe(status);
      const decided = await by.call('POST', `/payments/${id}/refund-decision`, decision);
      expect(decided.statusCode).toBe(status);
    }
    expect((await person.call('GET', `/learning/payments/${id}`)).json()).toMatchObject({
      refundService: null,
      openRefund: null,
    });
    const books = await owner.call('POST', '/invoices', {
      studentId: person.id,
      currency: 'USD',
      dueOn: '2030-01-01',
      lines: [{ text: 'Books', quantity: 1, unitAmount: 100_00 }],
    });
    const cash = await owner.call('POST', '/payments', {
      invoiceIds: [books.json<Invoice>().id],
      amount: 100_00,
      method: 'cash',
      paidOn: '2026-01-01',
    });
    expect(codeOf(await refund(cash.json<PaymentDetail>().id))).toEqual([409, 'refund_by_hand']);
    expect(payhere.refunds).toHaveLength(0);
  });
});

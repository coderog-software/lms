import { createHash } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  Checkout,
  Fee,
  Invoice,
  InvoiceDetail,
  LearnCourse,
  MyCourseList,
  NewFee,
  PaymentDetail,
  StudentAccount,
} from '@coderog/contracts';
import { fromDecimal, share, toDecimal } from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Billing } from '../src/modules/finance/index.js';
import { runAsTenant } from '../src/modules/tenancy/index.js';
import { addDays, dayIn } from '../src/dates.js';
import { payhere } from '../src/modules/finance/gateways/index.js';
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
const today = dayIn('UTC');
const SECRET = 'MzE0-a-test-secret';
const MERCHANT = '1211149';
const PAYER = {
  firstName: 'Test',
  lastName: 'Payer',
  email: 'payer@example.com',
  phone: '0000000000',
  address: 'Street 1',
  city: 'Town',
  country: 'Sri Lanka',
};

beforeAll(async () => {
  app = await startApp();
  tenant = await freshTenant();
  owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
  await owner.call('PUT', '/finance/settings', {
    invoicePrefix: 'T-',
    invoiceDetails: 'Street 1',
    bankDetails: 'Account 123',
    taxName: 'VAT',
    taxRate: 1800,
  });
  const saved = await owner.call('PUT', '/finance/gateways/payhere', {
    enabled: true,
    sandbox: true,
    merchantId: MERCHANT,
    merchantSecret: SECRET,
  });
  expect(saved.statusCode).toBe(200);
});
afterAll(() => app.close());

const bill = (of = tenant, userIds?: string[]) =>
  runAsTenant(
    { ...of, name: of.slug, type: 'institute', status: 'active', cellId: 'main', host: null },
    () => app.get(Billing).run(userIds),
  );

const student = (place: string | null = tenant.units.south) =>
  addPerson(app, tenant, [{ preset: 'student', place }]);

async function course(
  students: Person[] = [],
  { place = tenant.units.south, status = 'published' } = {},
): Promise<string> {
  return asOwner(tenant, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO courses (tenant_id, org_unit_id, title, status, listed, self_enroll)
       VALUES ($1, $2, 'Mathematics', $3, true, true) RETURNING id`,
      [tenant.id, place, status],
    );
    const id = rows[0]!.id;
    for (const person of students) {
      await client.query(
        'INSERT INTO enrollments (tenant_id, course_id, user_id) VALUES ($1, $2, $3)',
        [tenant.id, id, person.id],
      );
    }
    return id;
  });
}

async function fee(courseId: string, fields: Partial<NewFee> = {}): Promise<Fee> {
  const response = await owner.call('POST', '/fees', {
    courseId,
    name: 'Tuition',
    schedule: 'once',
    amount: 100_00,
    currency: 'USD',
    dueDays: 7,
    taxRate: 0,
    startsOn: today,
    ...fields,
  });
  expect(response.json()).toMatchObject({ name: 'Tuition' });
  return response.json<Fee>();
}

async function invoice(
  person: Person,
  amount = 100_00,
  fields: Record<string, unknown> = {},
): Promise<InvoiceDetail> {
  const response = await owner.call('POST', '/invoices', {
    studentId: person.id,
    currency: 'USD',
    dueOn: addDays(today, 7),
    lines: [{ text: 'Books', quantity: 1, unitAmount: amount }],
    ...fields,
  });
  expect(response.statusCode).toBe(201);
  return response.json<InvoiceDetail>();
}

const invoicesOf = async (person: Person) =>
  (await person.call('GET', '/learning/invoices')).json<{ items: Invoice[] }>().items;
const reread = async (id: string) =>
  (await owner.call('GET', `/invoices/${id}`)).json<InvoiceDetail>();
const payment = async (id: string) =>
  (await owner.call('GET', `/payments/${id}`)).json<PaymentDetail>();
const pay = (invoiceIds: string[], amount: number, by = owner) =>
  by.call('POST', '/payments', { invoiceIds, amount, method: 'cash', paidOn: today });
const codeOf = (response: { statusCode: number; json: () => { code: string } }) =>
  [response.statusCode, response.json().code] as const;

/** Every sum in the database must follow from the single records. */
async function reconcile(): Promise<void> {
  const wrong = await asOwner(tenant, async (client) => {
    const { rows } = await client.query<{ what: string; id: string | null }>(`
      SELECT 'invoice' AS what, i.id FROM invoices i
      WHERE i.paid <> (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a WHERE a.invoice_id = i.id)
         OR i.total <> i.subtotal - i.discount + i.tax OR i.paid + i.credited > i.total
         OR i.subtotal <> (SELECT sum(l.quantity * l.unit_amount) FROM invoice_lines l WHERE l.invoice_id = i.id)
      UNION ALL
      SELECT 'payment', p.id FROM payments p
      WHERE p.allocated <> (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a WHERE a.payment_id = p.id)
         OR p.refunded <> (SELECT coalesce(sum(r.amount), 0) FROM refunds r WHERE r.payment_id = p.id)
         OR p.allocated + p.refunded > p.amount
      UNION ALL
      SELECT 'other student', p.id FROM payment_allocations a
        JOIN payments p ON p.id = a.payment_id JOIN invoices i ON i.id = a.invoice_id
      WHERE i.student_id <> p.student_id OR i.currency <> p.currency
      UNION ALL
      SELECT 'gap in invoice numbers', NULL::uuid FROM invoices HAVING count(*) <> max(number)
      UNION ALL
      SELECT 'gap in receipts', NULL::uuid FROM payments HAVING count(number) <> coalesce(max(number), 0)`);
    return rows;
  });
  expect(wrong).toEqual([]);
}

describe('amounts', () => {
  it('turns whole units into decimals and back in every kind of currency', () => {
    for (const [amount, currency, text] of [
      [125050, 'LKR', '1250.50'],
      [5, 'USD', '0.05'],
      [500, 'JPY', '500'],
      [1250, 'KWD', '1.250'],
    ] as const) {
      expect(toDecimal(amount, currency)).toBe(text);
      expect(fromDecimal(text, currency)).toBe(amount);
    }
    for (const bad of ['', '-1', '1,50', '1.005', '1e3', ' ', '.5', '1234567890123']) {
      expect(fromDecimal(bad, 'USD')).toBeNull();
    }
  });

  it('rounds a part to the nearest unit without fractions of numbers', () => {
    expect(share(101, 5000)).toBe(51);
    expect(share(100_000_000_000, 10_000)).toBe(100_000_000_000);
    expect(share(1005, 1800)).toBe(181);
  });
});

describe('billing', () => {
  it('makes one invoice for each student, however often and at once it runs', async () => {
    const people = await Promise.all([student(), student(), student()]);
    await fee(await course(people), { taxRate: 1800, amount: 1005 });
    await Promise.all([bill(), bill(), bill(), bill()]);
    for (const person of people) {
      const found = await invoicesOf(person);
      expect(found).toMatchObject([
        { total: 1186, due: 1186, state: 'open', overdue: false, dueOn: addDays(today, 7) },
      ]);
      expect(found[0]!.number).toMatch(/^T-\d{5}$/);
      expect(found[0]!.title).toContain('Tuition · Mathematics');
    }
    await reconcile();
  });

  it('bills a monthly fee once a month, between its first and last month', async () => {
    const person = await student();
    const id = await course([person]);
    const month = `${today.slice(0, 7)}-01`;
    const lastMonth = `${addDays(month, -1).slice(0, 7)}-01`;
    await fee(id, { schedule: 'monthly', startsOn: lastMonth });
    await fee(id, { schedule: 'monthly', startsOn: addDays(month, 40) });
    await fee(id, { schedule: 'monthly', startsOn: lastMonth, endsOn: lastMonth });
    await bill();
    await bill();
    expect(await invoicesOf(person)).toHaveLength(1);
    // A month later the same fee is due again.
    await asOwner(tenant, (client) =>
      client.query(`UPDATE invoices SET period = '2020-01' WHERE student_id = $1`, [person.id]),
    );
    await bill();
    expect(await invoicesOf(person)).toHaveLength(2);
  });

  it('skips drafts, people who left, other classes and stopped fees', async () => {
    const [inClass, outside, left] = await Promise.all([student(), student(), student()]);
    await fee(await course([outside], { status: 'draft' }));
    const id = await course([inClass, outside, left]);
    const classId = await asOwner(tenant, async (client) => {
      await client.query(`UPDATE enrollments SET status = 'removed' WHERE user_id = $1`, [left.id]);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO classes (tenant_id, course_id, org_unit_id, name, time_zone, starts_on)
         VALUES ($1, $2, $3, 'Group', 'UTC', current_date) RETURNING id`,
        [tenant.id, id, tenant.units.south],
      );
      for (const person of [inClass, left]) {
        await client.query(
          `INSERT INTO class_students (tenant_id, class_id, course_id, user_id) VALUES ($1, $2, $3, $4)`,
          [tenant.id, rows[0]!.id, id, person.id],
        );
      }
      return rows[0]!.id;
    });
    await fee(id, { classId });
    const stopped = await fee(id);
    await owner.call('PATCH', `/fees/${stopped.id}`, { active: false });
    await bill();
    expect(await invoicesOf(inClass)).toHaveLength(1);
    expect(await invoicesOf(outside)).toEqual([]);
    expect(await invoicesOf(left)).toEqual([]);
  });

  it('a new amount counts for new invoices only', async () => {
    const [first, second] = await Promise.all([student(), student()]);
    const id = await course([first]);
    const { id: feeId } = await fee(id);
    await bill();
    await owner.call('PATCH', `/fees/${feeId}`, { amount: 250_00 });
    await owner.call('POST', `/courses/${id}/students`, { userIds: [second.id] });
    await bill();
    expect((await invoicesOf(first)).map(({ total }) => total)).toEqual([100_00]);
    expect((await invoicesOf(second)).map(({ total }) => total)).toEqual([250_00]);
  });

  it('takes a scholarship off, and a full one leaves nothing to pay', async () => {
    const [half, full, ended] = await Promise.all([student(), student(), student()]);
    const id = await course([half, full, ended]);
    for (const [person, percent, endsOn] of [
      [half, 5000, null],
      [full, 10_000, null],
      [ended, 5000, addDays(today, -1)],
    ] as const) {
      const given = await owner.call('PUT', `/finance/students/${person.id}/scholarship`, {
        percent,
        endsOn,
      });
      expect(given.statusCode).toBe(204);
    }
    await fee(id, { taxRate: 1000 });
    await bill();
    expect(await invoicesOf(half)).toMatchObject([{ total: 55_00, state: 'open' }]);
    expect(await invoicesOf(full)).toMatchObject([{ total: 0, state: 'paid' }]);
    expect(await invoicesOf(ended)).toMatchObject([{ total: 110_00 }]);
  });

  it('the worker bills an organization again every hour', async () => {
    const other = await freshTenant();
    const queue = () =>
      asOwner(tenant, async (client) => {
        await client.query(`SELECT queue_due_billing('main')`);
        const { rows } = await client.query<{ total: number }>(
          `SELECT count(*)::int AS total FROM jobs WHERE tenant_id = $1 AND type = 'finance.bill'`,
          [other.id],
        );
        return rows[0]!.total;
      });
    const due = (at: string) =>
      asOwner(tenant, (client) =>
        client.query(`UPDATE tenants SET next_billing_at = ${at} WHERE id = $1`, [other.id]),
      );
    expect(await queue()).toBe(0);
    await due(`now() + interval '1 minute'`);
    expect(await queue()).toBe(0);
    await due(`now() - interval '1 minute'`);
    expect(await queue()).toBe(1);
    expect(await queue()).toBe(1);
  });
});

describe('invoices', () => {
  it('adds lines and tax, and can be credited and cancelled', async () => {
    const person = await student();
    const made = await invoice(person, 0, {
      taxRate: 1800,
      lines: [
        { text: 'Registration', quantity: 1, unitAmount: 10_01 },
        { text: 'Books', quantity: 3, unitAmount: 5_00 },
      ],
    });
    expect(made).toMatchObject({
      subtotal: 25_01,
      tax: 4_50,
      total: 29_51,
      taxName: 'VAT',
      details: 'Street 1',
    });
    const credit = (amount: number) =>
      owner.call('POST', `/invoices/${made.id}/credit`, { amount, reason: 'A gift' });
    expect(codeOf(await credit(29_52))).toEqual([422, 'amount_too_high']);
    expect((await credit(9_51)).json()).toMatchObject({ due: 20_00, credited: 9_51 });
    expect((await credit(20_00)).json()).toMatchObject({ due: 0, state: 'paid' });
    expect(codeOf(await credit(1))).toEqual([409, 'invoice_not_open']);

    const other = await invoice(person);
    const cancel = () => owner.call('POST', `/invoices/${other.id}/void`, { reason: 'A mistake' });
    expect((await cancel()).json()).toMatchObject({ state: 'void', due: 0 });
    expect(codeOf(await cancel())).toEqual([409, 'invoice_not_open']);
    expect(codeOf(await pay([other.id], 1))).toEqual([409, 'invoice_not_open']);
    await reconcile();
  });

  it('refuses invoices without an amount or with a day in the past', async () => {
    const person = await student();
    const base = { studentId: person.id, currency: 'USD', dueOn: today };
    const make = (fields: object) => owner.call('POST', '/invoices', { ...base, ...fields });
    const lines = (unitAmount: number, quantity = 1) => [{ text: 'A', quantity, unitAmount }];
    expect(codeOf(await make({ lines: lines(0) }))).toEqual([422, 'amount_required']);
    expect(codeOf(await make({ lines: lines(100_000_000_000, 2) }))).toEqual([
      422,
      'amount_too_high',
    ]);
    expect(codeOf(await make({ lines: lines(1), dueOn: '2020-01-01' }))).toEqual([
      422,
      'date_in_past',
    ]);
    expect((await make({ lines: lines(1.5) })).statusCode).toBe(400);
    expect((await make({ lines: lines(-1) })).statusCode).toBe(400);
  });

  it('finds invoices by name, number and state', async () => {
    const person = await student();
    const made = await invoice(person);
    const old = await invoice(person);
    await asOwner(tenant, (client) =>
      client.query('UPDATE invoices SET due_on = $2 WHERE id = $1', [old.id, addDays(today, -1)]),
    );
    const find = async (query: string) =>
      (await owner.call('GET', `/invoices?${query}`))
        .json<{ items: Invoice[] }>()
        .items.map(({ id }) => id);
    expect(await find(`search=${person.username}`)).toEqual([old.id, made.id]);
    expect(await find(`search=${made.number}`)).toEqual([made.id]);
    expect(await find(`search=${made.number.toLowerCase()}`)).toEqual([made.id]);
    const digits = Number(/\d+$/.exec(made.number)![0]);
    expect(await find(`search=${digits}`)).toContain(made.id);
    // The digits at the end of a name are not the number of an invoice.
    expect(await find(`search=nobody${digits}`)).toEqual([]);
    expect(await find(`studentId=${person.id}&show=overdue`)).toEqual([old.id]);
    const { items, nextCursor } = (
      await owner.call('GET', `/invoices?studentId=${person.id}&limit=1`)
    ).json<{ items: Invoice[]; nextCursor: string }>();
    expect(items[0]!.id).toBe(old.id);
    expect(await find(`studentId=${person.id}&cursor=${nextCursor}`)).toEqual([made.id]);
  });
});

describe('lessons that are closed until fees are paid', () => {
  /** A course with one published lesson that has a file. */
  async function lessonIn(courseId: string, of = tenant): Promise<{ id: string; file: string }> {
    return asOwner(of, async (client) => {
      const add = async (text: string, values: unknown[]) =>
        (await client.query<{ id: string }>(`${text} RETURNING id`, values)).rows[0]!.id;
      const module = await add(
        `INSERT INTO course_modules (tenant_id, course_id, title, position) VALUES ($1, $2, 'One', 0)`,
        [of.id, courseId],
      );
      const id = await add(
        `INSERT INTO lessons (tenant_id, course_id, module_id, title, body, position, published)
         VALUES ($1, $2, $3, 'Lesson', 'Secret text', 0, true)`,
        [of.id, courseId, module],
      );
      const file = await add(
        `INSERT INTO files (tenant_id, lesson_id, name, mime_type, size, ready)
         VALUES ($1, $2, 'a.pdf', 'application/pdf', 1, true)`,
        [of.id, id],
      );
      return { id, file };
    });
  }
  const setDue = (person: Person, days: number) =>
    asOwner(tenant, (client) =>
      client.query('UPDATE invoices SET due_on = $2 WHERE student_id = $1', [
        person.id,
        addDays(today, days),
      ]),
    );
  /** Asks every way to a lesson, which must all agree, and says whether it is closed. */
  async function isClosed(person: Person, courseId: string, lesson: { id: string; file: string }) {
    const answers = [
      await person.call('GET', `/learning/lessons/${lesson.id}`),
      await person.call('GET', `/files/${lesson.file}/content`),
      await person.call('PUT', `/learning/lessons/${lesson.id}/completion`),
      await person.call('DELETE', `/learning/lessons/${lesson.id}/completion`),
    ];
    const closed = answers.map(
      (answer) =>
        answer.statusCode === 403 && answer.json<{ code: string }>().code === 'fees_unpaid',
    );
    const page = (await person.call('GET', `/learning/courses/${courseId}`)).json<LearnCourse>();
    // The titles stay visible, so that a student sees what the fee is for.
    expect(page.modules[0]!.lessons).toMatchObject([{ id: lesson.id, title: 'Lesson' }]);
    const { items } = (await person.call('GET', '/learning/courses')).json<MyCourseList>();
    closed.push(page.lockedBy.length > 0, items.find(({ id }) => id === courseId)!.locked);
    expect(new Set(closed).size).toBe(1);
    return closed[0]!;
  }

  it('closes from the start until everything is paid, only for who owes', async () => {
    const [person, free] = await Promise.all([student(), student()]);
    await owner.call('PUT', `/finance/students/${free.id}/scholarship`, { percent: 10_000 });
    const id = await course([person, free]);
    const lesson = await lessonIn(id);
    const other = await course([person]);
    const otherLesson = await lessonIn(other);
    await fee(id, { lessonLock: 'unpaid' });
    await bill();
    expect(await isClosed(person, id, lesson)).toBe(true);
    expect(await isClosed(free, id, lesson)).toBe(false);
    expect(await isClosed(person, other, otherLesson)).toBe(false);
    // Whoever runs the course still sees everything.
    expect((await owner.call('GET', `/learning/lessons/${lesson.id}`)).statusCode).toBe(200);

    const [open] = await invoicesOf(person);
    expect((await person.call('GET', `/learning/courses/${id}`)).json()).toMatchObject({
      lockedBy: [open!.id],
    });
    // A bank slip that nobody has checked yet opens nothing.
    const slip = { invoiceIds: [open!.id], amount: 100_00, paidOn: today };
    expect((await person.call('POST', '/learning/payments/slips', slip)).statusCode).toBe(201);
    await pay([open!.id], 99_99);
    expect(await isClosed(person, id, lesson)).toBe(true);
    const last = (await pay([open!.id], 1)).json<PaymentDetail>();
    expect(await isClosed(person, id, lesson)).toBe(false);
    // Money that goes back closes them again.
    const refund = { amount: 1, reason: 'Sorry', owesAgain: true };
    await owner.call('POST', `/payments/${last.id}/refunds`, refund);
    expect(await isClosed(person, id, lesson)).toBe(true);
    await owner.call('POST', `/invoices/${open!.id}/credit`, { amount: 1, reason: 'A gift' });
    expect(await isClosed(person, id, lesson)).toBe(false);
  });

  it('or only once the last day to pay has passed, and the office can change its mind', async () => {
    const person = await student();
    const id = await course([person]);
    const lesson = await lessonIn(id);
    const made = await fee(id);
    expect(made.lessonLock).toBe('never');
    await bill();
    await setDue(person, -1);
    expect(await isClosed(person, id, lesson)).toBe(false);
    const change = (fields: object) => owner.call('PATCH', `/fees/${made.id}`, fields);
    expect((await change({ lessonLock: 'overdue' })).json()).toMatchObject({
      lessonLock: 'overdue',
    });
    expect(await isClosed(person, id, lesson)).toBe(true);
    // Another change leaves the rule alone.
    expect((await change({ name: 'Tuition 2' })).json()).toMatchObject({ lessonLock: 'overdue' });
    await setDue(person, 0);
    expect(await isClosed(person, id, lesson)).toBe(false);
    await change({ lessonLock: 'unpaid' });
    expect(await isClosed(person, id, lesson)).toBe(true);
    const [open] = await invoicesOf(person);
    await owner.call('POST', `/invoices/${open!.id}/void`, { reason: 'A mistake' });
    expect(await isClosed(person, id, lesson)).toBe(false);
  });

  it('counts the last day in the time zone of the organization', async () => {
    const other = await freshTenant();
    const boss = await addPerson(app, other, [{ preset: 'owner' }]);
    const person = await addPerson(app, other, [{ preset: 'student' }]);
    const id = await asOwner(other, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO courses (tenant_id, title, status) VALUES ($1, 'Far', 'published') RETURNING id`,
        [other.id],
      );
      await client.query(
        'INSERT INTO enrollments (tenant_id, course_id, user_id) VALUES ($1, $2, $3)',
        [other.id, rows[0]!.id, person.id],
      );
      return rows[0]!.id;
    });
    const lesson = await lessonIn(id, other);
    await boss.call('POST', '/fees', {
      courseId: id,
      name: 'Tuition',
      schedule: 'once',
      amount: 1,
      currency: 'USD',
      dueDays: 0,
      taxRate: 0,
      startsOn: addDays(today, -3),
      lessonLock: 'overdue',
    });
    await bill(other);
    // The two are 25 hours apart, so it is never the same day in both.
    const [early, late] = ['Pacific/Pago_Pago', 'Pacific/Kiritimati'];
    for (const [zone, status] of [
      [early, 200],
      [late, 403],
    ] as const) {
      await asOwner(other, async (client) => {
        await client.query('UPDATE tenant_settings SET time_zone = $1', [zone]);
        await client.query('UPDATE invoices SET due_on = $1', [dayIn(early)]);
      });
      const answer = await person.call('GET', `/learning/lessons/${lesson.id}`);
      expect([zone, answer.statusCode]).toEqual([zone, status]);
    }
  });

  it('more time to pay opens them until its last day', async () => {
    const person = await student();
    const id = await course([person]);
    const lesson = await lessonIn(id);
    await fee(id, { lessonLock: 'unpaid' });
    await bill();
    const url = `/finance/students/${person.id}/extension`;
    const account = async () =>
      (await owner.call('GET', `/finance/students/${person.id}`)).json<StudentAccount>().extension;
    const past = await owner.call('PUT', url, { endsOn: addDays(today, -1) });
    expect(codeOf(past)).toEqual([422, 'date_in_past']);
    const more = { endsOn: today, reason: 'Pays on Friday' };
    expect((await owner.call('PUT', url, more)).statusCode).toBe(204);
    expect(await account()).toEqual(more);
    expect(await isClosed(person, id, lesson)).toBe(false);
    await asOwner(tenant, (client) =>
      client.query('UPDATE payment_extensions SET ends_on = $2 WHERE student_id = $1', [
        person.id,
        addDays(today, -1),
      ]),
    );
    expect(await account()).toBeNull();
    expect(await isClosed(person, id, lesson)).toBe(true);
    await owner.call('PUT', url, more);
    expect((await owner.call('DELETE', url)).statusCode).toBe(204);
    expect(await isClosed(person, id, lesson)).toBe(true);
  });

  it('a parent sees that they are closed, and other offices cannot open them', async () => {
    const child = await student();
    const parent = await addPerson(app, tenant, [{ preset: 'parent' }]);
    const id = await course([child]);
    const lesson = await lessonIn(id);
    await asOwner(tenant, (client) =>
      client.query(
        'INSERT INTO guardianships (tenant_id, guardian_id, student_id) VALUES ($1, $2, $3)',
        [tenant.id, parent.id, child.id],
      ),
    );
    const { id: feeId } = await fee(id, { lessonLock: 'unpaid' });
    await bill();
    expect((await parent.call('GET', '/learning/children')).json()).toMatchObject({
      items: [{ id: child.id, courses: [{ id, locked: true }] }],
    });
    const stranger = await addPerson(app, await freshTenant(), [{ preset: 'owner' }]);
    const elsewhere = await addPerson(app, tenant, [
      { preset: 'accountant', place: tenant.units.north },
    ]);
    for (const [person, status] of [
      [stranger, 404],
      [elsewhere, 404],
      [child, 403],
      [parent, 403],
    ] as const) {
      const url = `/finance/students/${child.id}/extension`;
      const answers = [
        await person.call('PUT', url, { endsOn: addDays(today, 9) }),
        await person.call('DELETE', url),
        await person.call('PATCH', `/fees/${feeId}`, { lessonLock: 'never' }),
      ];
      expect(answers.map(({ statusCode }) => statusCode)).toEqual([status, status, status]);
    }
    expect(await isClosed(child, id, lesson)).toBe(true);
  });
});

describe('coupons', () => {
  const add = async (code: string, fields: object = {}) => {
    const response = await owner.call('POST', '/coupons', {
      code,
      percent: 1000,
      amount: null,
      currency: null,
      startsOn: null,
      endsOn: null,
      maxUses: null,
      ...fields,
    });
    expect(response.statusCode).toBe(201);
    return response.json<{ id: string }>();
  };
  const use = (person: Person, id: string, code: string) =>
    person.call('POST', `/learning/invoices/${id}/coupon`, { code });

  it('works once for a student, also in small letters, and again after a cancelled invoice', async () => {
    await add('ONCE10');
    const person = await student();
    const [first, second] = [
      await invoice(person, 100_00, { taxRate: 1000 }),
      await invoice(person),
    ];
    expect((await use(person, first.id, 'once10')).json()).toMatchObject({
      discount: 10_00,
      tax: 9_00,
      total: 99_00,
      couponCode: 'ONCE10',
      canUseCoupon: false,
    });
    expect(codeOf(await use(person, first.id, 'ONCE10'))).toEqual([409, 'coupon_not_possible']);
    expect(codeOf(await use(person, second.id, 'ONCE10'))).toEqual([409, 'coupon_used']);
    await owner.call('POST', `/invoices/${first.id}/void`, { reason: 'A mistake' });
    expect((await use(person, second.id, 'ONCE10')).json()).toMatchObject({ total: 90_00 });
  });

  it('never takes off more than the invoice, and not after a payment', async () => {
    await add('BIG', { percent: null, amount: 500_00, currency: 'USD' });
    const person = await student();
    const small = await invoice(person, 20_00);
    expect((await use(person, small.id, 'BIG')).json()).toMatchObject({ total: 0, state: 'paid' });
    const other = await student();
    const started = await invoice(other);
    await pay([started.id], 1);
    expect(codeOf(await use(other, started.id, 'BIG'))).toEqual([409, 'coupon_not_possible']);
  });

  it('refuses codes that are old, off, used up, unknown or for something else', async () => {
    const person = await student();
    const { id } = await invoice(person);
    await add('OLD', { endsOn: addDays(today, -1) });
    await add('LATER', { startsOn: addDays(today, 1) });
    await add('YEN', { percent: null, amount: 100, currency: 'JPY' });
    await add('MATHS', { courseId: await course() });
    const off = await add('OFF');
    await owner.call('PATCH', `/coupons/${off.id}`, { active: false });
    for (const code of ['OLD', 'LATER', 'YEN', 'MATHS', 'OFF', 'UNKNOWN']) {
      expect([code, ...codeOf(await use(person, id, code))]).toEqual([code, 422, 'coupon_invalid']);
    }
  });

  it('many students at once cannot pass its limit', async () => {
    await add('THREE', { maxUses: 3 });
    const tries = await Promise.all(
      Array.from({ length: 8 }, async () => {
        const person = await student();
        return { person, id: (await invoice(person)).id };
      }),
    );
    const results = await Promise.all(tries.map(({ person, id }) => use(person, id, 'THREE')));
    expect(results.filter(({ statusCode }) => statusCode === 200)).toHaveLength(3);
  });

  it('nobody can guess codes for long', async () => {
    const person = await student();
    const { id } = await invoice(person);
    for (let i = 0; i < 20; i += 1) await use(person, id, `GUESS${i}`);
    expect(codeOf(await use(person, id, 'GUESS'))).toEqual([429, 'too_many_attempts']);
  });
});

describe('payments at the office', () => {
  it('pays the oldest invoice first and refuses too much', async () => {
    const person = await student();
    const late = await invoice(person, 50_00, { dueOn: addDays(today, 30) });
    const soon = await invoice(person, 80_00);
    const ids = [late.id, soon.id];
    expect(codeOf(await pay(ids, 130_01))).toEqual([422, 'amount_too_high']);
    const paid = (await pay(ids, 100_00)).json<PaymentDetail>();
    expect(paid).toMatchObject({ status: 'succeeded', available: 0 });
    expect(paid.number).toMatch(/^R-\d{5}$/);
    expect(await reread(soon.id)).toMatchObject({ state: 'paid', due: 0 });
    expect(await reread(late.id)).toMatchObject({
      state: 'open',
      due: 30_00,
      payments: [{ number: paid.number, amount: 20_00 }],
    });
    const cancel = await owner.call('POST', `/invoices/${late.id}/void`, { reason: 'No' });
    expect(codeOf(cancel)).toEqual([409, 'invoice_has_payments']);
    await reconcile();
  });

  it('two people who record the last payment at once cannot both succeed', async () => {
    const { id } = await invoice(await student());
    const answers = await Promise.all([1, 2, 3, 4].map(() => pay([id], 100_00)));
    expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409, 409, 409]);
    await reconcile();
  });

  it('one payment cannot mix students, currencies or places', async () => {
    const [a, b] = await Promise.all([student(), student()]);
    const mine = await invoice(a);
    const others = [await invoice(b), await invoice(a, 100, { currency: 'LKR' })];
    for (const other of others) {
      expect(codeOf(await pay([mine.id, other.id], 1))).toEqual([422, 'invoices_differ']);
    }
    const future = await owner.call('POST', '/payments', {
      invoiceIds: [mine.id],
      amount: 1,
      method: 'cash',
      paidOn: addDays(today, 2),
    });
    expect(codeOf(future)).toEqual([422, 'date_in_future']);
  });

  it('a refund opens the invoice again, or credits it', async () => {
    const person = await student();
    const { id } = await invoice(person);
    const paid = (await pay([id], 100_00)).json<PaymentDetail>();
    const refund = (amount: number, owesAgain: boolean) =>
      owner.call('POST', `/payments/${paid.id}/refunds`, { amount, owesAgain, reason: 'Sorry' });
    expect(codeOf(await refund(100_01, true))).toEqual([422, 'amount_too_high']);
    expect((await refund(30_00, true)).json()).toMatchObject({ refunded: 30_00, available: 0 });
    expect(await reread(id)).toMatchObject({ state: 'open', due: 30_00, paid: 70_00 });
    expect((await refund(20_00, false)).statusCode).toBe(201);
    expect(await reread(id)).toMatchObject({ due: 30_00, paid: 50_00, credited: 20_00 });
    const both = await Promise.all([refund(50_00, true), refund(50_00, true)]);
    expect(both.map(({ statusCode }) => statusCode).sort()).toEqual([201, 422]);
    await reconcile();
  });
});

describe('bank slips', () => {
  const send = (person: Person, invoiceIds: string[], amount = 100_00) =>
    person.call('POST', '/learning/payments/slips', { invoiceIds, amount, paidOn: today });

  it('count only after someone has checked them, with the amount that arrived', async () => {
    const person = await student();
    const { id } = await invoice(person);
    const slip = (await send(person, [id])).json<PaymentDetail>();
    expect(slip).toMatchObject({ status: 'review', number: null, invoices: [{ id, amount: 0 }] });
    expect(await reread(id)).toMatchObject({ due: 100_00 });
    const upload = () =>
      person.call('POST', `/learning/payments/${slip.id}/files`, { name: 'slip.pdf', size: 100 });
    expect((await upload()).statusCode).toBe(201);

    const approve = (amount: number) =>
      owner.call('POST', `/payments/${slip.id}/approve`, { amount });
    expect((await approve(120_00)).json()).toMatchObject({
      status: 'succeeded',
      amount: 120_00,
      available: 20_00,
      invoices: [{ id, amount: 100_00 }],
    });
    expect(codeOf(await approve(120_00))).toEqual([409, 'payment_decided']);
    expect(codeOf(await upload())).toEqual([409, 'payment_decided']);

    // What is left can pay the next invoice.
    const next = await invoice(person, 50_00);
    const use = () =>
      owner.call('POST', `/payments/${slip.id}/allocations`, { invoiceId: next.id });
    expect((await use()).json()).toMatchObject({ available: 0 });
    expect(await reread(next.id)).toMatchObject({ due: 30_00 });
    expect(codeOf(await use())).toEqual([409, 'no_money_left']);
    await reconcile();
  });

  it('can be rejected with a reason that the student sees', async () => {
    const person = await student();
    const { id } = await invoice(person);
    const slip = (await send(person, [id])).json<PaymentDetail>();
    await owner.call('POST', `/payments/${slip.id}/reject`, { reason: 'Nothing arrived' });
    expect((await person.call('GET', `/learning/payments/${slip.id}`)).json()).toMatchObject({
      status: 'rejected',
      note: 'Nothing arrived',
      canManage: false,
    });
    expect(await reread(id)).toMatchObject({ due: 100_00 });
    const refund = { amount: 1, reason: 'x', owesAgain: true };
    expect(codeOf(await owner.call('POST', `/payments/${slip.id}/refunds`, refund))).toEqual([
      409,
      'payment_not_received',
    ]);
  });

  it('only a few can wait at the same time', async () => {
    const person = await student();
    const { id } = await invoice(person);
    for (let i = 0; i < 5; i += 1) expect((await send(person, [id], 1)).statusCode).toBe(201);
    expect(codeOf(await send(person, [id], 1))).toEqual([409, 'too_many_slips']);
  });
});

const md5 = (text: string) => createHash('md5').update(text).digest('hex').toUpperCase();

interface Notice {
  orderId: string;
  ref: string;
  status: '2' | '0' | '-1' | '-2' | '-3';
  amount?: string;
  currency?: string;
}
/** Exactly what PayHere sends: a form with a signature. */
function notify(
  { orderId, ref, status, amount = '100.00', currency = 'USD' }: Notice,
  changes: Record<string, string> = {},
  host = tenant.host,
) {
  const form = {
    merchant_id: MERCHANT,
    order_id: orderId,
    payment_id: ref,
    payhere_amount: amount,
    payhere_currency: currency,
    status_code: status,
    md5sig: md5(MERCHANT + orderId + amount + currency + status + md5(SECRET)),
    method: 'VISA',
    card_no: '************4564',
    ...changes,
  };
  return app.inject({
    method: 'POST',
    url: '/api/v1/payments/notify/payhere',
    headers: { host, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(form).toString(),
  });
}
let refs = 0;
const newRef = () => `3200${Date.now()}${(refs += 1)}`;

async function checkout(person: Person, invoiceIds: string[]): Promise<Checkout> {
  const response = await person.call('POST', '/learning/payments/checkout', {
    invoiceIds,
    payer: PAYER,
  });
  expect(response.statusCode).toBe(201);
  return response.json<Checkout>();
}

describe('PayHere', () => {
  it('opens a signed form for everything that is due', async () => {
    const person = await student();
    const { id, number } = await invoice(person, 1234_50);
    const { url, fields, paymentId } = await checkout(person, [id]);
    expect(url).toBe('https://sandbox.payhere.lk/pay/checkout');
    expect(fields).toMatchObject({
      merchant_id: MERCHANT,
      order_id: paymentId,
      amount: '1234.50',
      currency: 'USD',
      items: number,
      notify_url: `http://${tenant.host}/api/v1/payments/notify/payhere`,
      return_url: `http://${tenant.host}/fees/payments/${paymentId}`,
      hash: md5(`${MERCHANT}${paymentId}1234.50USD${md5(SECRET)}`),
    });
    expect(JSON.stringify(fields)).not.toContain(SECRET);
    // Nothing about the payer is kept.
    const stored = await asOwner(tenant, (client) =>
      client.query('SELECT * FROM payments WHERE id = $1', [paymentId]),
    );
    expect(JSON.stringify(stored.rows)).not.toContain(PAYER.email);
  });

  it('never shows its secret and keeps it encrypted', async () => {
    const shown = await owner.call('GET', '/finance/gateways/payhere');
    expect(shown.json()).toEqual({
      enabled: true,
      sandbox: true,
      merchantId: MERCHANT,
      hasSecret: true,
      appId: '',
      hasAppSecret: false,
      problem: '',
      domain: tenant.host,
    });
    const { rows } = await asOwner(tenant, (client) =>
      client.query<{ secret: Buffer }>('SELECT secret FROM gateway_accounts'),
    );
    expect(rows[0]!.secret.toString('latin1')).not.toContain(SECRET);
  });

  it('a message pays the invoice once, however often it comes', async () => {
    const person = await student();
    const { id } = await invoice(person);
    const { paymentId } = await checkout(person, [id]);
    const notice: Notice = { orderId: paymentId, ref: newRef(), status: '2' };
    const answers = await Promise.all(Array.from({ length: 6 }, () => notify(notice)));
    expect(answers.map(({ statusCode }) => statusCode)).toEqual(Array(6).fill(200));
    expect((await notify(notice)).statusCode).toBe(200);
    expect(await reread(id)).toMatchObject({ state: 'paid', payments: [{ amount: 100_00 }] });
    expect(await payment(paymentId)).toMatchObject({
      status: 'succeeded',
      gatewayRef: notice.ref,
      available: 0,
    });
    await reconcile();
  });

  it('refuses messages that are not genuine', async () => {
    const person = await student();
    const { id } = await invoice(person);
    const { paymentId } = await checkout(person, [id]);
    const notice: Notice = { orderId: paymentId, ref: newRef(), status: '2' };
    const forgeries: Record<string, string>[] = [
      { md5sig: '' },
      { md5sig: md5('guess') },
      { payhere_amount: '1.00' },
      { payhere_currency: 'LKR' },
      { merchant_id: '1' },
      { order_id: newRef() },
    ];
    for (const changes of forgeries) {
      expect(codeOf(await notify(notice, changes))).toEqual([400, 'invalid_signature']);
    }
    // A failure cannot be turned into a success.
    const failed = await notify({ ...notice, status: '-2' }, { status_code: '2' });
    expect(codeOf(failed)).toEqual([400, 'invalid_signature']);
    expect(codeOf(await notify({ ...notice, orderId: 'nothing' }))).toEqual([
      404,
      'payment_not_found',
    ]);
    // Genuine, but sent to an organization with another account.
    const other = await freshTenant();
    expect((await notify(notice, {}, other.host)).statusCode).toBe(400);
    expect(await reread(id)).toMatchObject({ due: 100_00 });
  });

  it('a payment can still succeed after it failed, and a late failure changes nothing', async () => {
    const person = await student();
    const { id } = await invoice(person);
    const { paymentId } = await checkout(person, [id]);
    await notify({ orderId: paymentId, ref: newRef(), status: '-2' });
    expect((await payment(paymentId)).status).toBe('failed');
    await notify({ orderId: paymentId, ref: newRef(), status: '2' });
    await notify({ orderId: paymentId, ref: newRef(), status: '-1' });
    await notify({ orderId: paymentId, ref: newRef(), status: '0' });
    expect((await payment(paymentId)).status).toBe('succeeded');
    expect(await reread(id)).toMatchObject({ state: 'paid' });
  });

  it('money that no invoice needs stays with the student', async () => {
    const person = await student();
    const { id } = await invoice(person);
    // Two windows, both paid.
    const [first, second] = [await checkout(person, [id]), await checkout(person, [id])];
    await notify({ orderId: first.paymentId, ref: newRef(), status: '2' });
    await notify({ orderId: second.paymentId, ref: newRef(), status: '2' });
    // The same order paid twice.
    await notify({ orderId: second.paymentId, ref: newRef(), status: '2' });
    // Another currency than the invoice.
    const euros = await invoice(person);
    const third = await checkout(person, [euros.id]);
    await notify({ orderId: third.paymentId, ref: newRef(), status: '2', currency: 'EUR' });
    const account = (
      await owner.call('GET', `/finance/students/${person.id}`)
    ).json<StudentAccount>();
    expect(account).toMatchObject({
      due: [{ currency: 'USD', amount: 100_00 }],
      credit: [
        { currency: 'EUR', amount: 100_00 },
        { currency: 'USD', amount: 200_00 },
      ],
    });
    await reconcile();
  });

  it('a chargeback opens the invoice again, also when it comes first', async () => {
    const person = await student();
    for (const order of [
      ['2', '-3', '-3', '2'],
      ['-3', '2', '-3'],
    ] as const) {
      const { id } = await invoice(person);
      const { paymentId } = await checkout(person, [id]);
      const ref = newRef();
      for (const status of order) await notify({ orderId: paymentId, ref, status });
      expect(await reread(id)).toMatchObject({ state: 'open', due: 100_00 });
      expect(await payment(paymentId)).toMatchObject({
        refunded: 100_00,
        available: 0,
        refunds: [{ kind: 'chargeback', amount: 100_00 }],
      });
    }
    await reconcile();
  });

  it('ends the same in every order, with repeats and at the same moment', async () => {
    // Two attempts for one order: one fails, then two succeed and one of these is taken back.
    const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 1; round <= 12; round += 1) {
      const next = random(round);
      const person = await student();
      const { id } = await invoice(person);
      const { paymentId } = await checkout(person, [id]);
      const [a, b, c] = [newRef(), newRef(), newRef()];
      const notices: Notice[] = (
        [
          [a, '0'],
          [a, '-2'],
          [b, '2'],
          [b, '2'],
          [b, '-3'],
          [c, '2'],
          [c, '2'],
        ] as const
      )
        .map(([ref, status]) => ({ orderId: paymentId, ref, status, at: next() }))
        .sort((x, y) => x.at - y.at);
      if (round % 2) await Promise.all(notices.map((notice) => notify(notice)));
      else for (const notice of notices) await notify(notice);

      const account = (
        await owner.call('GET', `/finance/students/${person.id}`)
      ).json<StudentAccount>();
      const sum = (sums: { amount: number }[]) => sums.reduce((total, x) => total + x.amount, 0);
      // 200 arrived and 100 went back, so what is due is covered by what is left.
      expect(sum(account.due)).toBe(sum(account.credit));
      const { items } = (await owner.call('GET', `/payments?studentId=${person.id}`)).json<{
        items: { amount: number; refunded: number }[];
      }>();
      expect(items).toHaveLength(2);
      expect(items.reduce((total, x) => total + x.amount - x.refunded, 0)).toBe(100_00);
    }
    await reconcile();
  });

  it('still counts money when it was turned off or the site was closed meanwhile', async () => {
    const closing = await freshTenant();
    const boss = await addPerson(app, closing, [{ preset: 'owner' }]);
    const account = { enabled: true, sandbox: false, merchantId: MERCHANT };
    await boss.call('PUT', '/finance/gateways/payhere', { ...account, merchantSecret: SECRET });
    const person = await addPerson(app, closing, [
      { preset: 'student', place: closing.units.south },
    ]);
    const made = await boss.call('POST', '/invoices', {
      studentId: person.id,
      currency: 'USD',
      dueOn: today,
      lines: [{ text: 'Books', quantity: 1, unitAmount: 100_00 }],
    });
    const { id } = made.json<InvoiceDetail>();
    const { paymentId, url } = await checkout(person, [id]);
    expect(url).toBe('https://www.payhere.lk/pay/checkout');
    await boss.call('PUT', '/finance/gateways/payhere', { ...account, enabled: false });
    const refused = await person.call('POST', '/learning/payments/checkout', {
      invoiceIds: [id],
      payer: PAYER,
    });
    expect(codeOf(refused)).toEqual([409, 'online_payment_off']);
    await asOwner(closing, (client) =>
      client.query(`UPDATE tenants SET status = 'suspended' WHERE id = $1`, [closing.id]),
    );
    const answer = await notify(
      { orderId: paymentId, ref: newRef(), status: '2' },
      {},
      closing.host,
    );
    expect(answer.statusCode).toBe(200);
    const { rows } = await asOwner(closing, (client) =>
      client.query('SELECT state FROM invoices WHERE id = $1', [id]),
    );
    expect(rows).toEqual([{ state: 'paid' }]);
  });

  it('refuses currencies that it does not take', async () => {
    const person = await student();
    const { id } = await invoice(person, 100, { currency: 'JPY' });
    const answer = await person.call('POST', '/learning/payments/checkout', {
      invoiceIds: [id],
      payer: PAYER,
    });
    expect(codeOf(answer)).toEqual([422, 'currency_not_supported']);
  });

  it('reads only complete messages', () => {
    const account = { settings: { merchantId: MERCHANT, sandbox: true }, secret: SECRET };
    expect(payhere.read({}, account)).toBeNull();
    expect(payhere.read({ merchant_id: [MERCHANT] }, account)).toBeNull();
  });
});

describe('who reaches what', () => {
  it('students and guardians see only their own, and staff only their places', async () => {
    const { north, south } = tenant.units;
    const child = await student(tenant.units['north-a']);
    const { id } = await invoice(child);
    const paid = (await pay([id], 10_00)).json<PaymentDetail>();
    const [parent, stranger, otherParent] = await Promise.all([
      addPerson(app, tenant, [{ preset: 'parent' }]),
      student(),
      addPerson(app, tenant, [{ preset: 'parent' }]),
    ]);
    await asOwner(tenant, (client) =>
      client.query(
        'INSERT INTO guardianships (tenant_id, student_id, guardian_id) VALUES ($1, $2, $3)',
        [tenant.id, child.id, parent.id],
      ),
    );
    for (const [person, allowed] of [
      [child, true],
      [parent, true],
      [stranger, false],
      [otherParent, false],
    ] as const) {
      const status = allowed ? 200 : 404;
      for (const url of [
        `/learning/invoices/${id}`,
        `/learning/payments/${paid.id}`,
        `/learning/invoices?studentId=${child.id}`,
      ]) {
        expect([url, (await person.call('GET', url)).statusCode]).toEqual([url, status]);
      }
      const slip = { invoiceIds: [id], amount: 1, paidOn: today };
      const sent = await person.call('POST', '/learning/payments/slips', slip);
      expect(sent.statusCode).toBe(allowed ? 201 : 404);
      const online = await person.call('POST', '/learning/payments/checkout', {
        invoiceIds: [id],
        payer: PAYER,
      });
      expect(online.statusCode).toBe(allowed ? 201 : 404);
      expect((await person.call('GET', `/invoices/${id}`)).statusCode).toBe(403);
    }

    const [here, elsewhere, reader] = await Promise.all([
      addPerson(app, tenant, [{ preset: 'accountant', place: north }]),
      addPerson(app, tenant, [{ preset: 'accountant', place: south }]),
      addPerson(app, tenant, [{ permissions: ['finance.read'], place: north }]),
    ]);
    const credit = { amount: 1, reason: 'A test' };
    const refund = { ...credit, owesAgain: true };
    for (const [person, see, change] of [
      [here, 200, [200, 201, 201]],
      [reader, 200, [403, 403, 403]],
      [elsewhere, 404, [404, 404, 404]],
    ] as const) {
      expect((await person.call('GET', `/invoices/${id}`)).statusCode).toBe(see);
      expect((await person.call('GET', `/payments/${paid.id}`)).statusCode).toBe(see);
      expect((await person.call('GET', `/finance/students/${child.id}`)).statusCode).toBe(see);
      const answers = [
        await person.call('POST', `/invoices/${id}/credit`, credit),
        await pay([id], 1, person),
        await person.call('POST', `/payments/${paid.id}/refunds`, refund),
      ];
      // Without the permission anywhere the door is closed before anything is looked up.
      expect(answers.map(({ statusCode }) => statusCode)).toEqual(change);
      const listed = (await person.call('GET', '/invoices?limit=100')).json<{ items: Invoice[] }>();
      expect(listed.items.some((item) => item.id === id)).toBe(see === 200);
    }
    // Settings belong to the whole organization.
    expect((await here.call('GET', '/finance/settings')).statusCode).toBe(403);
    // A fee or coupon outside my places.
    const southern = await course();
    const newFee = { courseId: southern, name: 'A', schedule: 'once', amount: 1, currency: 'USD' };
    const rest = { dueDays: 1, taxRate: 0, startsOn: today };
    expect((await here.call('POST', '/fees', { ...newFee, ...rest })).statusCode).toBe(403);
    expect((await elsewhere.call('POST', '/fees', { ...newFee, ...rest })).statusCode).toBe(201);
    const billable = (await here.call('GET', '/finance/billable')).json<{
      items: { id: string }[];
    }>();
    expect(billable.items.map((item) => item.id)).not.toContain(southern);
  });

  it('another organization finds nothing', async () => {
    const person = await student();
    const { id } = await invoice(person);
    const paid = (await pay([id], 1)).json<PaymentDetail>();
    const other = await freshTenant();
    const boss = await addPerson(app, other, [{ preset: 'owner' }]);
    for (const url of [
      `/invoices/${id}`,
      `/payments/${paid.id}`,
      `/finance/students/${person.id}`,
    ]) {
      expect((await boss.call('GET', url)).statusCode).toBe(404);
    }
    for (const url of ['/invoices', '/payments', '/fees', '/coupons']) {
      expect((await boss.call('GET', url)).json()).toMatchObject({ items: [] });
    }
    expect((await pay([id], 1, boss)).statusCode).toBe(404);
  });

  it('the application cannot delete or rewrite records of money', async () => {
    for (const [table, right] of [
      ['invoices', 'DELETE'],
      ['payments', 'DELETE'],
      ['payment_allocations', 'DELETE'],
      ['refunds', 'UPDATE'],
      ['refunds', 'DELETE'],
      ['invoice_lines', 'UPDATE'],
    ]) {
      const { rows } = await asOwner(tenant, (client) =>
        client.query(`SELECT has_table_privilege('coderog_app', $1, $2) AS may`, [table, right]),
      );
      expect([table, right, rows[0]]).toEqual([table, right, { may: false }]);
    }
  });

  it('shows the price of open courses, and totals for the office', async () => {
    const id = await course();
    await fee(id);
    const person = await student();
    const { items } = (await person.call('GET', '/learning/course-fees')).json<{
      items: { courseId: string; amount: number }[];
    }>();
    expect(items.filter((item) => item.courseId === id)).toMatchObject([{ amount: 100_00 }]);
    const overview = (await owner.call('GET', '/finance/overview')).json<{
      receivedThisMonth: { currency: string }[];
    }>();
    expect(overview).toMatchObject({ slipsToCheck: expect.any(Number) as number });
    expect(overview.receivedThisMonth.map(({ currency }) => currency)).toContain('USD');
  });
});

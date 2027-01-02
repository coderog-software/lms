import { createHash } from 'node:crypto';
import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  expectAccessible,
  expectNoSidewaysScroll,
  NETWORK,
  signIn,
  title,
  TUTOR,
  unique,
} from './support';

const COURSE = 'Grade 10 Mathematics';
const MERCHANT = '1211149';
const SECRET = 'not a real merchant secret';

const check = async (page: Page) => {
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
};
const md5 = (text: string) => createHash('md5').update(text).digest('hex').toUpperCase();

async function person(browser: Browser, name: string, site = TUTOR): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, site, name);
  await expect(page.getByRole('navigation').first()).toBeVisible();
  return page;
}

async function openFinance(page: Page, part: string) {
  await page.getByRole('link', { name: 'Finance', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Finance' })
    .getByRole('link', { name: part, exact: true })
    .click();
}

/** What PayHere sends to the server after a payment. */
async function notify(
  page: Page,
  order: URLSearchParams,
  statusCode: string,
  paymentId: string,
  { path = '', fields = {} }: { path?: string; fields?: Record<string, string> } = {},
) {
  const [orderId, amount, currency] = ['order_id', 'amount', 'currency'].map((name) =>
    order.get(name)!,
  ) as [string, string, string];
  const body = new URLSearchParams({
    merchant_id: MERCHANT,
    order_id: orderId,
    payment_id: paymentId,
    payhere_amount: amount,
    payhere_currency: currency,
    status_code: statusCode,
    md5sig: md5(MERCHANT + orderId + amount + currency + statusCode + md5(SECRET)),
    ...fields,
  }).toString();
  const status = await page.evaluate(
    async ({ path, body }) =>
      (
        await fetch(`/api/v1/payments/notify/payhere${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body,
        })
      ).status,
    { path, body },
  );
  expect(status).toBe(200);
}

test('a fee is paid with a coupon, a bank slip, online and in the office', async ({ browser }) => {
  test.setTimeout(150_000);
  const owner = await person(browser, 'owner');

  await openFinance(owner, 'Settings');
  await owner.getByLabel('Bank account for transfers').fill('Demo Bank\nAccount 000 123 456');
  const invoices = owner.getByRole('region', { name: 'Invoices' });
  await invoices.getByRole('button', { name: 'Save' }).click();
  await expect(invoices.getByText('Saved.', { exact: true })).toBeVisible();
  const payhere = owner.getByRole('region', { name: 'Online payment with PayHere' });
  await payhere.getByLabel('Take online payments').check();
  await payhere.getByLabel('Test mode').check();
  await payhere.getByLabel('Merchant ID').fill(MERCHANT);
  await payhere.getByLabel('Merchant secret').fill(SECRET);
  await payhere.getByRole('button', { name: 'Save' }).click();
  await expect(payhere.getByText('Saved.', { exact: true })).toBeVisible();
  await check(owner);

  const fee = unique('Exam fee');
  await openFinance(owner, 'Fees');
  await owner.getByRole('link', { name: 'Add a fee' }).click();
  await owner.getByRole('button', { name: COURSE }).click();
  await owner.getByLabel('Name', { exact: true }).fill(fee);
  await owner.getByLabel('How often').selectOption({ label: 'Once' });
  await owner.getByLabel('Amount (LKR)').fill('forty');
  await owner.getByRole('button', { name: 'Add a fee' }).click();
  await expect(owner.getByRole('alert')).toContainText('Write the amount with digits');
  await owner.getByLabel('Amount (LKR)').fill('4000');
  await check(owner);
  await owner.getByRole('button', { name: 'Add a fee' }).click();
  await expect(title(owner)).toHaveText('Fees');
  await expect(owner.getByRole('main')).toContainText(fee);

  const code = unique('SAVE').toUpperCase();
  await openFinance(owner, 'Coupons');
  await owner.getByLabel('Coupon code').fill(code);
  await owner.getByLabel('Discount (%)').fill('10');
  await owner.getByRole('button', { name: 'Add a coupon' }).click();
  await expect(owner.getByRole('main').getByRole('list').last()).toContainText(code);

  // The invoice arrives by itself, and the coupon makes it cheaper.
  const student = await person(browser, 'student');
  const invoice = student.getByRole('main').getByRole('link', { name: fee });
  await expect(async () => {
    await student.goto(`${TUTOR}/fees`);
    await expect(invoice).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await check(student);
  await invoice.click();
  await expect(title(student)).toContainText('Invoice');
  const invoiceUrl = student.url();
  await student.getByLabel('Coupon code').fill(code.toLowerCase());
  await student.getByRole('button', { name: 'Use the coupon' }).click();
  const paper = student.getByRole('region', { name: 'Invoice' });
  await expect(paper.getByRole('row', { name: 'Total' })).toContainText('LKR 3,600.00');
  await check(student);

  // A part by bank transfer. It counts once the office has seen the money.
  await student.getByRole('link', { name: 'Pay', exact: true }).click();
  const transfer = student.getByRole('region', { name: 'Pay by bank transfer' });
  await transfer.getByLabel('Amount you sent').fill('1000');
  await transfer.getByLabel('Bank slip').setInputFiles({
    name: 'slip.png',
    mimeType: 'image/png',
    buffer: await student.screenshot({ clip: { x: 0, y: 0, width: 40, height: 40 } }),
  });
  await check(student);
  await transfer.getByRole('button', { name: 'Send the bank slip' }).click();
  await expect(student.getByText('We have your payment.')).toBeVisible();
  await check(student);
  await owner.goto(`${TUTOR}/finance/payments/${student.url().split('/').at(-1)}`);
  await expect(owner.getByRole('link', { name: 'slip.png' })).toBeVisible();
  await check(owner);
  await owner.getByRole('button', { name: 'The money has arrived' }).click();
  await expect(owner.getByText('Received', { exact: true })).toBeVisible();

  // The rest online. The payment page itself is not part of this test.
  await student.goto(invoiceUrl);
  await expect(paper.getByRole('row', { name: 'Left to pay' })).toContainText('LKR 2,600.00');
  await student.getByRole('link', { name: 'Pay', exact: true }).click();
  let order = new URLSearchParams();
  await student.route('https://sandbox.payhere.lk/**', async (route) => {
    order = new URLSearchParams(route.request().postData() ?? '');
    await route.fulfill({ contentType: 'text/html', body: '<h1>Payment page</h1>' });
  });
  const online = student.getByRole('region', { name: 'Pay online' });
  await online.getByLabel('Email address').fill('payer@example.com');
  await online.getByLabel('Phone number').fill('0770000000');
  await online.getByLabel('Street and number').fill('1 Main Street');
  await online.getByLabel('City').fill('Galle');
  await online.getByLabel('Country').selectOption({ label: 'Sri Lanka' });
  await online.getByRole('button', { name: 'Pay LKR 2,600.00' }).click();
  await expect(title(student)).toHaveText('Payment page');
  expect(order.get('amount')).toBe('2600.00');
  expect(order.get('country')).toBe('Sri Lanka');
  expect(order.get('hash')).toBe(
    md5(`${MERCHANT}${order.get('order_id')}2600.00LKR${md5(SECRET)}`),
  );

  // Back before the message has arrived. The page finds out by itself.
  await student.goto(order.get('return_url')!);
  await expect(student.getByText('We are waiting for the payment service.')).toBeVisible();
  const reference = String(Date.now()) + String(Math.floor(Math.random() * 1000));
  await notify(owner, order, '2', reference);
  await notify(owner, order, '2', reference);
  await expect(student.getByText('Thank you. The money has arrived.')).toBeVisible();
  await check(student);
  await student.goto(invoiceUrl);
  await expect(paper.getByText('Paid', { exact: true }).first()).toBeVisible();
  await expect(student.getByRole('link', { name: 'Pay', exact: true })).toHaveCount(0);

  // The parent sees the same.
  const parent = await person(browser, 'parent');
  await parent.getByRole('link', { name: 'Fees', exact: true }).click();
  await parent.getByRole('main').getByRole('link', { name: fee }).click();
  await expect(parent.getByRole('region', { name: 'Invoice' })).toContainText('Tharushi Fernando');

  // The office gives a part back, and then receives it again in cash.
  await owner.goto(
    `${TUTOR}/finance/payments/${new URL(order.get('return_url')!).pathname.split('/').at(-1)}`,
  );
  const refund = owner.getByRole('region', { name: 'Record a refund' });
  await refund.getByLabel('Amount (LKR)').fill('600');
  await refund.getByLabel('Reason').fill('Paid too early');
  await refund.getByLabel('The student has to pay the invoice again').check();
  await refund.getByRole('button', { name: 'Record a refund' }).click();
  await expect(owner.getByRole('heading', { name: 'Money paid back' })).toBeVisible();
  await check(owner);
  await owner.goto(invoiceUrl.replace('/fees/', '/finance/invoices/'));
  const cash = owner.getByRole('region', { name: 'Record a payment' });
  await expect(cash.getByLabel('Amount (LKR)')).toHaveValue('600.00');
  await check(owner);
  await cash.getByRole('button', { name: 'Record a payment' }).click();
  await expect(cash).toHaveCount(0);
  await expect(owner.getByRole('region', { name: 'Invoice' })).toContainText('Paid');
});

/** Prepares something through the API, as the person who is signed in on this page. */
const send = <T>(page: Page, method: string, path: string, body?: object) =>
  page.evaluate(
    async ([method, path, body]) => {
      const response = await fetch(`/api/v1${path}`, {
        method,
        ...(body && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      });
      if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
      const text = await response.text();
      return (text ? JSON.parse(text) : null) as T;
    },
    [method, path, body] as const,
  );

test('lessons stay closed until the fee is paid, or until the office gives more time', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'owner');
  // A course of its own, so that no other test finds its lessons closed.
  const name = unique('Paid course');
  const { id } = await send<{ id: string }>(owner, 'POST', '/courses', { title: name });
  const { modules } = await send<{ modules: { id: string }[] }>(
    owner,
    'POST',
    `/courses/${id}/modules`,
    { title: 'Part 1' },
  );
  const lesson = await send<{ id: string }>(owner, 'POST', `/courses/${id}/lessons`, {
    moduleId: modules[0]!.id,
    title: 'Triangles',
  });
  await send(owner, 'PATCH', `/lessons/${lesson.id}`, { body: 'Three sides', published: true });
  await send(owner, 'PATCH', `/courses/${id}`, { status: 'published' });
  const { items } = await send<{ items: { id: string; displayName: string }[] }>(
    owner,
    'GET',
    `/courses/${id}/candidates?kind=student&search=Tharushi`,
  );
  await send(owner, 'POST', `/courses/${id}/students`, { userIds: [items[0]!.id] });

  await owner.goto(`${TUTOR}/finance/fees/new`);
  await owner.getByLabel('Title').fill(name);
  await owner.getByRole('button', { name: 'Search' }).click();
  await owner.getByRole('button', { name }).click();
  await owner.getByLabel('Name', { exact: true }).fill(name);
  await owner.getByLabel('How often').selectOption({ label: 'Once' });
  await owner.getByLabel('Amount (LKR)').fill('500');
  await owner.getByLabel('Lessons').selectOption({ label: 'Closed until this fee is paid' });
  await check(owner);
  await owner.getByRole('button', { name: 'Add a fee' }).click();
  await expect(owner.getByRole('listitem').filter({ hasText: name })).toContainText(
    'Lessons: Closed until this fee is paid',
  );

  const student = await person(browser, 'student');
  const notice = student.getByRole('region', { name: 'Lessons closed until the fees are paid' });
  await expect(async () => {
    await student.goto(`${TUTOR}/learn/${id}`);
    await expect(notice).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  const main = student.getByRole('main');
  await expect(main).toContainText('Triangles');
  await expect(main.getByRole('link', { name: 'Triangles' })).toHaveCount(0);
  await check(student);
  await student.goto(`${TUTOR}/learn/lessons/${lesson.id}`);
  await expect(student.getByRole('alert')).toContainText('closed until the fees are paid');
  await expect(main.getByRole('link', { name: 'Pay fees' })).toBeVisible();
  await check(student);

  // More time opens them, and without it they are closed again.
  await owner.goto(`${TUTOR}/finance/students/${items[0]!.id}`);
  const more = owner.getByRole('region', { name: 'More time to pay' });
  const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  await more.getByLabel('Last day').fill(day);
  await more.getByLabel('Reason').fill('Pays on Friday');
  await more.getByRole('button', { name: 'Save' }).click();
  await expect(more).toContainText('Until');
  await check(owner);
  await student.reload();
  await expect(main).toContainText('Three sides');
  await more.getByRole('button', { name: 'End the extra time' }).click();
  await more.getByRole('group').getByRole('button', { name: 'End the extra time' }).click();
  await expect(more).not.toContainText('Until');

  await student.goto(`${TUTOR}/learn/${id}`);
  await notice.getByRole('link', { name: 'Pay' }).click();
  await expect(title(student)).toHaveText('Pay fees');
  await expect(main).toContainText(name);
  const invoiceId = new URL(student.url()).searchParams.get('invoices')!;
  await owner.goto(`${TUTOR}/finance/invoices/${invoiceId}`);
  const cash = owner.getByRole('region', { name: 'Record a payment' });
  await cash.getByRole('button', { name: 'Record a payment' }).click();
  await expect(cash).toHaveCount(0);
  await student.goto(`${TUTOR}/learn/${id}`);
  await main.getByRole('link', { name: 'Triangles' }).click();
  await expect(main).toContainText('Three sides');
  await expect(notice).toHaveCount(0);
});

test('the office writes an invoice and cancels it', async ({ page }) => {
  await signIn(page, NETWORK, 'accountant');
  await page.getByRole('link', { name: 'Finance', exact: true }).click();
  await page.getByRole('link', { name: 'Oliver Brown' }).click();
  await page.getByRole('link', { name: 'Write an invoice' }).click();
  await page.getByLabel('Description').fill('Books');
  await page.getByLabel('Quantity').fill('3');
  await page.getByLabel(/Price of one/).fill('12.50');
  await page.getByRole('button', { name: 'Add a line' }).click();
  await page.getByLabel('Description').last().fill('Bag');
  await page
    .getByLabel(/Price of one/)
    .last()
    .fill('20');
  await check(page);
  await page.getByRole('button', { name: 'Create the invoice' }).click();
  await expect(page.getByRole('row', { name: 'Total' })).toContainText('57.50');
  const cancel = page.getByRole('region', { name: 'Cancel this invoice' });
  await cancel.getByLabel('Reason').fill('Wrong student');
  await cancel.getByRole('button', { name: 'Cancel this invoice' }).click();
  await cancel.getByRole('group').getByRole('button', { name: 'Cancel this invoice' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('a parent saves a card, and the office stops it', async ({ browser }, { project }) => {
  // One student has one card, so two of these at the same time would disturb each other.
  test.skip(project.name !== 'phone');
  const [owner, parent] = [
    await person(browser, 'owner', NETWORK),
    await person(browser, 'parent', NETWORK),
  ];
  await openFinance(owner, 'Settings');
  const payhere = owner.getByRole('region', { name: 'Online payment with PayHere' });
  await payhere.getByLabel('Take online payments').check();
  await payhere.getByLabel('Test mode').check();
  await payhere.getByLabel('Merchant ID').fill(MERCHANT);
  await payhere.getByLabel('Merchant secret').fill(SECRET);
  await payhere.getByLabel('App ID').fill('not-a-real-app');
  await payhere.getByLabel('App Secret').fill('not a real app secret');
  await payhere.getByRole('button', { name: 'Save' }).click();
  await expect(payhere.getByText('Saved.', { exact: true })).toBeVisible();
  await expect(payhere.getByRole('button', { name: 'Test the API key' })).toBeVisible();
  await check(owner);

  await parent.goto(`${NETWORK}/fees`);
  const card = parent.getByRole('region', { name: 'Automatic payment' }).first();
  await card.getByRole('link', { name: 'Save a card' }).click();
  await expect(parent.getByText('You can stop at any time')).toBeVisible();
  await check(parent);
  let order = new URLSearchParams();
  await parent.route('https://sandbox.payhere.lk/**', async (route) => {
    order = new URLSearchParams(route.request().postData() ?? '');
    await route.fulfill({ contentType: 'text/html', body: '<h1>Card page</h1>' });
  });
  await parent.getByLabel('Last name').fill('Parent');
  await parent.getByLabel('Email address').fill('payer@example.com');
  await parent.getByLabel('Phone number').fill('0770000000');
  await parent.getByLabel('Street and number').fill('1 Main Street');
  await parent.getByLabel('City').fill('Galle');
  await parent.getByLabel('Country').selectOption({ label: 'Sri Lanka' });
  await parent.getByRole('button', { name: 'Agree and enter the card' }).click();
  await expect(title(parent)).toHaveText('Card page');

  await parent.goto(order.get('return_url')!);
  await expect(card.getByText('We are waiting for the payment service.')).toBeVisible();
  await notify(owner, new URLSearchParams([...order, ['amount', '10.00']]), '2', '1', {
    path: '/cards',
    fields: { customer_token: 'a-token', method: 'VISA', card_no: '************4564' },
  });
  await expect(card.getByText('Monthly fees are paid from VISA ending in 4564.')).toBeVisible();
  await check(parent);

  await owner.getByRole('link', { name: 'Finance', exact: true }).click();
  await owner.getByRole('link', { name: 'Oliver Brown' }).click();
  const office = owner.getByRole('region', { name: 'Automatic payment' });
  await expect(office).toContainText('4564');
  await check(owner);
  await office.getByRole('button', { name: 'Stop automatic payment' }).click();
  await office.getByRole('group').getByRole('button', { name: 'Stop automatic payment' }).click();
  await expect(office).toHaveCount(0);
  await parent.reload();
  await expect(card.getByText('Automatic payment is off.')).toBeVisible();
});

test('every finance screen is accessible and fits, in English and Arabic', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  await signIn(page, NETWORK, 'owner');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  for (const lang of ['en', 'ar']) {
    await context.addCookies([{ name: 'lang', value: lang, url: NETWORK }]);
    for (const path of [
      '',
      '/invoices',
      '/payments',
      '/fees',
      '/fees/new',
      '/coupons',
      '/settings',
    ]) {
      await page.goto(`${NETWORK}/finance${path}`);
      await expect(title(page)).toBeVisible();
      await expect(page.getByText(/Loading…|جارٍ التحميل…/)).toHaveCount(0);
      await check(page);
    }
    await page.goto(`${NETWORK}/finance`);
    await page.getByRole('link', { name: 'Oliver Brown' }).click();
    await expect(title(page)).toHaveText('Oliver Brown');
    await expect(page.getByText(/Loading…|جارٍ التحميل…/)).toHaveCount(0);
    await check(page);
  }
});

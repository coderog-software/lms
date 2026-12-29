import type { ClassDetail, IntegrationList } from '@coderog/contracts';
import { expect, type Page, test } from '@playwright/test';
import {
  expectAccessible,
  expectNoSidewaysScroll,
  NETWORK,
  signIn,
  title,
  TUTOR,
  unique,
} from './support';

const check = async (page: Page) => {
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
};
async function openIntegrations(page: Page, site = TUTOR) {
  await signIn(page, site, 'owner');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await page.goto(`${site}/integrations`);
  await expect(title(page)).toHaveText('Integrations');
}
/** Keys and webhooks have a limit, so that each run removes its own. */
async function confirm(page: Page, area: ReturnType<Page['locator']>, name: string) {
  await area.getByRole('button', { name, exact: true }).click();
  await area.getByRole('group', { name }).getByRole('button', { name, exact: true }).click();
  await expect(area).toHaveCount(0);
}

test('an API key works at once, only for what it may do, and until it is deleted', async ({
  page,
}) => {
  await openIntegrations(page);
  await check(page);
  await page.getByRole('link', { name: 'API keys' }).click();
  await expect(title(page)).toHaveText('API keys');
  const name = unique('Website');
  const form = page.getByRole('region', { name: 'New key' });
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('See people', { exact: true }).check();
  await check(page);
  await form.getByRole('button', { name: 'Create a key' }).click();
  const token = await form.getByRole('textbox', { name: 'API key' }).inputValue();
  expect(token).toMatch(/^crog_/);
  await check(page);

  const use = (path: string) =>
    page.evaluate(
      async ([path, token]) => {
        const headers = { authorization: `Bearer ${token}` };
        return (await fetch(`/api/v1${path}`, { headers, credentials: 'omit' })).status;
      },
      [path, token] as const,
    );
  expect(await use('/users')).toBe(200);
  expect(await use('/invoices')).toBe(403);
  const item = page.getByRole('listitem').filter({ hasText: name });
  await expect(item).toContainText('Only reading, no changes');
  await confirm(page, item, 'Delete');
  expect(await use('/users')).toBe(401);
});

test('a webhook shows what was sent', async ({ page }) => {
  await openIntegrations(page);
  await page.getByRole('link', { name: 'Webhooks' }).click();
  // There is no such name, so nothing leaves this server.
  const url = `https://${unique('hook')}.example.invalid/coderog`;
  const form = page.getByRole('region', { name: 'New webhook' });
  await form.getByLabel('Address of the other program').fill('https://127.0.0.1/hook');
  await form.getByLabel('A payment arrives').check();
  await form.getByRole('button', { name: 'Add webhook' }).click();
  await expect(form.getByRole('alert')).toContainText('Use a public address');
  await form.getByLabel('Address of the other program').fill(url);
  await check(page);
  await form.getByRole('button', { name: 'Add webhook' }).click();
  await expect(page.getByRole('textbox', { name: 'Signing secret' })).toHaveValue(/^whsec_/);

  const hook = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: url }) })
    .last();
  await hook.getByRole('button', { name: 'Send a test' }).click();
  await expect(hook.getByText('A test is on its way.')).toBeVisible();
  await hook.getByRole('button', { name: 'What was sent' }).click();
  // Payments of other tests can be in this list too.
  const sent = hook.getByRole('listitem').filter({ hasText: 'Test ·' });
  await expect(async () => {
    await hook.getByRole('button', { name: 'Load again' }).click();
    await expect(sent).toContainText('There is no such address.', { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await check(page);
  await confirm(page, hook, 'Delete');
});

test('an own web address needs a proof', async ({ page }) => {
  await openIntegrations(page, NETWORK);
  await page.getByRole('link', { name: 'Web addresses' }).click();
  await expect(title(page)).toHaveText('Web addresses');
  const name = `${unique('learn')}.example.invalid`;
  await page.getByRole('textbox', { name: 'Your address' }).fill(name);
  await page.getByRole('button', { name: 'Add an address' }).click();
  const domain = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name }) })
    .last();
  await expect(domain).toContainText('Waiting for the proof');
  await expect(domain).toContainText(`_coderog.${name}`);
  await expect(domain).toContainText('coderog-verify=');
  await domain.getByRole('button', { name: 'Check' }).click();
  await expect(domain).toContainText('The TXT record was not found yet.');
  await check(page);
  await confirm(page, domain, 'Remove');
});

test('Google Meet is connected on the page of Google', async ({ page }) => {
  await openIntegrations(page);
  const google = page.getByRole('region', { name: 'Google Meet' });
  await google.getByRole('button', { name: 'Set up' }).click();
  await expect(google.getByRole('textbox', { name: 'Return address' })).toHaveValue(
    // Without the port where it is the usual one.
    new URL('/api/v1/integrations/google-meet/callback', TUTOR).href,
  );
  await google.getByLabel('Client ID').fill('client');
  await google.getByLabel('Client secret').fill('secret');
  await google.getByRole('button', { name: 'Save' }).click();
  await expect(google.getByText('Now connect the account.')).toBeVisible();
  await expect(google.getByLabel('Client secret')).toHaveValue('');
  await check(page);

  // Someone says no there.
  await page.route('https://accounts.google.com/**', async (route) => {
    const asked = new URL(route.request().url()).searchParams;
    expect(asked.get('scope')).toContain('meetings.space.created');
    await route.fulfill({
      status: 302,
      headers: { location: `${asked.get('redirect_uri')}?error=access_denied` },
    });
  });
  await google.getByRole('button', { name: 'Connect Google Meet' }).click();
  await expect(page.getByText('access was not allowed there')).toBeVisible();
});

/** Zoom itself is not part of this test, so the browser gets its answers from here. */
test('Zoom is set up and chosen for a class, also in Arabic', async ({ page }) => {
  await openIntegrations(page, NETWORK);
  let answer: object = { code: 'service_failed', title: 'Zoom did not accept the account: x' };
  await page.route('**/api/v1/integrations/zoom', async (route) => {
    await route.fulfill({ status: 'code' in answer ? 502 : 200, json: answer });
  });
  const zoom = page.getByRole('region', { name: 'Zoom' });
  await zoom.getByRole('button', { name: 'Set up' }).click();
  await expect(zoom.getByText('Zoom receives the names of your classes.')).toBeVisible();
  for (const [label, value] of [
    ['Account ID', 'a'],
    ['Client ID', 'b'],
    ['Client secret', 'c'],
    ['Email of the Zoom user who holds the lessons', 'x@example.com'],
  ] as const) {
    await zoom.getByLabel(label).fill(value);
  }
  await zoom.getByLabel('Use Zoom').check();
  await zoom.getByRole('button', { name: 'Save' }).click();
  await expect(zoom.getByText('Zoom did not accept the account: x')).toBeVisible();
  await check(page);
  const { items } = await page.evaluate(
    async () => (await (await fetch('/api/v1/integrations')).json()) as IntegrationList,
  );
  answer = { ...items.find(({ key }) => key === 'zoom'), enabled: true };
  await zoom.getByRole('button', { name: 'Save' }).click();
  await expect(zoom.getByText('This service is on.')).toBeVisible();

  await page.route('**/api/v1/classes/meeting-providers', (route) =>
    route.fulfill({ json: { items: [{ key: 'zoom', name: 'Zoom', hosts: true }] } }),
  );
  let problem = true;
  const missing = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    // Outside the browser, the names of the test sites are not known.
    const url = new URL(route.request().url());
    const { host } = url;
    url.hostname = '127.0.0.1';
    const headers = { ...(await route.request().allHeaders()), host };
    const response = await route.fetch({ url: url.href, headers });
    const group = (await response.json()) as ClassDetail;
    await route.fulfill({
      json: {
        ...group,
        meeting: { kind: 'provider', provider: 'zoom', host: null },
        meetingState: { name: 'Zoom', ready: !problem, error: problem ? 'Zoom: limit' : '' },
      },
    });
  };
  await page.route(/\/api\/v1\/classes\/[0-9a-f-]{36}$/, missing);
  await page.route(/\/api\/v1\/classes\/[0-9a-f-]{36}\/meeting$/, async (route) => {
    problem = false;
    const url = route.request().url().replace('/meeting', '');
    const group = await page.evaluate(
      async (address) => (await (await fetch(address)).json()) as object,
      url,
    );
    await route.fulfill({ json: group });
  });
  await page.goto(`${NETWORK}/classes`);
  await page.getByRole('main').getByRole('list').getByRole('link').first().click();
  await expect(page.getByText('The online meeting is not ready.')).toBeVisible();
  await expect(page.getByLabel('Online meeting')).toHaveValue('provider:zoom');
  await expect(page.getByLabel('Another user as the host')).toBeVisible();
  await check(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('The online meeting is not ready.')).toHaveCount(0);

  await page.goto(`${NETWORK}/meetings/x?problem=meeting_not_ready`);
  await expect(page.getByRole('alert')).toContainText('The meeting is being made.');

  await page.getByLabel('Language').selectOption('ar');
  for (const path of ['', '/keys', '/webhooks', '/domains']) {
    await page.goto(`${NETWORK}/integrations${path}`);
    await expect(title(page)).toBeVisible();
    await expect(page.getByRole('region').first()).toBeVisible();
    await check(page);
  }
});

test('a teacher adds suggested questions to a quiz', async ({ page }) => {
  await signIn(page, TUTOR, 'owner');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  const id = await page.evaluate(async (name) => {
    const send = async (path: string, body?: object) =>
      (await (
        await fetch(`/api/v1${path}`, {
          ...(body && {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
        })
      ).json()) as { id: string; items: { id: string }[] };
    const { items } = await send('/courses');
    const quiz = await send('/assessments', { courseId: items[0]!.id, kind: 'quiz', title: name });
    return quiz.id;
  }, unique('Quiz'));

  // No server is asked for suggestions in this test.
  await page.route('**/api/v1/question-assistant', (route) =>
    route.fulfill({
      json: { assistant: { name: 'Claude', dataNotice: { en: 'The text goes to Anthropic.' } } },
    }),
  );
  const question = (text: string) => ({
    kind: 'single',
    text,
    points: 1,
    explanation: 'Count them.',
    options: [
      { text: '4', correct: true },
      { text: '5', correct: false },
    ],
  });
  await page.route('**/question-suggestions', (route) =>
    route.fulfill({ json: { items: ['2 + 2?', 'Wrong one', '1 + 3?'].map(question) } }),
  );
  await page.goto(`${TUTOR}/assessments/${id}`);
  const questions = page.getByRole('region', { name: 'Questions', exact: true });
  await questions.getByRole('button', { name: 'Suggest questions' }).click();
  await expect(questions.getByText('The text goes to Anthropic.')).toBeVisible();
  await questions.getByLabel('Topic or text').fill('Adding numbers');
  await check(page);
  await questions.getByRole('button', { name: 'Suggest questions' }).click();
  await questions.getByRole('checkbox', { name: '2 + 2?' }).check();
  await questions.getByRole('checkbox', { name: '1 + 3?' }).check();
  await check(page);
  await questions.getByRole('button', { name: /Add.*2/ }).click();
  await expect(questions.getByText('1. 2 + 2?')).toBeVisible();
  await expect(questions.getByText('2. 1 + 3?')).toBeVisible();
  await expect(questions.getByText('Wrong one')).toHaveCount(0);
});

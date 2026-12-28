import { readFileSync } from 'node:fs';
import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  expectAccessible,
  expectNoSidewaysScroll,
  PASSWORD,
  signIn,
  title,
  TUTOR,
  unique,
} from './support';

const COURSE = 'Grade 10 Mathematics';
const MAILBOX = process.env.E2E_MAILBOX ?? 'http://127.0.0.1:8025';

const check = async (page: Page) => {
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
};

async function person(browser: Browser, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, TUTOR, name);
  await expect(page.getByRole('navigation').first()).toBeVisible();
  return page;
}

/** Calls the API as the person of this page, for what other tests already do on the screen. */
const call = <T>(page: Page, method: string, path: string, body?: object): Promise<T> =>
  page.evaluate(
    async ([method, path, body]) => {
      const response = await fetch(`/api/v1${path}`, {
        method: method,
        ...(body && { headers: { 'content-type': 'application/json' }, body }),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${path}: ${text}`);
      return (text ? JSON.parse(text) : null) as never;
    },
    [method, path, body && JSON.stringify(body)] as const,
  );
const courseId = async (page: Page) =>
  (await call<{ items: { id: string; title: string }[] }>(page, 'GET', '/courses')).items.find(
    (course) => course.title === COURSE,
  )!.id;

/** Someone with an account and an email address. */
async function newPerson(owner: Page, browser: Browser, preset: string) {
  const username = unique(preset);
  const email = `${username}@example.com`;
  const { user } = await call<{ user: { id: string } }>(owner, 'POST', '/users', {
    displayName: `Test ${username}`,
    username,
    email,
    assignments: [{ role: { preset }, orgUnitId: null }],
  });
  const { url } = await call<{ url: string }>(owner, 'POST', `/users/${user.id}/access-link`);
  const page = await (await browser.newContext()).newPage();
  await page.goto(url);
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Your password is saved.')).toBeVisible();
  return { id: user.id, username, email, name: `Test ${username}`, page };
}

/** The text of the newest email to this address with these words in its subject. */
async function mailTo(email: string, subject: string): Promise<string> {
  let text = '';
  await expect(async () => {
    const query = encodeURIComponent(`to:${email} subject:"${subject}"`);
    const found = await fetch(`${MAILBOX}/api/v1/search?query=${query}`);
    const { messages } = (await found.json()) as { messages: { ID: string }[] };
    const mail = await fetch(`${MAILBOX}/api/v1/message/${messages[0]!.ID}`);
    text = ((await mail.json()) as { Text: string }).Text;
  }).toPass({ timeout: 30_000 });
  return text;
}

test('a parent sees the published report card of their child', async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'owner');
  const student = await person(browser, 'student');
  const parent = await person(browser, 'parent');

  // Homework that is handed in and marked.
  const homework = unique('Homework');
  const { id: taskId } = await call<{ id: string }>(owner, 'POST', '/assessments', {
    courseId: await courseId(owner),
    kind: 'assignment',
    title: homework,
  });
  await call(owner, 'PATCH', `/assessments/${taskId}`, { maxPoints: 20, published: true });
  const { id: workId } = await call<{ id: string }>(
    student,
    'POST',
    `/learning/assessments/${taskId}/submissions`,
  );
  await call(student, 'PUT', `/learning/submissions/${workId}`, { body: 'x = 5' });
  await call(student, 'POST', `/learning/submissions/${workId}/hand-in`);
  await call(owner, 'PUT', `/submissions/${workId}/marks`, { points: 17 });

  const term = unique('Term');
  await owner.getByRole('link', { name: 'Reports', exact: true }).click();
  await expect(title(owner)).toHaveText('Reports');
  await expect(owner.getByRole('region', { name: 'Courses' })).toContainText(COURSE);
  await check(owner);
  await owner.getByRole('link', { name: 'Report cards' }).click();
  await owner.getByLabel('Name of the term').fill(term);
  await check(owner);
  await owner.getByRole('button', { name: 'Add a term' }).click();
  await expect(title(owner)).toHaveText(term);
  const termUrl = owner.url();

  await owner.getByRole('link', { name: 'Courses', exact: true }).click();
  await owner.getByRole('link', { name: COURSE }).click();
  await owner.getByRole('link', { name: 'Comments for report cards' }).click();
  await owner.getByLabel('Term', { exact: true }).selectOption({ label: term });
  const row = owner.getByRole('listitem').filter({ hasText: 'Tharushi Fernando' });
  await row.getByLabel('Comment on Tharushi Fernando').fill('Works carefully and asks questions.');
  await row.getByRole('button', { name: 'Save' }).click();
  await expect(row.getByText('Saved.')).toBeVisible();
  await check(owner);

  // The office looks at it first. The family sees nothing yet.
  await owner.goto(termUrl);
  await owner.getByRole('link', { name: 'Tharushi Fernando' }).click();
  await expect(owner.getByText('This is how the report card looks now.')).toBeVisible();
  await expect(owner.getByRole('region', { name: 'Report card' })).toContainText(homework);
  await parent.getByRole('link', { name: 'Progress' }).click();
  await parent.getByRole('main').getByRole('link', { name: 'Tharushi Fernando' }).click();
  await expect(title(parent)).toHaveText('Tharushi Fernando');
  await expect(parent.getByRole('region', { name: 'Attendance' })).toBeVisible();
  await expect(parent.getByRole('link', { name: term })).toHaveCount(0);

  await owner.goto(termUrl);
  await owner.getByRole('button', { name: 'Publish report cards' }).click();
  await owner.getByRole('button', { name: 'Publish report cards' }).click();
  await expect(owner.getByText('Students and parents see their report cards.')).toBeVisible({
    timeout: 20_000,
  });
  await check(owner);

  await parent.reload();
  await expect(parent.getByRole('link', { name: term })).toBeVisible();
  await check(parent);
  await parent.getByRole('link', { name: term }).click();
  const paper = parent.getByRole('region', { name: 'Report card' });
  await expect(paper).toContainText('Tharushi Fernando');
  await expect(paper).toContainText('Works carefully and asks questions.');
  await expect(paper.getByRole('listitem').filter({ hasText: homework })).toContainText(
    '17 of 20 points',
  );
  await check(parent);

  await student.goto(parent.url());
  await expect(student.getByRole('region', { name: 'Report card' })).toContainText(COURSE);
  // Hidden again: nobody can open it.
  await owner.getByRole('button', { name: 'Hide report cards again' }).click();
  await owner.getByRole('button', { name: 'Hide report cards again' }).click();
  await expect(owner.getByText('Teachers can write comments.')).toBeVisible();
  await parent.reload();
  await expect(parent.getByRole('alert')).toContainText('This report card does not exist.');
});

test('a certificate arrives by email and anyone can check it', async ({ browser }) => {
  test.setTimeout(90_000);
  const owner = await person(browser, 'owner');
  const student = await newPerson(owner, browser, 'student');
  const course = await courseId(owner);
  await call(owner, 'POST', `/courses/${course}/students`, { userIds: [student.id] });

  await owner.goto(`${TUTOR}/courses/${course}`);
  const card = owner.getByRole('region', { name: 'Certificates' });
  await card.getByRole('button', { name: 'Give certificates' }).click();
  await card.getByRole('checkbox', { name: student.name }).check();
  await check(owner);
  await card.getByRole('button', { name: 'Give certificates (1)' }).click();
  await expect(card.getByRole('link', { name: student.name })).toBeVisible();

  const link = /http\S+\/certificates\/\S+/.exec(await mailTo(student.email, 'certificate'))![0];
  // Without signing in.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(link);
  await expect(visitor.getByText('This certificate is real.')).toBeVisible();
  const paper = visitor.getByRole('region', { name: 'Certificate' });
  await expect(paper).toContainText(student.name);
  await expect(paper).toContainText(COURSE);
  await expect(paper.getByRole('img', { name: 'QR code' })).toBeVisible();
  await check(visitor);

  await visitor.goto(`${TUTOR}/certificates`);
  await check(visitor);
  const code = link.split('/').at(-1)!;
  await visitor.getByLabel('Certificate code').fill(code.toLowerCase().replaceAll('-', ' '));
  await visitor.getByRole('button', { name: 'Check' }).click();
  await expect(visitor.getByText('This certificate is real.')).toBeVisible();

  const row = card.getByRole('listitem').filter({ hasText: student.name });
  await row.getByRole('button', { name: 'Take back' }).click();
  await row.getByLabel('Reason').fill('Given by mistake');
  await row.getByRole('button', { name: 'Take back' }).click();
  await expect(row).toContainText('taken back');
  await visitor.reload();
  await expect(visitor.getByText('This certificate was taken back.')).toBeVisible();
});

test('the owner sets up messages and sends a test', async ({ browser }, { project }) => {
  test.setTimeout(90_000);
  const first = await person(browser, 'owner');
  const { username, email, page } = await newPerson(first, browser, 'owner');
  await signIn(page, TUTOR, username);
  await page.getByRole('link', { name: 'Messages' }).click();
  await check(page);
  await page.getByRole('link', { name: 'Settings' }).last().click();
  await expect(title(page)).toHaveText('Message settings');
  const rules = page.getByRole('region', { name: 'What goes out' });
  await rules.getByRole('group', { name: 'New invoice' }).getByLabel('SMS').check();
  await rules.getByRole('button', { name: 'Save' }).click();
  await expect(rules.getByText('Saved.')).toBeVisible();
  await check(page);

  const card = page.getByRole('region', { name: 'Test' });
  await card.getByRole('button', { name: 'Email' }).click();
  await expect(card.getByText('The message is on its way.')).toBeVisible();
  await mailTo(email, 'test');
  await page.getByRole('link', { name: 'Sent' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: email })).toContainText('Sent');

  // Own words. Each browser changes another message, because they share the organization.
  await page.getByRole('link', { name: 'Message texts' }).click();
  await page
    .getByLabel('Message', { exact: true })
    .first()
    .selectOption({ label: project.name === 'phone' ? 'New invoice' : 'Payment received' });
  const text = page.getByLabel('Text of the SMS');
  await expect(text).toHaveValue(/\{organization\}/);
  await text.fill('{organisation}: {link}');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert').first()).toContainText('is not in the list');
  await text.fill('{organization}: {link}');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Go back to the usual text' }).click();
  await check(page);
  await page.getByRole('button', { name: 'Go back to the usual text' }).click();
  await expect(text).toHaveValue(/\{number\}/);

  // How this person wants to be reached.
  await page.getByRole('link', { name: 'My account' }).click();
  const news = page.getByRole('region', { name: 'How we reach you' });
  await news.getByLabel('Email').uncheck();
  await news.getByRole('button', { name: 'Save' }).click();
  await expect(news.getByText('Saved.')).toBeVisible();
  await check(page);
});

test('lists are saved as spreadsheets', async ({ browser }) => {
  const owner = await person(browser, 'owner');
  await owner.goto(`${TUTOR}/finance/invoices`);
  await owner.getByRole('button', { name: 'Save as a spreadsheet' }).click();
  await check(owner);
  const [file] = await Promise.all([
    owner.waitForEvent('download'),
    owner.getByRole('button', { name: 'Save as a spreadsheet' }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/^invoices.*\.csv$/);
  expect(readFileSync(await file.path(), 'utf8')).toContain('Invoice,Date,Last day to pay');
});

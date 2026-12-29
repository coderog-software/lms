import { expect, type Page, test } from '@playwright/test';
import {
  appCode,
  expectAccessible,
  expectNoSidewaysScroll,
  NETWORK,
  PASSWORD,
  signIn,
  signOut,
  title,
  TUTOR,
  unique,
} from './support';

/** Adds a person as the owner and lets them choose a password. Returns their username. */
async function addPerson(page: Page, role: string): Promise<string> {
  const username = unique('person');
  await signIn(page, NETWORK, 'owner');
  await page.getByRole('link', { name: 'People' }).click();
  await page.getByRole('link', { name: 'Add a person' }).click();
  await page.getByLabel('Full name').fill('Test Person');
  await page.getByLabel('Username or student number').fill(username);
  await page.getByLabel('Role').selectOption({ label: role });
  await page.getByLabel('Where').selectOption({ label: 'Colombo' });
  await page.getByRole('button', { name: 'Add a person' }).click();
  await expect(title(page)).toHaveText('Test Person is added');
  const link = await page.getByLabel('One-time link').inputValue();
  await signOut(page);

  await page.goto(link);
  // The secret does not stay in the address bar.
  await expect(page).toHaveURL(/set-password$/);
  await page.getByLabel('New password').fill('password123');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toContainText('too easy to guess');
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Your password is saved.')).toBeVisible();
  return username;
}

test('a wrong password is explained', async ({ page }) => {
  await signIn(page, TUTOR, 'nobody', 'wrong');
  await expect(page.getByRole('alert')).toContainText('The name or password is not correct.');
  await expectAccessible(page);
});

test('each person sees only the pages for their role', async ({ page }) => {
  const menu = page.getByRole('navigation').getByRole('link');
  await signIn(page, NETWORK, 'owner');
  await expect(title(page)).toHaveText('Hello, Amara Jayasinghe');
  await expect(menu).toHaveText([
    'Timetable',
    'Tasks',
    'Announcements',
    'Classes',
    'Courses',
    'People',
    'Finance',
    'Reports',
    'Messages',
    'Integrations',
    'Roles',
    'Branches',
    'Activity log',
    'Security',
    'Settings',
    'My account',
  ]);
  await signOut(page);
  await expect(menu).toHaveCount(0);

  await signIn(page, NETWORK, 'student');
  await expect(menu).toHaveText([
    'Timetable',
    'Tasks',
    'Progress',
    'Fees',
    'Announcements',
    'My account',
  ]);
  await page.goto(`${NETWORK}/people`);
  await expect(title(page)).toHaveText('Page not found');
  await signOut(page);
  // The next person to sign in here starts on their own first page.
  await expect(page).toHaveURL(`${NETWORK}/`);

  // A page behind the sign-in opens after signing in.
  await page.goto(`${NETWORK}/people`);
  await expect(title(page)).toHaveText('Sign in');
  await page.getByLabel(/^Email, username/).fill('branch_manager');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.locator('main').getByRole('button', { name: 'Sign in' }).click();
  await expect(title(page)).toHaveText('People');
  await expect(page.getByText('Fathima Nazeer')).toBeVisible();
  await expect(page.getByText('Oliver Brown')).toHaveCount(0);
});

test('a new person chooses a password and turns on two-factor login', async ({ page }) => {
  const username = await addPerson(page, 'Teacher');
  await signIn(page, NETWORK, username);
  await page.getByRole('link', { name: 'My account' }).click();
  const card = page.getByRole('region', { name: 'Two-factor login' });
  await card.getByLabel('Current password').fill(PASSWORD);
  await card.getByRole('button', { name: 'Set up' }).click();
  await expect(card.getByRole('img', { name: /QR code/ })).toBeVisible();
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  const secret = await card.locator('bdi').innerText();
  await card.getByLabel('Six digits').fill(appCode(secret));
  await card.getByRole('button', { name: 'Turn on' }).click();
  const codes = (await card.getByLabel('Recovery codes').inputValue()).split('\n');
  expect(codes).toHaveLength(10);
  await expectAccessible(page);
  await card.getByRole('button', { name: 'I have saved the codes' }).click();
  await expect(card).toContainText('Two-factor login is on.');
  await signOut(page);

  await signIn(page, NETWORK, username);
  await expect(title(page)).toHaveText('Two-factor login');
  await expectAccessible(page);
  await page.getByLabel('Code').fill(codes[0]!);
  await page.locator('main').getByRole('button', { name: 'Sign in' }).click();
  await expect(title(page)).toHaveText('Hello, Test Person');
});

test('an owner creates a role from a copy, gives it and turns an account off', async ({ page }) => {
  const username = await addPerson(page, 'Student');
  const role = unique('Front desk');
  await signIn(page, NETWORK, 'owner');
  await page.getByRole('link', { name: 'Roles' }).click();
  await page.getByRole('link', { name: 'Copy Accountant' }).click();
  await expect(page.getByLabel('See people')).toBeChecked();
  await page.getByLabel('Name of the role').fill(role);
  await page.getByLabel('See roles').check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: role })).toBeVisible();

  await page.getByRole('link', { name: 'People' }).click();
  await page.getByLabel('Name, email or username').fill(username);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('link', { name: 'Test Person' })).toHaveCount(1);
  await page.getByRole('link', { name: 'Test Person' }).click();
  const roles = page.getByRole('region', { name: 'Roles' });
  await roles.getByRole('button', { name: 'Add a role' }).click();
  await roles.getByLabel('Role').selectOption({ label: role });
  await roles.getByRole('button', { name: 'Add a role' }).click();
  await expect(roles.getByRole('listitem')).toHaveCount(2);
  await roles.getByRole('button', { name: 'Remove' }).first().click();
  await roles.getByRole('group').getByRole('button', { name: 'Remove' }).click();
  await expect(roles.getByRole('listitem')).toHaveCount(1);
  await expect(roles.getByRole('listitem')).toContainText(role);

  await page.getByRole('button', { name: 'Turn this account off' }).click();
  await page.getByRole('group').getByRole('button', { name: 'Turn this account off' }).click();
  await expect(page.getByText('Turned off')).toBeVisible();
  await page.getByRole('link', { name: 'Activity log' }).click();
  await expect(page.getByText('Account turned off').first()).toBeVisible();
});

for (const language of ['en', 'ar'] as const) {
  test(`every screen is accessible and fits in ${language}`, async ({ page, context }) => {
    await context.addCookies([{ name: 'lang', value: language, url: NETWORK }]);
    const check = async (path: string) => {
      await page.goto(`${NETWORK}${path}`);
      await expect(title(page)).toBeVisible();
      await expect(page.getByText(/Loading…|جارٍ التحميل…/)).toHaveCount(0);
      await expectAccessible(page);
      await expectNoSidewaysScroll(page);
    };
    for (const path of ['/login', '/forgot-password', '/set-password']) await check(path);
    await signIn(page, NETWORK, 'owner');
    await expect(page.getByRole('navigation')).toBeVisible();
    for (const path of [
      '/',
      '/timetable',
      '/announcements',
      '/classes',
      '/courses',
      '/courses/new',
      '/people',
      '/people/new',
      '/roles',
      '/roles/new?from=admin',
      '/branches',
      '/activity',
      '/security',
      '/settings',
      '/account',
    ]) {
      await check(path);
    }
    // The course with its lessons, first for its teachers and then as students see it.
    const course = page.getByRole('link', { name: 'Everyday English' });
    const lesson = page.getByRole('link', { name: 'Meeting someone new' });
    await page.goto(`${NETWORK}/courses`);
    await course.click();
    await expect(lesson).toBeVisible();
    const id = page.url().split('/').at(-1);
    await check(`/courses/${id}`);
    await lesson.click();
    await expect(page.locator('textarea')).toBeVisible();
    await check(`/lessons/${page.url().split('/').at(-1)}`);
    await check(`/learn/${id}`);
    await lesson.click();
    await expect(page.locator('.rich-text')).toBeVisible();
    await check(`/learn/lessons/${page.url().split('/').at(-1)}`);
    await page.goto(`${NETWORK}/people`);
    await page.locator('main li a').first().click();
    await expect(page.locator('dl')).toBeVisible();
    await expectAccessible(page);
    await expectNoSidewaysScroll(page);
  });
}

import { execSync } from 'node:child_process';
import { expect, type Page, test } from '@playwright/test';
import {
  appCode,
  expectAccessible,
  expectNoSidewaysScroll,
  PASSWORD,
  PLATFORM,
  siteOf,
  title,
  unique,
} from './support';

/** How to run the server's command line, and where the test mailbox is. */
const CLI = process.env.E2E_CLI ?? 'node --env-file=../../.env.development ../api/dist/cli/main.js';
const MAILBOX = process.env.E2E_MAILBOX ?? 'http://127.0.0.1:8025';

/** Creates a super admin from the command line and signs in, with two-factor login. */
async function signInAsSuperAdmin(page: Page): Promise<void> {
  const email = `${unique('admin')}@example.com`;
  const output = execSync(`${CLI} platform:invite --name "Test Admin" --email ${email}`);
  await page.goto(/http\S+/.exec(output.toString())![0]);
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Your password is saved.').getByRole('link').click();
  await page.locator('input[autocomplete=username]').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.locator('main').getByRole('button', { name: 'Sign in' }).click();

  // Nothing else opens before two-factor login is on.
  await expect(page.getByText('Administrators always need two-factor login')).toBeVisible();
  await page.goto(`${PLATFORM}/organizations`);
  await expect(title(page)).toHaveText('My account');
  await page.getByLabel('Current password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Set up' }).click();
  const secret = await page.locator('bdi.font-mono').textContent();
  await page.getByLabel('Six digits from the app').fill(appCode(secret!));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await page.getByRole('button', { name: 'I have saved the codes' }).click();
  await expect(page.getByText('Two-factor login is on.')).toBeVisible();
}

async function openSignup(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Settings' }).click();
  const signup = page.getByLabel('Let anyone open a new organization');
  await signup.check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
}

async function linkFromMail(email: string): Promise<string> {
  let link: string | undefined;
  await expect(async () => {
    const found = await fetch(
      `${MAILBOX}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    const { messages } = (await found.json()) as { messages: { ID: string }[] };
    const mail = await fetch(`${MAILBOX}/api/v1/message/${messages[0]!.ID}`);
    link = /http\S+/.exec(((await mail.json()) as { Text: string }).Text)?.[0];
    expect(link).toBeTruthy();
  }).toPass({ timeout: 20_000 });
  return link!;
}

test('a new tutor signs up and sees their own branded site', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const admin = await (await browser.newContext()).newPage();
  await signInAsSuperAdmin(admin);
  await openSignup(admin);

  // Sign up.
  const slug = unique('sunrise');
  const email = `${slug}@example.com`;
  await page.goto(PLATFORM);
  await page.getByLabel('Your name').fill('Kumari Silva');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Name of the organization').fill('Sunrise Maths');
  await expect(page.getByLabel('Address of the site')).toHaveValue('sunrise-maths');
  await page.getByLabel('Address of the site').fill(slug);
  await page.getByLabel('Currency').selectOption('LKR');
  await page.locator('main').getByRole('button', { name: 'Open your site' }).click();
  await expect(page.getByText(`A link is on its way to ${email}`)).toBeVisible();

  await page.goto(await linkFromMail(email));
  await expect(page).toHaveURL(/confirm$/);
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Open your site' }).click();
  await expect(title(page)).toHaveText('Your site is ready');
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Go to your site' }).click();

  // Sign in to the new site.
  await page.locator('input[autocomplete=username]').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.locator('main').getByRole('button', { name: 'Sign in' }).click();
  await expect(title(page)).toHaveText('Hello, Kumari Silva');
  await expect(page.getByRole('region', { name: 'Getting started' })).toBeVisible();
  await expectAccessible(page);

  // Brand it.
  await page.getByRole('link', { name: 'Add your logo' }).click();
  await page.getByLabel('Name of the organization').fill('Sunrise Institute');
  await page.getByLabel('Type of organization').selectOption({ label: 'Institute' });
  await page.getByLabel('Main colour').fill('#fde047');
  await page.getByLabel('தமிழ்').check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await expect(page.getByRole('banner')).toContainText('Sunrise Institute');
  await page.getByLabel('Choose a picture').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 40, height: 40 } }),
  });
  await expect(page.getByRole('img', { name: 'Logo' })).toBeVisible();
  await expectAccessible(page);

  // Add a region with a branch in it.
  await page.getByRole('link', { name: 'Branches' }).click();
  await page.getByRole('button', { name: 'Add a branch or region' }).click();
  await page.getByLabel('Kind').selectOption({ label: 'Region' });
  await page.getByLabel('Name', { exact: true }).fill('South');
  await page.getByRole('button', { name: 'Save' }).click();
  const south = page.getByRole('listitem').filter({ hasText: 'South' });
  await expect(south).toBeVisible();
  await page.getByRole('button', { name: 'Add a branch or region' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Galle');
  await page.getByLabel('Part of').selectOption({ label: 'South' });
  await page.getByLabel('Country').selectOption({ label: 'Sri Lanka' });
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Galle' })).toBeVisible();
  await south.getByRole('button', { name: 'Remove' }).click();
  await south.getByRole('group').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('alert')).toContainText('Move or remove the places below it');

  // Visitors see the brand.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(siteOf(slug));
  await expect(visitor).toHaveTitle('Sunrise Institute');
  await expect(visitor.getByText('Galle')).toBeVisible();
  const logo = visitor.getByRole('banner').locator('img');
  expect(await logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

  // A platform administrator closes the site, and opens it again.
  await admin.getByRole('link', { name: 'Organizations' }).click();
  await admin.getByLabel('Name or address').fill(slug);
  await admin.getByRole('button', { name: 'Search' }).click();
  await expect(admin.getByRole('link', { name: 'Sunrise Institute' })).toHaveCount(1);
  await admin.getByRole('link', { name: 'Sunrise Institute' }).click();
  await admin.getByLabel('Note').fill('Test');
  await admin.getByRole('button', { name: 'Suspend' }).click();
  await admin.getByRole('group').getByRole('button', { name: 'Suspend' }).click();
  await expect(admin.getByRole('button', { name: 'Open again' })).toBeVisible();
  // Other servers can remember the site for half a minute.
  await expect(async () => {
    await visitor.reload();
    await expect(title(visitor)).toHaveText('This site is closed for now', { timeout: 1000 });
  }).toPass({ timeout: 40_000 });
  await expectAccessible(visitor);
  await admin.getByRole('button', { name: 'Open again' }).click();
  await admin.getByRole('group').getByRole('button', { name: 'Open again' }).click();
  await expect(admin.getByRole('button', { name: 'Suspend' })).toBeVisible();
});

test('every platform screen is accessible and fits, in English and Arabic', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  const check = async (path: string) => {
    await page.goto(`${PLATFORM}${path}`);
    await expect(title(page)).toBeVisible();
    await expect(page.getByText(/Loading…|جارٍ التحميل…/)).toHaveCount(0);
    await expectAccessible(page);
    await expectNoSidewaysScroll(page);
  };
  await signInAsSuperAdmin(page);
  await openSignup(page);
  for (const lang of ['en', 'ar']) {
    await context.addCookies([{ name: 'lang', value: lang, url: PLATFORM }]);
    for (const path of ['/', '/organizations', '/organizations/new', '/admins']) await check(path);
    for (const path of ['/plans', '/activity', '/settings', '/account']) await check(path);
    await page.goto(`${PLATFORM}/organizations?search=brightpath`);
    await page.locator('main li a').click();
    await expect(page.locator('dl')).toHaveCount(3);
    await expectAccessible(page);
    await expectNoSidewaysScroll(page);
  }
  await page.locator('header button').click();
  for (const path of ['/', '/confirm', '/login']) await check(path);
});

test('an administrator adds an organization and another administrator', async ({ page }) => {
  await signInAsSuperAdmin(page);
  await page.getByRole('link', { name: 'Organizations' }).click();
  await page.getByRole('link', { name: 'Add an organization' }).click();
  const slug = unique('org');
  await page.getByLabel('Name of the owner').fill('Owner');
  await page.getByLabel('Email address of the owner').fill(`${slug}@example.com`);
  await page.getByLabel('Name of the organization').fill('New Institute');
  await page.getByLabel('Currency').selectOption('LKR');
  const submit = page.getByRole('button', { name: 'Add an organization' });
  await page.getByLabel('Address of the site').fill('admin');
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('This address is not available');
  await page.getByLabel('Address of the site').fill(slug);
  await submit.click();
  await expect(title(page)).toHaveText('New Institute is added');

  // Sell it a plan.
  const plan = unique('Starter');
  await page.getByRole('link', { name: 'Plans' }).click();
  await page.getByLabel('Name', { exact: true }).fill(plan);
  await page.getByLabel('Currency').selectOption('LKR');
  await page.getByLabel('Price (LKR)').fill('4500');
  await page.getByLabel('Most people').fill('50');
  await page.getByRole('button', { name: 'Add a plan' }).click();
  await expect(page.getByRole('main')).toContainText(plan);
  await page.goto(`${PLATFORM}/organizations?search=${slug}`);
  await page.getByRole('link', { name: 'New Institute' }).click();
  const card = page.getByRole('region', { name: 'Plan', exact: true });
  await card.getByLabel('Plan', { exact: true }).selectOption({ label: plan });
  await card.getByLabel('Paid until').fill('2099-12-31');
  await card.getByLabel('Amount received').fill('4500');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByRole('list')).toContainText('LKR 4,500.00');
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);

  // Only a suspended organization can be deleted, and it can be kept after all.
  const deletion = page.getByRole('region', { name: 'Delete the organization' });
  await expect(deletion).toBeHidden();
  await page.getByRole('button', { name: 'Suspend' }).click();
  await page.getByRole('button', { name: 'Suspend' }).click();
  await deletion.getByLabel('Type the name').fill('New Institute');
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  await deletion.getByRole('button', { name: 'Delete the organization' }).click();
  await expect(page.getByText('Will be deleted')).toBeVisible();
  await deletion.getByRole('button', { name: 'Cancel the deletion' }).click();
  await deletion.getByRole('button', { name: 'Cancel the deletion' }).click();
  await expect(page.getByText('Will be deleted')).toBeHidden();

  await page.getByRole('link', { name: 'Administrators' }).click();
  await page.getByLabel('Full name').fill('Second Admin');
  await page.getByLabel('Email address').fill(`${unique('second')}@example.com`);
  await page.getByRole('button', { name: 'Add an administrator' }).click();
  await expect(page.getByLabel('One-time link')).toHaveValue(/set-password#/);
});

test('an address without a site says so', async ({ page }) => {
  await page.goto(siteOf('nobody-here'));
  await expect(title(page)).toHaveText('There is no site at this address');
  await expectAccessible(page);
});

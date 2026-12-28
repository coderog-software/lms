import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const PORT = process.env.E2E_PORT ?? '3000';
const TUTOR = `http://nimali.localhost:${PORT}`;
const NETWORK = `http://brightpath.localhost:${PORT}`;

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => ({ id, nodes: nodes.map((n) => n.html) }))).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page) {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(extra).toBe(0);
}

test('each address shows its own organization', async ({ page }) => {
  await page.goto(TUTOR);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Welcome to Nimali Maths Classes',
  );
  // A solo tutor never sees branches.
  await expect(page.getByText('Our branches')).toHaveCount(0);

  await page.goto(NETWORK);
  await expect(page).toHaveTitle('BrightPath International');
  await expect(page.getByRole('listitem')).toHaveCount(4);
  await expect(page.getByRole('listitem').filter({ hasText: 'Melbourne' })).toContainText(
    'Australia',
  );
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
});

test('switches to Arabic, right to left, and remembers it', async ({ page }) => {
  await page.goto(NETWORK);
  await page.getByLabel('Language').selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('فروعنا');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('مرحبًا');
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
});

test('offers a retry when the network fails', async ({ page }) => {
  await page.route('**/site/branches', (route) => route.abort());
  await page.goto(NETWORK);
  await expect(page.getByText('This list could not be loaded.')).toBeVisible();
  await page.unroute('**/site/branches');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(4);
});

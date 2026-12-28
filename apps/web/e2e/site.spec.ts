import { expect, test } from '@playwright/test';
import { expectAccessible, expectNoSidewaysScroll, NETWORK, TUTOR } from './support';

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

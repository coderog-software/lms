import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const PORT = process.env.E2E_PORT ?? '3000';
export const TUTOR = `http://nimali.localhost:${PORT}`;
export const NETWORK = `http://brightpath.localhost:${PORT}`;
/** The value of DEMO_PASSWORD when the demo data was created. */
export const PASSWORD = process.env.DEMO_PASSWORD ?? 'correct horse battery';

export async function signIn(page: Page, site: string, name: string, password = PASSWORD) {
  await page.goto(`${site}/login`);
  await page.locator('input[autocomplete=username]').fill(name);
  await page.locator('input[type=password]').fill(password);
  await page.locator('main button[type=submit]').click();
}

export async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => ({ id, nodes: nodes.map((n) => n.html) }))).toEqual([]);
}

export async function expectNoSidewaysScroll(page: Page) {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(extra).toBe(0);
}

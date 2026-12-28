import { createHmac } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const PORT = process.env.E2E_PORT ?? '3000';
export const PLATFORM = `http://localhost:${PORT}`;
export const siteOf = (slug: string) => `http://${slug}.localhost:${PORT}`;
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

/** Waits until it is done. Opening another page sooner could find the person still signed in. */
export async function signOut(page: Page) {
  const button = page.getByRole('button', { name: 'Sign out' });
  await button.click();
  await expect(button).toHaveCount(0);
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

export const unique = (name: string) =>
  `${name}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
export const title = (page: Page) => page.getByRole('heading', { level: 1 });

/** The six digits an authenticator app would show now. */
export function appCode(secret: string): string {
  const bits = [...secret.replace(/\s/g, '')]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', key).update(step).digest();
  const value = digest.readUInt32BE(digest.readUInt8(19) & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}

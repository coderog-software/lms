import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { NETWORK, signIn, TUTOR } from './support';

/** /classes/0199…/ and /classes/0198… are the same kind of page. One of each is enough. */
const kind = (path: string) =>
  path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').replace(/[?#].*/, '');

async function problems(page: Page): Promise<string[]> {
  const found: string[] = [];
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: { 'target-size': { enabled: true } } })
    .analyze();
  for (const { id, nodes } of violations) {
    found.push(...nodes.slice(0, 3).map(({ html }) => `${id}: ${html.slice(0, 200)}`));
  }
  const headings = await page.getByRole('heading', { level: 1 }).count();
  if (headings !== 1) found.push(`${headings} main headings`);
  // The width of a small phone, and of a normal screen enlarged to 400%.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 640 });
  const wide = await page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth - clientWidth;
  });
  if (wide > 0) found.push(`${wide}px too wide for a small screen`);
  await page.setViewportSize(size);
  return found;
}

test.describe.configure({ mode: 'parallel' });
// Both sizes are looked at in one go.
test.skip(({ isMobile }) => isMobile);

/** Follows every link like a visitor, and opens one page of each kind. */
for (const [site, role, language, pages] of [
  [NETWORK, 'owner', 'ar', 45],
  [TUTOR, 'owner', 'ta', 45],
  [NETWORK, 'teacher', 'si', 18],
  [TUTOR, 'student', 'ta', 11],
  [NETWORK, 'parent', 'en', 9],
] as const) {
  test(`every page works for everyone: ${role}, ${language}`, async ({ page }) => {
    test.setTimeout(150_000);
    // A stand-in for videos, so that the test needs nothing from the internet.
    await page.route(/^https:/, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<html lang="en"><title>Video</title><main><h1>Video</h1></main></html>',
      }),
    );
    await page.goto(site);
    await page.getByRole('combobox').first().selectOption(language);
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await signIn(page, site, role);
    await expect(page).not.toHaveURL(/login/);

    const waiting = ['/'];
    const seen = new Set(waiting);
    const found: Record<string, string[]> = {};
    for (let path = waiting.shift(); path; path = waiting.shift()) {
      await page.goto(site + path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.locator('[aria-busy=true]')).toHaveCount(0);
      const here = await problems(page);
      if (here.length > 0) found[path] = here;
      const links = await page
        .locator('a[href^="/"]:not([download])')
        .evaluateAll((all) => all.map((link) => link.getAttribute('href')!));
      for (const link of links) {
        if (seen.has(kind(link)) || link.startsWith('/api/')) continue;
        seen.add(kind(link));
        waiting.push(link);
      }
    }
    // Fewer means that links were missed, not that everything is fine.
    expect(seen.size).toBeGreaterThanOrEqual(pages);
    expect(found).toEqual({});
  });
}

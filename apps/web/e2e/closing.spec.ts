import { execFileSync, execSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import {
  expectAccessible,
  expectNoSidewaysScroll,
  PASSWORD,
  signIn,
  siteOf,
  unique,
} from './support';

const CLI = process.env.E2E_CLI ?? 'node --env-file=../../.env.development ../api/dist/cli/main.js';

test('an owner takes all data out, plans the deletion and changes their mind', async ({ page }) => {
  const slug = unique('leaving').toLowerCase();
  const site = siteOf(slug);
  execSync(`${CLI} tenant:create --slug ${slug} --name "Leaving School" --locales en,ar`);
  const invited = execSync(
    `${CLI} owner:invite --slug ${slug} --name "Last Owner" --username owner`,
  ).toString();
  await page.goto(/http\S+/.exec(invited)![0]);
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Your password is saved.')).toBeVisible();
  await signIn(page, site, 'owner');
  await expect(page.getByRole('heading', { name: 'Hello, Last Owner' })).toBeVisible();
  await page.goto(`${site}/settings`);

  const take = page.getByRole('region', { name: 'Download all data' });
  await take.getByLabel('Current password').fill('not this one');
  await take.getByRole('button', { name: 'Download' }).click();
  await expect(take.getByText('The current password is not correct.')).toBeVisible();
  await take.getByLabel('Current password').fill(PASSWORD);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    take.getByRole('button', { name: 'Download' }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(new RegExp(`^${slug}-\\d{4}-\\d\\d-\\d\\d\\.zip$`));
  const people = execFileSync('unzip', ['-p', await file.path(), 'data/users.json']).toString();
  expect(JSON.parse(people)).toMatchObject([{ display_name: 'Last Owner' }]);

  const remove = page.getByRole('region', { name: 'Delete the organization' });
  await remove.getByLabel('Type the name').fill('Leaving');
  await remove.getByLabel('Current password').fill(PASSWORD);
  await remove.getByRole('button', { name: 'Delete the organization' }).click();
  await expect(remove.getByText('This is not the name of the organization.')).toBeVisible();
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  await remove.getByLabel('Type the name').fill('Leaving School');
  await remove.getByRole('button', { name: 'Delete the organization' }).click();
  await expect(remove.getByText('This organization will be deleted')).toBeVisible();
  await expectAccessible(page);

  // Everyone who runs the organization sees it at once.
  await page.goto(site);
  await expect(page.getByText('This organization will be deleted')).toBeVisible();
  await expectAccessible(page);
  await page.goto(`${site}/settings`);
  await remove.getByRole('button', { name: 'Cancel the deletion' }).click();
  await remove.getByRole('button', { name: 'Cancel the deletion' }).click();
  await expect(remove.getByLabel('Type the name')).toBeVisible();
});

import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  expectAccessible,
  expectNoSidewaysScroll,
  NETWORK,
  signIn,
  title,
  TUTOR,
  unique,
} from './support';

const signOut = (page: Page) => page.getByRole('button', { name: 'Sign out' }).click();
const menu = (page: Page, name: string) =>
  page.getByRole('navigation').getByRole('link', { name }).click();

/** Opens a class of a demo course, through the screens. */
async function newClass(page: Page, course: string, name: string, fill: () => Promise<void>) {
  await menu(page, 'Courses');
  await page.getByRole('link', { name: course }).click();
  await page.getByRole('link', { name: 'Open a class' }).click();
  await expect(title(page)).toHaveText('Open a class');
  await page.getByLabel('Name of the class').fill(name);
  await fill();
  await page.getByRole('button', { name: 'Open a class' }).click();
  await expect(title(page)).toHaveText(name);
  await page.getByRole('button', { name: 'Add students' }).click();
}

async function inZone(browser: Browser, timezoneId: string, user: string): Promise<Page> {
  const page = await (await browser.newContext({ timezoneId, locale: 'en-GB' })).newPage();
  await signIn(page, NETWORK, user);
  await expect(page.getByRole('navigation')).toBeVisible();
  return page;
}

test('a weekly class shows each person the right local time', async ({ page, browser }) => {
  const name = unique('Zones');
  await signIn(page, NETWORK, 'owner');
  await newClass(page, 'Everyday English', name, async () => {
    // In March 2027 Melbourne and London both change their clocks, on different days.
    await page.getByLabel('First day').fill('2027-03-01');
    await page.getByLabel('Last day').fill('2027-04-30');
    await page.getByLabel('Time zone').selectOption('Australia/Melbourne');
    const slot = page.getByRole('group', { name: 'Weekly time 1', exact: true });
    await slot.getByLabel('Day').selectOption('Tuesday');
    await slot.getByLabel('Start').fill('18:00');
    await slot.getByLabel('Minutes').fill('90');
    await expectAccessible(page);
    await expectNoSidewaysScroll(page);
  });
  const add = page.getByRole('button', { name: /^Add .*/ }).last();
  await expect(add).toBeVisible();
  await page.getByLabel('Name, email or username').fill('student');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: /^Add (?!students|teachers|a )/ }).click();
  await expect(page.getByText('Present 0, late 0, absent 0, excused 0')).toBeVisible();
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);

  for (const [zone, city, expected] of [
    ['Europe/London', 'London', ['7:00', '8:00', '9:00']],
    ['Asia/Colombo', 'Colombo', ['12:30', '12:30', '1:30']],
  ] as const) {
    const student = await inZone(browser, zone, 'student');
    for (const [week, time] of [
      ['2027-03-22', expected[0]],
      ['2027-03-29', expected[1]],
      ['2027-04-05', expected[2]],
    ] as const) {
      await student.goto(`${NETWORK}/timetable?week=${week}`);
      await expect(student.getByText(`Times are in your time zone: ${city}.`)).toBeVisible();
      const lesson = student.getByRole('listitem').filter({ hasText: name });
      await expect(lesson).toHaveCount(1);
      await expect(lesson).toContainText(new RegExp(`^${time}`));
      await expect(lesson).toContainText(/6:00.*7:30.*PM in Melbourne/);
    }
    await student.context().close();
  }
  const teacher = await inZone(browser, 'Australia/Melbourne', 'owner');
  await teacher.goto(`${NETWORK}/timetable?week=2027-04-05`);
  const lesson = teacher.getByRole('listitem').filter({ hasText: name });
  await expect(lesson).toContainText(/^6:00/);
  await expect(lesson).not.toContainText('in Melbourne');
  await teacher.context().close();
});

test('a tutor holds a class, takes attendance, and the parent sees it', async ({ page }) => {
  const name = unique('Group');
  await signIn(page, TUTOR, 'owner');
  await newClass(page, 'Grade 10 Mathematics', name, async () => {
    await page.getByLabel('Online meeting').selectOption('Link from Zoom, Google Meet or Teams');
    await page.getByLabel('Link to the meeting').fill('https://zoom.example.com/j/123');
  });
  await page.getByRole('button', { name: 'Add Tharushi Fernando' }).click();
  await expect(page.getByText('Present 0, late 0')).toBeVisible();

  // Cancel the next session of the week, with a reason.
  const upcoming = page.getByRole('region', { name: 'Next sessions' });
  await upcoming.getByRole('link', { name }).first().click();
  await expect(page.getByText('You can take attendance from one hour before')).toBeVisible();
  await page.getByLabel('Reason, shown to students').fill('Public holiday');
  await page.getByRole('button', { name: 'Cancel this session' }).click();
  await page.getByRole('button', { name: 'Cancel this session' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: `Back to ${name}` }).click();

  // One more session, right now.
  await page.getByRole('button', { name: 'Add a session' }).click();
  const now = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Colombo',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
  await page.getByRole('region', { name: 'Next sessions' }).getByLabel('Start').fill(now);
  await page.getByRole('button', { name: 'Add a session' }).click();
  await expect(page.getByRole('link', { name: 'Join the meeting' })).toBeVisible();
  await page.getByRole('radio', { name: 'Late' }).check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Change this session' })).toHaveCount(0);
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);

  await page.getByRole('link', { name: `Back to ${name}` }).click();
  await expect(page.getByText('Present 0, late 1')).toBeVisible();
  await page.getByRole('button', { name: 'Write an announcement' }).click();
  const news = unique('Bring a ruler');
  await page.getByRole('region', { name: 'Announcements' }).getByLabel('Title').fill(news);
  await page.getByLabel('Message').fill('For **angles**.');
  await page.getByRole('button', { name: 'Publish announcement' }).click();
  await expect(page.getByRole('heading', { name: news })).toBeVisible();
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  await signOut(page);

  await signIn(page, TUTOR, 'student');
  await expect(page.getByRole('link', { name: news })).toBeVisible();
  await expectAccessible(page);
  await menu(page, 'Timetable');
  const today = page.getByRole('listitem').filter({ hasText: name }).filter({ hasText: 'Late' });
  await expect(today).toHaveCount(1);
  const join = today.getByRole('link', { name: 'Join the meeting' });
  const answer = page.context().waitForEvent('response', (r) => r.url().endsWith('/meeting'));
  await join.click();
  expect((await answer).status()).toBe(302);
  expect((await answer).headers().location).toBe('https://zoom.example.com/j/123');
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  await menu(page, 'Announcements');
  await expect(page.getByRole('listitem').filter({ hasText: news })).toContainText('For angles.');
  await signOut(page);

  await signIn(page, TUTOR, 'parent');
  const group = page.getByRole('listitem').filter({ hasText: name });
  await expect(group.filter({ hasText: 'Present 0, late 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Join the meeting' })).toHaveCount(0);
  await expectAccessible(page);
  await menu(page, 'Timetable');
  await page.getByLabel('Whose timetable').selectOption('Tharushi Fernando');
  await expect(group.filter({ hasText: 'Attendance: Late' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Join the meeting' })).toHaveCount(0);
});

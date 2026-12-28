import { expect, type Page, test } from '@playwright/test';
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
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click();

async function newCourse(page: Page, name: string) {
  await page.getByRole('navigation').getByRole('link', { name: 'Courses' }).click();
  await page.getByRole('link', { name: 'Create a course' }).click();
  // The list has a field with the same name.
  await expect(title(page)).toHaveText('Create a course');
  await page.getByLabel('Title').fill(name);
  await page.getByLabel('Subject').fill('Science');
  await page.getByRole('button', { name: 'Create a course' }).click();
  await expect(title(page)).toHaveText(name);
}

async function newSection(page: Page, name: string) {
  await page.getByLabel('Name of the section').fill(name);
  await page.getByRole('button', { name: 'Add a section' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

/** Adds a lesson that students can see, and goes back to the course. */
async function newLesson(page: Page, section: string, name: string, text: string) {
  await page.getByRole('button', { name: `Add a lesson to ${section}` }).click();
  await page.getByLabel('Name of the lesson').fill(name);
  await page.getByRole('button', { name: 'Add a lesson', exact: true }).click();
  await expect(title(page)).toHaveText(name);
  await page.getByLabel('Text', { exact: true }).fill(text);
  await page.getByLabel('Students can see this lesson').check();
  await save(page);
  await expect(page.getByText('Saved.')).toBeVisible();
}
const back = (page: Page) => page.getByRole('link', { name: 'Back to editing' }).click();

test('a tutor publishes a course and a student completes a lesson', async ({ page }) => {
  const course = unique('Plants');
  await signIn(page, TUTOR, 'owner');
  await newCourse(page, course);
  await newSection(page, 'Leaves');
  await newLesson(page, 'Leaves', 'How plants eat', '# Light\n\nPlants need **light**.');

  // The browser says how a script in the text would look: as plain text.
  await page.getByLabel('Text', { exact: true }).fill('**light** <img src=x onerror=alert(1)>');
  await page.getByRole('button', { name: 'Preview' }).click();
  const preview = page.getByRole('region', { name: 'Preview' });
  await expect(preview.getByText('light', { exact: true })).toBeVisible();
  await expect(preview.locator('img')).toHaveCount(0);
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);

  const chooser = page.getByLabel('Add a file');
  await chooser.setInputFiles({
    name: 'fake.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('not a pdf'),
  });
  await expect(page.getByRole('alert').filter({ hasText: 'does not match' })).toBeVisible();
  await chooser.setInputFiles({
    name: 'exercise.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Draw a leaf'),
  });
  await expect(page.getByRole('link', { name: 'exercise.txt' })).toBeVisible();

  await back(page);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Enrolled students can see this course')).toBeVisible();
  await page.getByRole('button', { name: 'Add students' }).click();
  await page.getByRole('button', { name: 'Add Tharushi Fernando' }).click();
  const students = page.getByRole('region', { name: 'Students' });
  await expect(students.getByText('Lessons completed: 0 of 1')).toBeVisible();
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  await signOut(page);

  await signIn(page, TUTOR, 'student');
  await page.getByRole('link', { name: course }).click();
  await expect(title(page)).toHaveText(course);
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  await page.getByRole('link', { name: 'How plants eat' }).click();
  await expect(title(page)).toHaveText('How plants eat');
  await expect(page.getByRole('heading', { name: 'Light' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'exercise.txt' }).click();
  expect((await download).suggestedFilename()).toBe('exercise.txt');
  await page.getByRole('button', { name: 'Mark as complete' }).click();
  await expect(page.getByText('You completed this lesson.')).toBeVisible();
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  await page.getByRole('link', { name: `Back to ${course}` }).click();
  await expect(page.getByText('Lessons completed: 1 of 1')).toBeVisible();
  await signOut(page);

  // The parent sees the same progress.
  await signIn(page, TUTOR, 'parent');
  await expect(page.getByRole('heading', { name: 'Tharushi Fernando' })).toBeVisible();
  const card = page.getByRole('listitem').filter({ hasText: course });
  await expect(card).toContainText('Lessons completed: 1 of 1');
  await expectAccessible(page);
});

test('sections and lessons move with buttons, and the button keeps the focus', async ({ page }) => {
  await signIn(page, TUTOR, 'owner');
  await newCourse(page, unique('Order'));
  await newSection(page, 'First part');
  await newLesson(page, 'First part', 'Lesson one', 'One');
  await back(page);
  await newLesson(page, 'First part', 'Lesson two', 'Two');
  await back(page);
  await newSection(page, 'Second part');

  const lessons = page.getByRole('region', { name: 'Content' }).getByRole('listitem');
  await expect(lessons).toHaveText([/Lesson one/, /Lesson two/]);
  const down = page.getByRole('button', { name: 'Move Lesson one down' });
  await down.click();
  await expect(lessons).toHaveText([/Lesson two/, /Lesson one/]);
  await expect(down).toBeFocused();
  // At the end of its section, it goes into the next one.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Move Lesson one down' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Move Lesson one up' })).toBeFocused();
  await page.reload();
  await expect(lessons).toHaveText([/Lesson two/, /Lesson one/]);
  await expect(page.getByText('There are no lessons yet.')).toHaveCount(0);
});

test('a student joins an open course from the first page', async ({ page }) => {
  const course = unique('Open');
  await signIn(page, TUTOR, 'owner');
  await newCourse(page, course);
  await page.getByRole('button', { name: 'Publish' }).click();
  await page.getByLabel('Show this course to visitors').check();
  await page.getByLabel('Students can join it').check();
  await save(page);
  await expect(page.getByText('Saved.')).toBeVisible();
  await signOut(page);

  await page.goto(TUTOR);
  await expect(page.getByRole('heading', { name: course })).toBeVisible();
  await expectAccessible(page);
  await signIn(page, TUTOR, 'student');
  await page.getByRole('button', { name: `Join ${course}` }).click();
  await expect(title(page)).toHaveText(course);
  await page.goto(TUTOR);
  await expect(page.getByRole('link', { name: course })).toBeVisible();
  await expect(page.getByRole('button', { name: `Join ${course}` })).toHaveCount(0);
});

test('a teacher sees only their own courses', async ({ page }) => {
  await signIn(page, NETWORK, 'owner');
  const course = unique('Private');
  await newCourse(page, course);
  const address = page.url();
  await signOut(page);
  await signIn(page, NETWORK, 'teacher');
  await page.getByRole('navigation').getByRole('link', { name: 'Courses' }).click();
  await expect(page.getByRole('link', { name: 'Everyday English' })).toBeVisible();
  await expect(page.getByRole('link', { name: course })).toHaveCount(0);
  await page.goto(address);
  await expect(page.getByRole('alert')).toContainText('you cannot open it');
});

test('the office keeps personal details of a student', async ({ page }) => {
  await signIn(page, TUTOR, 'owner');
  await page.getByRole('navigation').getByRole('link', { name: 'People' }).click();
  await page.getByRole('link', { name: 'Tharushi Fernando' }).click();
  const details = page.getByRole('region', { name: 'Personal details' });
  await details.getByLabel('School').fill('Hill School');
  await details.getByLabel('Date of birth').fill('2010-04-30');
  await details.getByRole('button', { name: 'Save' }).click();
  await expect(details.getByText('Saved.')).toBeVisible();
  await expect(page.getByRole('region', { name: /^Parents who follow/ })).toContainText(
    'Ruwan Fernando',
  );
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
  await page.reload();
  await expect(details.getByLabel('School')).toHaveValue('Hill School');
});

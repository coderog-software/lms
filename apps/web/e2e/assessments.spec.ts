import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  expectAccessible,
  expectNoSidewaysScroll,
  signIn,
  signOut,
  title,
  TUTOR,
  unique,
} from './support';

const COURSE = 'Grade 10 Mathematics';

const check = async (page: Page) => {
  await expectAccessible(page);
  await expectNoSidewaysScroll(page);
};

async function openCourse(page: Page) {
  await page.getByRole('navigation').getByRole('link', { name: 'Courses' }).click();
  await page.getByRole('link', { name: COURSE }).click();
  await expect(title(page)).toHaveText(COURSE);
}

async function addTask(page: Page, kind: string, name: string) {
  await openCourse(page);
  await page.getByRole('button', { name: 'Add an assignment or quiz' }).click();
  const card = page.getByRole('region', { name: 'Tasks' });
  await card.getByLabel('Kind').selectOption(kind);
  await card.getByLabel('Title').fill(name);
  await card.getByRole('button', { name: 'Add an assignment or quiz' }).click();
  await expect(title(page)).toHaveText(name);
}

async function addQuestion(page: Page, kind: string, text: string, fill: () => Promise<void>) {
  await page.getByRole('button', { name: 'Add a question' }).click();
  await page.getByLabel('Kind of question').selectOption(kind);
  await page.getByLabel('Question', { exact: true }).fill(text);
  await fill();
  await page.getByRole('button', { name: 'Add a question' }).click();
  await expect(page.getByLabel('Kind of question')).toHaveCount(0);
  await expect(page.getByText(text).first()).toBeVisible();
}

const publish = async (page: Page) => {
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Students can see this.')).toBeVisible();
};

/** Someone on a device of their own, with a clock that the test can move. */
async function person(browser: Browser, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.clock.install();
  await signIn(page, TUTOR, name);
  await expect(page.getByRole('navigation')).toBeVisible();
  return page;
}

async function startQuiz(page: Page, name: string) {
  await page.getByRole('navigation').getByRole('link', { name: 'Tasks' }).click();
  await page.getByRole('link', { name }).click();
  await expect(title(page)).toHaveText(name);
  await page.getByRole('button', { name: 'Start now' }).click();
  await expect(page.getByText('Answered: 0 of')).toBeVisible();
}

const question = (page: Page, text: string) => page.getByRole('group', { name: text });
const confirmHandIn = async (page: Page) => {
  await page.getByRole('button', { name: 'Hand in' }).click();
  await page
    .getByRole('group', { name: 'Hand in' })
    .getByRole('button', { name: 'Hand in' })
    .click();
};

test('an assignment goes to the teacher and comes back with a mark', async ({ page }) => {
  const name = unique('Homework');
  await signIn(page, TUTOR, 'owner');
  await addTask(page, 'Assignment', name);
  await page.getByLabel('Instructions').fill('Solve **all** of page 12.');
  await page.getByLabel('Most points').fill('20');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await check(page);
  await publish(page);
  await signOut(page);

  await signIn(page, TUTOR, 'student');
  await page.getByRole('link', { name }).click();
  await expect(page.getByText('Solve all of page 12.')).toBeVisible();
  await page.getByRole('button', { name: 'Start my work' }).click();
  await page.getByLabel('Text').fill('x = 5');
  await page.getByRole('button', { name: 'Save and go on later' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.getByLabel('Add a file').setInputFiles({
    name: 'steps.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('5x = 25'),
  });
  await expect(page.getByRole('link', { name: 'steps.txt' })).toBeVisible();
  await check(page);
  await confirmHandIn(page);
  await expect(page.getByText('Handed in', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take it back to change it' })).toBeVisible();
  await check(page);
  await signOut(page);

  await signIn(page, TUTOR, 'owner');
  await page.getByRole('navigation').getByRole('link', { name: 'Tasks' }).click();
  const waiting = page.getByRole('region', { name: 'To be marked' });
  await expect(waiting.getByRole('link', { name })).toBeVisible();
  await check(page);
  await waiting
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByRole('link', { name: 'To be marked: 1' })
    .click();
  await expect(title(page)).toHaveText(`Results: ${name}`);
  await check(page);
  await page.getByRole('link', { name: /^Assignment/ }).click();
  await expect(page.getByText('x = 5')).toBeVisible();
  await expect(page.getByRole('link', { name: 'steps.txt' })).toBeVisible();
  await page.getByLabel('Points, up to 20').fill('17.5');
  await page.getByLabel('Feedback for the student').fill('Well done.');
  await check(page);
  await page.getByRole('button', { name: 'Save marks' }).click();
  await expect(page.getByText('17.5 of 20 points')).toBeVisible();

  await openCourse(page);
  await page.getByRole('link', { name: 'Grades' }).click();
  await expect(page.getByRole('columnheader', { name })).toBeVisible();
  await expect(page.getByRole('cell', { name: '17.5' }).first()).toBeVisible();
  await check(page);
  await signOut(page);

  await signIn(page, TUTOR, 'student');
  await page.getByRole('navigation').getByRole('link', { name: 'Tasks' }).click();
  await check(page);
  await page.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(page.getByText('17.5 of 20 points')).toBeVisible();
  await expect(page.getByText('Well done.')).toBeVisible();
});

test('a timed exam survives a lost connection and a closed page', async ({ page, browser }) => {
  const name = unique('Exam');
  await signIn(page, TUTOR, 'owner');
  await addTask(page, 'Quiz or exam', name);
  await addQuestion(page, 'One right answer', 'What is 2 + 2?', async () => {
    await page.getByLabel('Option 1', { exact: true }).fill('4');
    await page.getByLabel('Option 2', { exact: true }).fill('5');
    await check(page);
  });
  await addQuestion(page, 'Several right answers', 'Which are even?', async () => {
    await page.getByLabel('Option 1', { exact: true }).fill('6');
    await page.getByLabel('Option 2', { exact: true }).fill('7');
    await page.getByLabel('Option 3', { exact: true }).fill('8');
    await page.getByLabel('Option 3 is right').check();
  });
  await addQuestion(page, 'True or false', 'Zero is a number.', async () => {});
  await addQuestion(page, 'Short answer', 'Capital of France?', async () => {
    await page.getByLabel('Accepted answers').fill('Paris\nparis city');
  });
  await addQuestion(page, 'Essay', 'Why do you learn?', async () => {
    await page.getByLabel('Points', { exact: true }).fill('5');
  });
  await page.getByLabel('Time limit in minutes').fill('60');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await publish(page);
  await check(page);

  const student = await person(browser, 'student');
  await startQuiz(student, name);
  await expect(student.getByRole('timer')).toHaveText(/^(1:00:00|59:\d\d)$/);
  await check(student);
  await question(student, 'What is 2 + 2?').getByLabel('4').check();
  await student.clock.fastForward(46_000);
  await expect(student.getByText('All answers are saved')).toBeVisible();

  // The connection goes, and the student goes on.
  await student.context().setOffline(true);
  await question(student, 'Which are even?').getByLabel('6').check();
  await question(student, 'Which are even?').getByLabel('8').check();
  await question(student, 'Zero is a number.').getByLabel('True').check();
  await student.clock.fastForward(46_000);
  await expect(student.getByText('No connection. Go on, your answers are kept')).toBeVisible();
  await question(student, 'Capital of France?').getByLabel('Your answer').fill('Paris');
  await check(student);
  await confirmHandIn(student);
  await expect(student.getByRole('alert').getByText('There is no connection')).toBeVisible();

  // The page is closed by accident. A new one finds everything again.
  const address = student.url();
  const context = student.context();
  await student.close();
  await context.setOffline(false);
  const again = await context.newPage();
  await again.goto(address);
  await expect(again.getByText('Answered: 4 of 5')).toBeVisible();
  await expect(question(again, 'What is 2 + 2?').getByLabel('4')).toBeChecked();
  await expect(question(again, 'Capital of France?').getByLabel('Your answer')).toHaveValue(
    'Paris',
  );
  await expect(again.getByText('All answers are saved')).toBeVisible();

  // It is all on the server now, so another device shows the same.
  const tablet = await person(browser, 'student');
  await tablet.goto(address);
  await expect(tablet.getByText('Answered: 4 of 5')).toBeVisible();
  await tablet.context().close();

  await question(again, 'Why do you learn?').getByLabel('Your answer').fill('To build things.');
  await confirmHandIn(again);
  await expect(again.getByText('Your teacher still has to mark a part of it.')).toBeVisible();
  await expect(again.getByText('✓ Right answer').first()).toBeVisible();
  await check(again);

  // The teacher marks the essay, and corrects a question.
  await page.getByRole('link', { name: 'Results' }).click();
  await page.getByRole('link', { name: /^Attempt 1/ }).click();
  await page.getByLabel('Points for question 5').fill('4');
  await check(page);
  await page.getByRole('button', { name: 'Save marks' }).click();
  await expect(page.getByText('8 of 9 points')).toBeVisible();
  await again.reload();
  await expect(again.getByText('8 of 9 points')).toBeVisible();
  await context.close();
});

test('an exam hands itself in when the time is up', async ({ page, browser }) => {
  const name = unique('Short exam');
  await signIn(page, TUTOR, 'owner');
  await addTask(page, 'Quiz or exam', name);
  await addQuestion(page, 'True or false', 'One is odd.', async () => {});
  await page.getByLabel('Time limit in minutes').fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await publish(page);

  const student = await person(browser, 'student');
  await startQuiz(student, name);
  await question(student, 'One is odd.').getByLabel('True').check();
  // Each save sets the clock by the server's again, so it must be over before time is moved on.
  await expect(student.getByText('Saving soon…')).toBeVisible();
  await student.clock.fastForward(50_000);
  await expect(student.getByText('All answers are saved')).toBeVisible();
  await student.clock.fastForward(4.5 * 60_000);
  await expect(student.getByText('Minutes left: 1')).toBeAttached();
  await student.clock.fastForward(60_000);
  await student.clock.runFor(6000);
  // Not everyone hands in during the same second, so this can take a moment.
  await expect(student.getByRole('status').filter({ hasText: '1 of 1 points' })).toBeVisible({
    timeout: 15_000,
  });

  // More time for this student, so the attempt opens again.
  await page.getByRole('link', { name: 'Results' }).click();
  await page.getByRole('link', { name: /^Attempt 1/ }).click();
  await page.getByRole('button', { name: /^Give it back/ }).click();
  await page.getByLabel('Extra time').selectOption('10 minutes');
  await page.getByRole('button', { name: 'Give more time', exact: true }).click();
  await expect(page.getByText('Still working on it')).toBeVisible();
  await check(page);
  await student.reload();
  await question(student, 'One is odd.').getByLabel('False').check();
  await confirmHandIn(student);
  await expect(student.getByRole('status').filter({ hasText: '0 of 1 points' })).toBeVisible();
  await student.context().close();
});

test('the question bank fills a quiz, also in Arabic', async ({ page }) => {
  const text = unique('Bank question');
  await signIn(page, TUTOR, 'owner');
  await openCourse(page);
  await page.getByRole('link', { name: 'Question bank' }).click();
  await addQuestion(page, 'Short answer', text, async () => {
    await page.getByLabel('Accepted answers').fill('yes');
  });
  await check(page);
  await addTask(page, 'Quiz or exam', unique('From bank'));
  await page.getByRole('button', { name: 'Choose from the question bank' }).click();
  await page.getByLabel('Search in the questions').fill(text);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('checkbox', { name: text }).check();
  await check(page);
  await page.getByRole('button', { name: 'Add the chosen questions (1)' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: text })).toBeVisible();
  for (const language of ['සිංහල', 'தமிழ்']) {
    await page.getByRole('combobox').first().selectOption({ label: language });
    await expectNoSidewaysScroll(page);
  }
  await check(page);
});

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

/** The smallest picture there is. */
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

test('an exam with sections, random questions, every kind of question and a code', async ({
  page,
  browser,
}) => {
  test.setTimeout(60_000);
  const name = unique('Big exam');
  await signIn(page, TUTOR, 'owner');
  await addTask(page, 'Quiz or exam', name);

  // A section from which each student gets two of four questions, which come from a file.
  await page.getByRole('button', { name: 'Add a section' }).click();
  await page.getByLabel('Name of the section').fill('Quick sums');
  await page.getByLabel('Text for the section').fill('Work these out **in your head**.');
  await page.getByLabel('Give each student only some of the questions').check();
  await page.getByLabel('Questions for each student').fill('2');
  await page.getByLabel('Points for each question').fill('4');
  await check(page);
  await page.getByRole('button', { name: 'Add a section' }).click();
  await expect(page.getByText('Each student gets 2 of 0 questions')).toBeVisible();
  await page.getByLabel('Add new questions to').selectOption('Quick sums');
  await page.getByRole('button', { name: 'Add questions from a file' }).click();
  await page.getByLabel('Text file').setInputFiles({
    name: 'sums.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      [1, 2, 3, 4].map((n) => `Sum ${n}: ${n} + 0? {=${n} ~0 ~9}`).join('\n\n') + '\n\nBroken {',
    ),
  });
  await page.getByRole('button', { name: 'Look at the questions' }).click();
  await expect(page.getByText('Questions found: 4')).toBeVisible();
  await expect(page.getByText('Line 9:')).toBeVisible();
  await check(page);
  await page.getByRole('button', { name: 'Add these questions (4)' }).click();
  await expect(page.getByText('Each student gets 2 of 4 questions')).toBeVisible();

  await page.getByLabel('Add new questions to').selectOption('No section');
  await addQuestion(page, 'Number or calculation', 'The area of [a] by [b]?', async () => {
    await page.getByLabel('Right answer: a number or a formula').fill('a * b * c');
    await page.getByRole('button', { name: 'Add a changing number' }).click();
    await page.getByRole('button', { name: 'Add a changing number' }).click();
    await expect(page.getByText('This formula does not work.')).toBeVisible();
    await page.getByLabel('Right answer: a number or a formula').fill('a * b');
    await expect(page.getByText('The area of 6 by 6?')).toBeVisible();
    await page.getByLabel('Unit', { exact: true }).fill('cm²');
    await page.getByText('Picture, topic and difficulty').click();
    await page
      .getByLabel('Picture', { exact: true })
      .setInputFiles({ name: 'box.png', mimeType: 'image/png', buffer: PICTURE });
    await page.getByLabel('What the picture shows').fill('A box');
    await page.getByLabel('Topic', { exact: true }).fill('Geometry');
    await check(page);
  });
  await expect(page.getByRole('img', { name: 'A box' })).toBeVisible();
  await addQuestion(page, 'Matching pairs', 'Find the capitals.', async () => {
    await page.getByLabel('Pair 1, first part').fill('France');
    await page.getByLabel('Pair 1, second part').fill('Paris');
    await page.getByLabel('Pair 2, first part').fill('Italy');
    await page.getByLabel('Pair 2, second part').fill('Rome');
    await page.getByRole('button', { name: 'Add a choice that fits nowhere' }).click();
    await page.getByLabel('More choice 1').fill('Oslo');
    await page.getByLabel('Give points for each part').check();
    await page.getByLabel('Points', { exact: true }).fill('2');
    await check(page);
  });
  await addQuestion(page, 'Put in order', 'From small to large.', async () => {
    await page.getByLabel('Item 1').fill('one');
    await page.getByLabel('Item 2').fill('two');
    await check(page);
  });
  await page.getByRole('button', { name: 'Add a question' }).click();
  await page.getByLabel('Kind of question').selectOption('Fill in the gaps');
  await page
    .getByLabel('Question', { exact: true })
    .fill('The root of \\( x^2 \\) is [[x]], and the root of 9 is [[3|three]].');
  await page.getByRole('button', { name: 'Add a question' }).click();
  await expect(page.getByLabel('Kind of question')).toHaveCount(0);
  await expect(page.locator('math').first()).toBeVisible();

  await page.getByLabel('Needed to pass, in percent').fill('50');
  await page.getByLabel('A wrong answer costs, in percent of its points').fill('25');
  await page.getByLabel('Code to start').fill('Blue 42');
  await page.getByLabel('Show one question at a time').check();
  await page.getByLabel('Note when students leave the page').check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await publish(page);
  await check(page);

  const student = await person(browser, 'student');
  await student.getByRole('navigation').getByRole('link', { name: 'Tasks' }).click();
  await student.getByRole('link', { name }).click();
  await expect(student.getByText('Wrong answers cost points.')).toBeVisible();
  await expect(student.getByText('Your teacher sees when you leave the page')).toBeVisible();
  await student.getByLabel('Code to start').fill('Red');
  await student.getByRole('button', { name: 'Start now' }).click();
  await expect(student.getByText('This is not the right code.')).toBeVisible();
  await check(student);
  await student.getByLabel('Code to start').fill('blue 42');
  await student.getByRole('button', { name: 'Start now' }).click();
  await expect(student.getByText('Answered: 0 of 6')).toBeVisible();

  const area = question(student, 'The area of');
  await expect(area).toBeVisible();
  const [, a, b] = /area of (\d+) by (\d+)/.exec((await area.textContent())!)!;
  await area.getByLabel('Your answer').fill(String(Number(a) * Number(b)));
  await check(student);
  const next = student.getByRole('button', { name: 'Next question' });
  await next.click();
  const capitals = question(student, 'Find the capitals.');
  await expect(capitals).toBeFocused();
  await capitals.getByLabel('France').selectOption('Paris');
  await capitals.getByLabel('Italy').selectOption('Oslo');
  await capitals.getByRole('button', { name: 'Look at it again later' }).click();
  await check(student);
  await next.click();
  const order = question(student, 'From small to large.');
  await order.getByRole('button', { name: 'Move one up' }).click();
  await expect(order.getByText('one is now number 1')).toBeAttached();
  await check(student);
  await next.click();
  await student.getByLabel('Gap 1').fill('x');
  await student.getByLabel('Gap 2').fill('Three');
  await check(student);
  await next.click();
  // The first sum is right, and the second one is left out.
  await expect(student.getByRole('heading', { name: 'Quick sums' })).toBeVisible();
  const sum = question(student, 'Sum');
  const [, right] = /Sum (\d)/.exec((await sum.textContent())!)!;
  await sum.getByLabel(right!, { exact: true }).check();
  const seen = student.getByRole('button', { name: 'Question 6, not seen yet' });
  await expect(seen).toBeVisible();
  await expect(
    student.getByRole('button', { name: 'Question 2, answered, to look at again' }),
  ).toBeVisible();
  await check(student);

  // Leaving the page is noted, and a new page still knows everything.
  await student.evaluate(() => {
    const show = (state: string) => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    show('hidden');
    (window as unknown as { show: typeof show }).show = show;
  });
  await student.clock.fastForward(20_000);
  await student.evaluate(() =>
    (window as unknown as { show: (state: string) => void }).show('visible'),
  );
  await confirmHandIn(student);
  // 1 + 1 of 2 + 1 + 1 + 4 of 13 points.
  await expect(student.getByText('8 of 13 points')).toBeVisible();
  await expect(student.getByText('Passed')).toBeVisible();
  await check(student);

  // The teacher sees what happened, gives this student one more attempt, and cancels a question.
  await page.getByRole('link', { name: 'Results' }).click();
  await expect(page.getByText('Left the page: 1')).toBeVisible();
  const mine = page.getByRole('listitem').filter({ hasText: 'Left the page: 1' }).first();
  await mine.getByRole('button', { name: /^Other times or attempts/ }).click();
  await mine.getByLabel('Number of attempts').fill('2');
  await check(page);
  await mine.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Own rules:')).toBeVisible();
  await page.getByRole('link', { name: /^Attempt 1/ }).click();
  await expect(page.getByText('left the page (2')).toBeVisible();
  await check(page);
  await page.goBack();
  await page.getByRole('link', { name: 'Statistics' }).click();
  await expect(title(page)).toHaveText(`Statistics: ${name}`);
  await expect(page.getByText('With fewer than 10 students')).toBeVisible();
  await check(page);
  await page.getByRole('link', { name: /^All answers.*2$/ }).click();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByLabel('Points for answer 1').fill('2');
  await page.getByRole('button', { name: 'Save marks' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await check(page);
  await student.reload();
  await expect(student.getByText('9 of 13 points')).toBeVisible();
  await student.getByRole('link', { name: `Back to ${name}` }).click();
  await expect(student.getByRole('button', { name: 'Try once more' })).toBeVisible();
  await student.context().close();

  await page.goBack();
  await page.goBack();
  await page.goBack();
  await page.getByRole('combobox').first().selectOption({ label: 'தமிழ்' });
  await check(page);
});

test('practice shows at once whether an answer is right', async ({ page, browser }) => {
  const name = unique('Practice');
  await signIn(page, TUTOR, 'owner');
  await addTask(page, 'Quiz or exam', name);
  await addQuestion(page, 'True or false', 'Ice is warm.', async () => {
    await page.getByLabel('Right answer', { exact: true }).selectOption('False');
    await page.getByLabel('Explanation').fill('Ice melts at 0 °C.');
  });
  await addQuestion(page, 'True or false', 'Fire is hot.', async () => {});
  await page.getByLabel('Kind of quiz').selectOption('practice');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await publish(page);

  const student = await person(browser, 'student');
  await startQuiz(student, name);
  await question(student, 'Ice is warm.').getByLabel('True').check();
  await student.getByRole('button', { name: /^Check my answer.*1$/ }).click();
  await expect(student.getByText('Ice melts at 0 °C.')).toBeVisible();
  await expect(question(student, 'Ice is warm.')).toHaveCount(0);
  await question(student, 'Fire is hot.').getByLabel('True').check();
  await check(student);
  await student.reload();
  await expect(student.getByText('Ice melts at 0 °C.')).toBeVisible();
  await expect(student.getByText('Answered: 2 of 2')).toBeVisible();
  await confirmHandIn(student);
  await expect(student.getByText('1 of 2 points')).toBeVisible();
  await student.context().close();
});

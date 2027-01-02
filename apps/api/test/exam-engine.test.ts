import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  type AnswerValue,
  type AssessmentDetail,
  type AssessmentUpdate,
  calculate,
  type ClassDetail,
  type CourseDetail,
  type FileUpload,
  type Gradebook,
  type NewQuestion,
  type PaperQuestion,
  type Question,
  type QuestionAnswers,
  type QuestionList,
  type QuizStatistics,
  readNumbers,
  type ResultList,
  type Review,
  type Submission,
  type TaskDetail,
  type TopicList,
} from '@coderog/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addPerson,
  asOwner,
  freshTenant,
  type Person,
  startApp,
  type TestTenant,
} from './support.js';

const HOUR = 3_600_000;
let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Person;
let courseId: string;
let student: Person;

type Reply = ReturnType<Person['call']>;
const code = async (reply: Reply) => {
  const response = await reply;
  return [response.statusCode, response.body ? response.json<{ code?: string }>().code : undefined];
};
async function ok<T>(reply: Reply): Promise<T> {
  const response = await reply;
  expect(response.statusCode, response.body).toBeLessThan(300);
  return (response.body ? response.json() : undefined) as T;
}
const at = (offset: number) => new Date(Date.now() + offset).toISOString();

beforeAll(async () => {
  app = await startApp();
  tenant = await freshTenant();
  owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
});
afterAll(() => app.close());
beforeEach(async () => {
  courseId = (await ok<CourseDetail>(owner.call('POST', '/courses', { title: 'Physics' }))).id;
  await ok(owner.call('PATCH', `/courses/${courseId}`, { status: 'published' }));
  student = await newStudent();
});

async function newStudent(): Promise<Person> {
  const someone = await addPerson(app, tenant, [{ preset: 'student' }]);
  await ok(owner.call('POST', `/courses/${courseId}/students`, { userIds: [someone.id] }));
  return someone;
}

const single = (text = '2 + 2', points = 1): NewQuestion => ({
  kind: 'single',
  text,
  points,
  options: [
    { id: 'a', text: '4', correct: true },
    { id: 'b', text: '5', correct: false },
  ],
});
const many = (count: number) => Array.from({ length: count }, (_, n) => single(`Question ${n}`));

async function draft(questions: NewQuestion[] = []): Promise<AssessmentDetail> {
  const quiz = await ok<AssessmentDetail>(
    owner.call('POST', '/assessments', { courseId, kind: 'quiz', title: 'Exam' }),
  );
  if (questions.length === 0) return quiz;
  return ok(owner.call('POST', `/assessments/${quiz.id}/questions/many`, { questions }));
}
const change = (id: string, settings: AssessmentUpdate) =>
  ok<AssessmentDetail>(owner.call('PATCH', `/assessments/${id}`, settings));
const quizOf = async (questions: NewQuestion[], settings: AssessmentUpdate = {}) =>
  change((await draft(questions)).id, { published: true, ...settings });
const addSection = (id: string, input: object) =>
  ok<AssessmentDetail>(owner.call('POST', `/assessments/${id}/sections`, input));

const begin = (by: Person, id: string, accessCode?: string) =>
  by.call('POST', `/learning/assessments/${id}/submissions`, { accessCode });
const start = (by: Person, id: string) => ok<Submission>(begin(by, id));
const save = (by: Person, id: string, values: Record<string, AnswerValue>, events: object[] = []) =>
  by.call('PUT', `/learning/submissions/${id}`, {
    answers: Object.entries(values).map(([questionId, value]) => ({
      questionId,
      value,
      at: Date.now(),
    })),
    events,
  });
const handIn = (by: Person, id: string) =>
  ok<Submission>(by.call('POST', `/learning/submissions/${id}/hand-in`));
const mine = (by: Person, id: string) =>
  ok<Submission>(by.call('GET', `/learning/submissions/${id}`));
const review = (id: string) => ok<Review>(owner.call('GET', `/submissions/${id}`));
const task = (by: Person, id: string) =>
  ok<TaskDetail>(by.call('GET', `/learning/assessments/${id}`));

/** One attempt with these answers, in the order of the paper. */
async function take(by: Person, quizId: string, values: AnswerValue[]): Promise<Submission> {
  const { id, questions } = await start(by, quizId);
  const given = Object.fromEntries(values.map((value, n) => [questions[n]!.id, value]));
  await ok(save(by, id, given));
  return handIn(by, id);
}

describe('numbers and formulas', () => {
  it.each([
    ['1 + 2 * 3', 7],
    ['-2^2', -4],
    ['2^3^2', 512],
    ['(1 + 2) * 3 / 4', 2.25],
    ['round(sin(rad(30)), 3)', 0.5],
    ['max(1, sqrt(16), 3)', 4],
    ['2e3 + .5', 2000.5],
    ['a * b', 6],
    ['round(1.005, 2)', 1.01],
    ['1 / 0', null],
    ['sqrt(-1)', null],
    ['c + 1', null],
    ['2 +', null],
    ['constructor(1)', null],
    ['process.exit()', null],
    [`${'('.repeat(10_000)}1`, null],
    ['', null],
  ])('%s', (formula, result) => {
    expect(calculate(formula, { a: 2, b: 3 })).toEqual(result);
  });

  it.each([
    ['3.5', [3.5]],
    ['3,5', [3.5]],
    [' -1 000 ', [-1000]],
    ['1,000', [1000, 1]],
    ['1,234,567.5', [1_234_567.5]],
    ['0,125', [0.125]],
    ['3/4', [0.75]],
    ['2e-3', [0.002]],
    ['٣٫٥', [3.5]],
    ['१२', [12]],
    ['−4', [-4]],
    ['four', []],
    ['1/0', []],
    ['1.2.3', []],
    ['', []],
  ])('reads %s', (text, number) => {
    expect(readNumbers(text)).toEqual(number);
  });
});

describe('kinds of questions', () => {
  const NUMERIC: NewQuestion = {
    kind: 'numeric',
    text: 'Pi to two places',
    points: 2,
    answer: '3.14',
    tolerance: 0.01,
    unit: 'rad',
  };
  const MATCHING: NewQuestion = {
    kind: 'matching',
    text: 'Capitals',
    points: 4,
    partial: true,
    pairs: [
      { left: 'France', right: 'Paris' },
      { left: 'Japan', right: 'Tokyo' },
    ],
    extras: [{ text: 'Rome' }],
  };
  const ORDERING: NewQuestion = {
    kind: 'ordering',
    text: 'Smallest first',
    points: 3,
    items: [
      { id: 'i1', text: 'Ant' },
      { id: 'i2', text: 'Cat' },
      { id: 'i3', text: 'Cow' },
    ],
  };
  const BLANKS: NewQuestion = {
    kind: 'blanks',
    text: 'The [[sun|the sun]] is a [[star]].',
    points: 2,
    partial: true,
  };

  it('are marked, also in part', async () => {
    const quiz = await quizOf([NUMERIC, MATCHING, ORDERING, BLANKS]);
    expect(quiz.maxPoints).toBe(11);
    const { id, questions } = await start(student, quiz.id);
    const [numeric, matching, ordering, blanks] = questions as [
      PaperQuestion,
      PaperQuestion,
      PaperQuestion,
      PaperQuestion,
    ];
    const choice = (text: string) => matching.choices.find((one) => one.text === text)!.id;
    const left = (text: string) => matching.options.find((one) => one.text === text)!.id;
    expect(numeric.unit).toBe('rad');
    expect(matching.choices).toHaveLength(3);
    expect(blanks.text).toBe('The [[1]] is a [[2]].');
    // Never in the right order from the start.
    expect(ordering.options.map((item) => item.id)).not.toEqual(['i1', 'i2', 'i3']);

    await ok(
      save(student, id, {
        [numeric.id]: '3,145',
        [matching.id]: { [left('France')]: choice('Paris'), [left('Japan')]: choice('Rome') },
        [ordering.id]: ['i1', 'i2', 'i3'],
        [blanks.id]: { 1: ' THE  Sun', 2: 'planet' },
      }),
    );
    const done = await handIn(student, id);
    expect(done.questions.map(({ result }) => result!.points)).toEqual([2, 2, 3, 1]);
    expect(done.points).toBe(8);
    const [, pairs, order, gaps] = done.questions.map(({ result }) => result!.solution!);
    expect(pairs!.matches).toEqual({
      [left('France')]: choice('Paris'),
      [left('Japan')]: choice('Tokyo'),
    });
    expect(order!.correct).toEqual(['i1', 'i2', 'i3']);
    expect(gaps!.matches).toEqual({ 1: 'sun / the sun', 2: 'star' });
  });

  it('come back to the teacher as they were written', async () => {
    const quiz = await draft([NUMERIC, MATCHING, ORDERING, BLANKS]);
    expect(quiz.questions.map(({ question }) => question)).toMatchObject([
      NUMERIC,
      MATCHING,
      ORDERING,
      BLANKS,
    ]);
    // Saving without a change keeps the ids that answers point at.
    for (const { id, question } of quiz.questions) {
      await ok(owner.call('PUT', `/questions/${id}`, question));
    }
    const again = await ok<AssessmentDetail>(owner.call('GET', `/assessments/${quiz.id}`));
    expect(again.questions).toEqual(quiz.questions);
  });

  it('never send the answers along', async () => {
    const quiz = await quizOf([
      { ...NUMERIC, answer: '98765', explanation: 'Secret one' },
      { ...BLANKS, text: 'A [[hidden|secret two]] word' },
      ORDERING,
      MATCHING,
    ]);
    const response = await begin(student, quiz.id);
    expect(response.body).not.toMatch(/98765|Secret|hidden|rightId|"pairs"|accepted/i);
    const listed = await start(student, quiz.id);
    const pairIds = listed.questions[3]!.options.map(({ id }) => id);
    expect(listed.questions[3]!.choices.some(({ id }) => pairIds.includes(id))).toBe(false);
  });

  it('take the words for gaps from a list', async () => {
    const quiz = await quizOf([{ ...BLANKS, fromList: true, extras: ['moon'] }]);
    const { questions } = await start(student, quiz.id);
    expect(questions[0]!.choices.map(({ text }) => text).sort()).toEqual(['moon', 'star', 'sun']);
  });

  it('give each attempt other numbers, and mark with those', async () => {
    const quiz = await quizOf(
      [
        {
          kind: 'numeric',
          text: 'A car drives [v] km/h for [t] hours. How far? [x]',
          explanation: '[v] times [t]',
          answer: 'v * t',
          variables: [
            { name: 'v', min: 20, max: 120, step: 0.5 },
            { name: 't', min: 2, max: 9, step: 1 },
          ],
        },
      ],
      { maxAttempts: 8 },
    );
    const seen = new Set<string>();
    for (let round = 0; round < 8; round++) {
      const work = await start(student, quiz.id);
      const { id, text } = work.questions[0]!;
      const [, v, t] = /drives ([\d.]+) km\/h for (\d) hours. How far\? \[x\]$/.exec(text)!;
      expect(Number(v) % 0.5).toBe(0);
      seen.add(`${v} ${t}`);
      // The same on another device.
      expect((await mine(student, work.id)).questions[0]!.text).toBe(text);
      await ok(save(student, work.id, { [id]: String(Number(v) * Number(t)) }));
      const done = await handIn(student, work.id);
      expect(done.points).toBe(1);
      const shown = (await review(work.id)).questions[0]!;
      expect(shown.text).toBe(text);
      expect(shown.result!.solution).toMatchObject({
        correct: [String(Number(v) * Number(t))],
        explanation: `${v} times ${t}`,
      });
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it('refuse a formula without a result, and answers of another kind', async () => {
    const add = (question: object) =>
      code(owner.call('POST', `/courses/${courseId}/questions`, question));
    const zero = { name: 'a', min: 0, max: 5, step: 1 };
    expect(await add({ ...NUMERIC, answer: '1 / a', variables: [zero] })).toEqual([
      422,
      'wrong_formula',
    ]);
    expect(await add({ ...NUMERIC, answer: 'b' })).toEqual([422, 'wrong_formula']);
    expect(await add({ ...NUMERIC, variables: [{ ...zero, name: 'pi' }] })).toEqual([
      400,
      'invalid_input',
    ]);
    expect(await add({ ...BLANKS, text: 'No gap' })).toEqual([400, 'invalid_input']);
    expect(await add({ ...BLANKS, text: 'An empty [[a|]] one' })).toEqual([400, 'invalid_input']);

    const quiz = await quizOf([NUMERIC, MATCHING, ORDERING, BLANKS]);
    const { id, questions } = await start(student, quiz.id);
    const wrong: AnswerValue[] = [true, { x: 'y' }, ['i1', 'i1', 'i2'], { 9: 'x' }];
    for (const [n, value] of wrong.entries()) {
      expect(await code(save(student, id, { [questions[n]!.id]: value }))).toEqual([
        422,
        'wrong_answer_kind',
      ]);
    }
  });
});

describe('points', () => {
  it('go down for wrong answers, but not for missing ones, and never below zero', async () => {
    const five = many(5).map((question) => ({ ...question, points: 4 }));
    const quiz = await quizOf(five, { penaltyPercent: 25 });
    expect((await task(student, quiz.id)).hasPenalty).toBe(true);
    const paper = await start(student, quiz.id);
    expect(paper.questions[0]!.penalty).toBe(1);
    await handIn(student, paper.id);

    const good = await take(await newStudent(), quiz.id, ['a', 'a', 'b']);
    expect(good.points).toBe(7);
    expect(good.questions.map(({ result }) => result!.points)).toEqual([4, 4, -1, 0, 0]);
    const bad = await take(await newStudent(), quiz.id, ['b', 'b', 'b', 'b', 'b']);
    expect(bad.points).toBe(0);

    // A new rule marks everything again.
    await change(quiz.id, { penaltyPercent: 50 });
    expect((await review(good.id)).points).toBe(6);
    // A teacher can also take points off by hand.
    const marks = (points: number) => ({
      answers: [{ questionId: good.questions[2]!.id, points }],
    });
    expect(
      (await ok<Review>(owner.call('PUT', `/submissions/${good.id}/marks`, marks(-0.33)))).points,
    ).toBe(7.67);
    expect(await code(owner.call('PUT', `/submissions/${good.id}/marks`, marks(-5)))).toEqual([
      422,
      'too_many_points',
    ]);
  });

  it('are given for the right part of several choices', async () => {
    const question: NewQuestion = {
      kind: 'multiple',
      text: 'Primes',
      points: 3,
      partial: true,
      options: [
        { id: 'a', text: '2', correct: true },
        { id: 'b', text: '3', correct: true },
        { id: 'c', text: '5', correct: true },
        { id: 'd', text: '6', correct: false },
      ],
    };
    const quiz = await quizOf([question], { maxAttempts: 5, penaltyPercent: 50 });
    const points = async (value: string[]) => (await take(student, quiz.id, [value])).points;
    expect(await points(['a', 'b'])).toBe(2);
    expect(await points(['a', 'b', 'd'])).toBe(1);
    expect(await points(['a', 'b', 'c', 'd'])).toBe(2);
    expect(await points([])).toBe(0);
    expect((await take(student, quiz.id, [['d']])).questions[0]!.result!.points).toBe(-1.5);
  });

  it('count from the attempt that the rule names', async () => {
    const quiz = await quizOf(many(4), { maxAttempts: 3, passPercent: 60 });
    for (const values of [['a', 'a'], ['a', 'a', 'a', 'a'], ['a']]) {
      await take(student, quiz.id, values);
    }
    const grade = async () => {
      const book = await ok<Gradebook>(owner.call('GET', `/grades?courseId=${courseId}`));
      const own = await task(student, quiz.id);
      expect(own.points).toBe(book.items[0]!.points[quiz.id]);
      return own.points;
    };
    expect(await grade()).toBe(4);
    await change(quiz.id, { gradeFrom: 'last' });
    expect(await grade()).toBe(1);
    await change(quiz.id, { gradeFrom: 'first' });
    expect(await grade()).toBe(2);
    await change(quiz.id, { gradeFrom: 'average' });
    expect(await grade()).toBe(2.33);
    expect(await task(student, quiz.id)).toMatchObject({ passPercent: 60 });
  });

  it('go to everyone when a question is cancelled', async () => {
    const quiz = await quizOf([
      single('Wrong question', 3),
      single(),
      { kind: 'essay', text: 'Why?', points: 5 },
    ]);
    const other = await newStudent();
    const wrong = await take(student, quiz.id, ['b', 'a']);
    const blank = await take(other, quiz.id, [null, 'a', 'Because']);
    expect([wrong.points, blank.points]).toEqual([1, null]);
    const [bad, , essay] = quiz.questions;
    await ok(owner.call('PUT', `/questions/${bad!.id}/cancelled`, { cancelled: true }));
    expect(await mine(student, wrong.id)).toMatchObject({ points: 4, maxPoints: 9 });
    expect((await mine(student, wrong.id)).questions[0]!.result).toMatchObject({
      points: 3,
      cancelled: true,
    });
    // An essay that is cancelled needs nobody to mark it.
    await ok(owner.call('PUT', `/questions/${essay!.id}/cancelled`, { cancelled: true }));
    expect((await review(blank.id)).points).toBe(9);
    await ok(owner.call('PUT', `/questions/${essay!.id}/cancelled`, { cancelled: false }));
    expect((await review(blank.id)).status).toBe('submitted');
    await ok(owner.call('PUT', `/questions/${bad!.id}/cancelled`, { cancelled: false }));
    expect((await review(wrong.id)).points).toBe(1);
  });
});

describe('sections', () => {
  const pool = { title: 'Pool', draw: 3, pointsEach: 2 };
  async function withPool(size: number, settings: AssessmentUpdate = {}) {
    const quiz = await draft([single('For everyone', 5)]);
    const { sections } = await addSection(quiz.id, pool);
    const sectionId = sections[0]!.id;
    await ok(
      owner.call('POST', `/assessments/${quiz.id}/questions/many`, {
        questions: many(size),
        sectionId,
      }),
    );
    return { quiz: await change(quiz.id, { published: true, ...settings }), sectionId };
  }

  it('give each student a random part of the questions, for the same points', async () => {
    const { quiz } = await withPool(12);
    expect(quiz.maxPoints).toBe(11);
    expect(await task(student, quiz.id)).toMatchObject({ questionCount: 4, maxPoints: 11 });
    const drawn = new Set<string>();
    for (let n = 0; n < 6; n++) {
      const someone = await newStudent();
      const work = await start(someone, quiz.id);
      expect(work.questions.map(({ text }) => text)[0]).toBe('For everyone');
      expect(work.questions).toHaveLength(4);
      expect(new Set(work.questions.map(({ id }) => id)).size).toBe(4);
      expect((await mine(someone, work.id)).questions).toEqual(work.questions);
      drawn.add(work.questions.map(({ id }) => id).join());
      const all = Object.fromEntries(work.questions.map(({ id }) => [id, 'a']));
      await ok(save(someone, work.id, all));
      // A question that this student did not get cannot be answered.
      const foreign = quiz.questions.find(({ id }) => !(id in all))!;
      expect(await code(save(someone, work.id, { [foreign.id]: 'a' }))).toEqual([
        422,
        'wrong_answer_kind',
      ]);
      expect((await handIn(someone, work.id)).points).toBe(11);
      expect((await review(work.id)).questions).toHaveLength(4);
    }
    expect(drawn.size).toBeGreaterThan(1);
  });

  it('give other questions at the next attempt, as long as there are some', async () => {
    const { quiz } = await withPool(7, { maxAttempts: 3 });
    const seen: string[][] = [];
    for (let n = 0; n < 3; n++) {
      const { id, questions } = await start(student, quiz.id);
      seen.push(questions.slice(1).map((question) => question.id));
      await handIn(student, id);
    }
    expect(new Set([...seen[0]!, ...seen[1]!]).size).toBe(6);
    expect(new Set(seen.flat()).size).toBe(7);
  });

  it('count a cancelled question only for those who got it', async () => {
    const { quiz } = await withPool(4);
    const one = await take(student, quiz.id, ['b', 'b', 'b', 'b']);
    const missing = quiz.questions.find(
      ({ id }) => !one.questions.some((question) => question.id === id),
    )!;
    const points = async (id: string) => {
      await ok(owner.call('PUT', `/questions/${id}/cancelled`, { cancelled: true }));
      return (await review(one.id)).points;
    };
    expect(await points(missing.id)).toBe(0);
    expect(await points(one.questions[1]!.id)).toBe(2);
  });

  it('keep all questions of a pool worth the same', async () => {
    const { quiz, sectionId } = await withPool(4);
    const inPool = quiz.questions.filter((question) => question.sectionId === sectionId);
    expect(inPool.map(({ question }) => question.points)).toEqual([2, 2, 2, 2]);
    const work = await take(student, quiz.id, ['a', 'a', 'a', 'a']);
    await ok(
      owner.call('PUT', `/questions/${inPool[0]!.id}`, { ...inPool[0]!.question, points: 9 }),
    );
    expect((await review(work.id)).points).toBe(11);
    const path = `/assessments/${quiz.id}/sections/${sectionId}`;
    // The number of drawn questions is fixed now. Points and penalties can be corrected.
    expect(await code(owner.call('PUT', path, { ...pool, draw: 2 }))).toEqual([
      409,
      'quiz_started',
    ]);
    const now = await ok<AssessmentDetail>(owner.call('PUT', path, { ...pool, pointsEach: 1 }));
    expect(now.maxPoints).toBe(8);
    expect((await review(work.id)).points).toBe(8);
  });

  it('are refused when they have too few questions', async () => {
    const quiz = await draft([single()]);
    const { sections } = await addSection(quiz.id, pool);
    const publish = () => owner.call('PATCH', `/assessments/${quiz.id}`, { published: true });
    expect(await code(publish())).toEqual([422, 'section_too_small']);
    const path = `/assessments/${quiz.id}/questions/many`;
    const full = await ok<AssessmentDetail>(
      owner.call('POST', path, { questions: many(3), sectionId: sections[0]!.id }),
    );
    await ok(publish());
    expect(await code(owner.call('DELETE', `/questions/${full.questions[1]!.id}`))).toEqual([
      422,
      'section_too_small',
    ]);
    expect(
      await code(
        owner.call('POST', `/assessments/${quiz.id}/sections`, { ...pool, pointsEach: null }),
      ),
    ).toEqual([400, 'invalid_input']);
    expect(
      await code(owner.call('POST', path, { questions: many(1), sectionId: quiz.id })),
    ).toEqual([404, 'section_not_found']);
  });

  it('have an order, their own penalty, and leave their questions behind', async () => {
    const quiz = await draft();
    await addSection(quiz.id, { title: 'A', body: 'Read this.', penaltyPercent: 100 });
    const { sections } = await addSection(quiz.id, { title: 'B' });
    const [a, b] = sections.map(({ id }) => id) as [string, string];
    const add = (text: string, sectionId: string) =>
      ok<AssessmentDetail>(
        owner.call('POST', `/assessments/${quiz.id}/questions`, {
          question: single(text),
          sectionId,
        }),
      );
    await add('in b', b);
    let now = await add('in a', a);
    const texts = () => now.questions.map(({ question }) => question.text);
    expect(texts()).toEqual(['in a', 'in b']);
    now = await ok(
      owner.call('PUT', `/assessments/${quiz.id}/sections/order`, { sectionIds: [b, a] }),
    );
    expect(texts()).toEqual(['in b', 'in a']);
    await change(quiz.id, { published: true });
    const work = await start(student, quiz.id);
    expect(work.sections).toEqual([
      { id: b, title: 'B', body: '' },
      { id: a, title: 'A', body: 'Read this.' },
    ]);
    expect(work.questions.map(({ penalty }) => penalty)).toEqual([0, 1]);

    const copy = await draft([single('moving')]);
    const target = (await addSection(copy.id, { title: 'C' })).sections[0]!.id;
    const id = copy.questions[0]!.id;
    now = await ok(owner.call('PUT', `/questions/${id}/section`, { sectionId: target }));
    expect(now.questions[0]!.sectionId).toBe(target);
    now = await ok(owner.call('DELETE', `/assessments/${copy.id}/sections/${target}`));
    expect(now).toMatchObject({ sections: [], questions: [{ id, sectionId: null }] });
    // A section of another quiz is no place for it.
    expect(await code(owner.call('PUT', `/questions/${id}/section`, { sectionId: a }))).toEqual([
      404,
      'section_not_found',
    ]);
  });
});

describe('practice', () => {
  it('shows after each answer whether it was right, and then keeps it', async () => {
    const quiz = await quizOf([{ ...single(), explanation: 'Count on.' }, single('Second')], {
      mode: 'practice',
    });
    const { id, questions } = await start(student, quiz.id);
    const [first, second] = questions as [PaperQuestion, PaperQuestion];
    const check = (questionId: string, value: AnswerValue) =>
      student.call('POST', `/learning/submissions/${id}/questions/${questionId}/check`, { value });
    expect(await ok(check(first.id, 'b'))).toMatchObject({
      answer: 'b',
      checked: true,
      result: { points: 0, solution: { correct: ['a'], explanation: 'Count on.' } },
    });
    // Now the solution is known, so nothing changes any more.
    expect(await ok(check(first.id, 'a'))).toMatchObject({ answer: 'b' });
    await ok(save(student, id, { [first.id]: 'a', [second.id]: 'a' }));
    const now = await mine(student, id);
    expect(now.questions).toMatchObject([
      { answer: 'b', checked: true, result: { solution: { correct: ['a'] } } },
      { answer: 'a', checked: false, result: null },
    ]);
    expect((await handIn(student, id)).points).toBe(1);
    expect(await code(check(second.id, 'a'))).toEqual([409, 'handed_in_already']);
  });

  it('is not possible in an exam', async () => {
    const quiz = await quizOf([single()]);
    const { id, questions } = await start(student, quiz.id);
    const path = `/learning/submissions/${id}/questions/${questions[0]!.id}/check`;
    expect(await code(student.call('POST', path, { value: 'a' }))).toEqual([409, 'not_practice']);
  });
});

describe('starting', () => {
  it('needs the access code, once', async () => {
    const quiz = await quizOf([single()], { accessCode: 'Blue Whale' });
    const seen = await student.call('GET', `/learning/assessments/${quiz.id}`);
    expect(seen.json<TaskDetail>().needsCode).toBe(true);
    expect(seen.body).not.toContain('Whale');
    expect(await code(begin(student, quiz.id))).toEqual([403, 'wrong_access_code']);
    expect(await code(begin(student, quiz.id, 'red whale'))).toEqual([403, 'wrong_access_code']);
    const { id } = await ok<Submission>(begin(student, quiz.id, ' blue whale '));
    expect((await start(student, quiz.id)).id).toBe(id);

    const guesser = await newStudent();
    for (let n = 0; n < 10; n++) await begin(guesser, quiz.id, `guess ${n}`);
    expect(await code(begin(guesser, quiz.id, 'guess'))).toEqual([429, 'too_many_attempts']);
  });

  it('is possible at other times for a student with other rules', async () => {
    const quiz = await quizOf([single()], {
      opensAt: at(-3 * HOUR),
      dueAt: at(-HOUR),
      timeLimitMinutes: 60,
      showResults: 'after_due',
    });
    expect((await task(student, quiz.id)).state).toBe('missed');
    const path = `/assessments/${quiz.id}/exceptions/${student.id}`;
    await ok(owner.call('PUT', path, { dueAt: at(5 * HOUR), timeLimitMinutes: 90 }));
    expect(await task(student, quiz.id)).toMatchObject({
      state: 'open',
      canStart: true,
      timeLimitMinutes: 90,
    });
    const other = await newStudent();
    expect((await task(other, quiz.id)).state).toBe('missed');

    const work = await start(student, quiz.id);
    const minutes = (from: Submission) =>
      Math.round((Date.parse(from.endsAt!) - Date.parse(from.startedAt)) / 60_000);
    expect(minutes(work)).toBe(90);
    // More time reaches a student who is already working. Less does not take any away.
    await ok(owner.call('PUT', path, { dueAt: at(5 * HOUR), timeLimitMinutes: 120 }));
    expect(minutes(await mine(student, work.id))).toBe(120);
    await ok(owner.call('PUT', path, { dueAt: at(5 * HOUR), timeLimitMinutes: 30 }));
    expect(minutes(await mine(student, work.id))).toBe(120);
    const { items } = await ok<ResultList>(owner.call('GET', `/assessments/${quiz.id}/results`));
    expect(items.find(({ id }) => id === student.id)!.exception).toMatchObject({
      timeLimitMinutes: 30,
      maxAttempts: null,
    });

    expect(await code(owner.call('PUT', path, { opensAt: at(-HOUR / 2) }))).toEqual([
      422,
      'closes_before_opening',
    ]);
    const stranger = await addPerson(app, tenant, [{ preset: 'student' }]);
    const wrong = `/assessments/${quiz.id}/exceptions/${stranger.id}`;
    expect(await code(owner.call('PUT', wrong, { maxAttempts: 2 }))).toEqual([
      404,
      'user_not_found',
    ]);
    await ok(owner.call('DELETE', path));
    expect((await task(student, quiz.id)).timeLimitMinutes).toBe(60);
  });

  it('later for one student keeps the results from the others until then', async () => {
    const quiz = await quizOf([single()], { dueAt: at(HOUR), showResults: 'after_due' });
    const late = await newStudent();
    await take(student, quiz.id, ['a']);
    const path = `/assessments/${quiz.id}/exceptions/${late.id}`;
    await ok(owner.call('PUT', path, { dueAt: at(5 * HOUR) }));
    const pass = (hours: number) =>
      asOwner(tenant, async (client) => {
        await client.query(
          `UPDATE assessments SET due_at = due_at - $2 * interval '1 hour' WHERE id = $1`,
          [quiz.id, hours],
        );
        await client.query(
          `UPDATE assessment_exceptions SET due_at = due_at - $2 * interval '1 hour'
           WHERE assessment_id = $1`,
          [quiz.id, hours],
        );
      });
    await pass(2);
    expect((await task(student, quiz.id)).points).toBeNull();
    await pass(4);
    expect((await task(student, quiz.id)).points).toBe(1);
  });

  it('gives an assignment a later last moment for one student', async () => {
    const { id } = await ok<AssessmentDetail>(
      owner.call('POST', '/assessments', { courseId, kind: 'assignment', title: 'Essay' }),
    );
    await change(id, { published: true, dueAt: at(-HOUR), acceptLate: false });
    await ok(owner.call('PUT', `/assessments/${id}/exceptions/${student.id}`, { dueAt: at(HOUR) }));
    const work = await start(student, id);
    await ok(student.call('PUT', `/learning/submissions/${work.id}`, { body: 'Done' }));
    expect((await handIn(student, work.id)).late).toBe(false);
    expect(await code(begin(await newStudent(), id))).toEqual([409, 'time_over']);
  });
});

describe('watching', () => {
  const left = (time: number) => ({ kind: 'left', at: time, seconds: 12 });

  it('tells the teacher when a student left the page', async () => {
    const quiz = await quizOf([single()], { watch: true });
    expect((await task(student, quiz.id)).watch).toBe(true);
    const { id } = await start(student, quiz.id);
    const now = Date.now();
    await ok(save(student, id, {}, [left(now - 5000), { kind: 'pasted', at: now - 1000 }]));
    // The answer to the first try was lost.
    await ok(save(student, id, {}, [left(now - 5000), left(now - 2000)]));
    const { items } = await ok<ResultList>(owner.call('GET', `/assessments/${quiz.id}/results`));
    expect(items.find((one) => one.id === student.id)!.attempts[0]).toMatchObject({
      status: 'active',
      answered: 0,
      questions: 1,
      timesAway: 2,
    });
    await handIn(student, id);
    expect((await review(id)).events.map(({ kind }) => kind)).toEqual(['left', 'left', 'pasted']);
    expect(await mine(student, id)).not.toHaveProperty('events');
  });

  it('keeps nothing when the quiz does not say so, and never too much', async () => {
    const quiz = await quizOf([single()]);
    const { id } = await start(student, quiz.id);
    await ok(save(student, id, {}, [left(1)]));
    await change(quiz.id, { watch: true });
    for (let n = 0; n < 8; n++) {
      const events = Array.from({ length: 50 }, (_, index) => left(n * 100 + index + 10));
      await ok(save(student, id, {}, events));
    }
    await handIn(student, id);
    expect((await review(id)).events).toHaveLength(300);
  });
});

describe('the teacher', () => {
  it('marks one question of all students in a row, without their names', async () => {
    const quiz = await quizOf([single(), { kind: 'essay', text: 'Why?', points: 5 }]);
    const works = [];
    for (let n = 0; n < 3; n++) {
      works.push(await take(await newStudent(), quiz.id, ['a', `Reason ${n}`]));
    }
    await start(student, quiz.id);
    const path = `/assessments/${quiz.id}/questions/${quiz.questions[1]!.id}/answers`;
    const read = (query: string) => owner.call('GET', `${path}?${query}`);
    const first = await read('toMark=true&limit=2');
    expect(first.body).not.toContain('displayName');
    const page = first.json<QuestionAnswers>();
    const rest = await ok<QuestionAnswers>(read(`toMark=true&limit=2&cursor=${page.nextCursor}`));
    expect([...page.items, ...rest.items].map(({ question }) => question.answer).sort()).toEqual([
      'Reason 0',
      'Reason 1',
      'Reason 2',
    ]);
    await ok(
      owner.call('PUT', `/submissions/${works[0]!.id}/marks`, {
        answers: [{ questionId: quiz.questions[1]!.id, points: 4 }],
      }),
    );
    expect((await review(works[0]!.id)).points).toBe(5);
    expect((await ok<QuestionAnswers>(read('toMark=true'))).items).toHaveLength(2);
    expect((await ok<QuestionAnswers>(read(''))).items).toHaveLength(3);
  });

  it('sees how good the questions are', async () => {
    const quiz = await quizOf(
      [single('Easy'), single('Good'), single('Odd'), single('Hard'), single('Fair')],
      {
        maxAttempts: 2,
        passPercent: 50,
      },
    );
    const path = `/assessments/${quiz.id}/statistics`;
    expect(await ok<QuizStatistics>(owner.call('GET', path))).toMatchObject({
      attempts: 0,
      average: null,
      reliability: null,
    });
    // Strong students miss the odd one, and weak ones get it right.
    const strong = ['a', 'a', 'b', 'a', 'a'];
    const weak = ['a', 'b', 'a', null, 'b'];
    const results = await Promise.all(
      Array.from({ length: 10 }, async (_, n) => {
        const someone = await newStudent();
        await take(someone, quiz.id, n < 5 ? strong : weak);
        return someone;
      }),
    );
    // Only the first attempt counts.
    await take(results[0]!, quiz.id, []);
    const found = await ok<QuizStatistics>(owner.call('GET', path));
    expect(found).toMatchObject({
      attempts: 10,
      average: 60,
      median: 60,
      lowest: 40,
      highest: 80,
      passed: 50,
      spread: [0, 0, 0, 0, 5, 0, 0, 0, 5, 0],
    });
    expect(found.questions).toMatchObject([
      { average: 100, discrimination: null, blank: 0 },
      { average: 50, blank: 0, options: [{ chosen: 5 }, { chosen: 5 }] },
      { average: 50, discrimination: -1 },
      { average: 50, blank: 5, options: [{ chosen: 5 }, { chosen: 0 }] },
      { average: 50, discrimination: 1 },
    ]);
    expect(found.questions[1]!.discrimination).toBeGreaterThan(0.9);
    expect(found.reliability).not.toBeNull();
  });

  it('finds questions of the bank by topic, difficulty and kind', async () => {
    const add = (questions: NewQuestion[]) =>
      ok(owner.call('POST', `/courses/${courseId}/questions/many`, { questions }));
    await add([
      { ...single('A'), topic: 'Force', difficulty: 'hard' },
      { ...single('B'), topic: 'Force' },
      { kind: 'essay', text: 'C', topic: 'Light' },
    ]);
    const find = async (query: string) =>
      (
        await ok<QuestionList>(owner.call('GET', `/courses/${courseId}/questions?${query}`))
      ).items.map(({ question }) => question.text);
    expect(await find('topic=Force')).toEqual(['B', 'A']);
    expect(await find('topic=Force&difficulty=hard')).toEqual(['A']);
    expect(await find('kind=essay')).toEqual(['C']);
    expect(await ok<TopicList>(owner.call('GET', `/courses/${courseId}/question-topics`))).toEqual({
      items: [
        { topic: 'Force', total: 2 },
        { topic: 'Light', total: 1 },
      ],
    });
  });

  it('cannot change what students have worked with', async () => {
    const question: NewQuestion = {
      kind: 'numeric',
      text: 'Twice [a]',
      answer: 'a + a + 1',
      variables: [{ name: 'a', min: 1, max: 9, step: 1 }],
    };
    const quiz = await quizOf([question]);
    const { id, questions } = await start(student, quiz.id);
    const a = Number(/\d/.exec(questions[0]!.text)![0]);
    await ok(save(student, id, { [questions[0]!.id]: String(2 * a) }));
    expect((await handIn(student, id)).points).toBe(0);
    const put = (input: NewQuestion) =>
      owner.call('PUT', `/questions/${quiz.questions[0]!.id}`, input);
    const other = [{ name: 'a', min: 1, max: 8, step: 1 }];
    expect(await code(put({ ...question, variables: other }))).toEqual([409, 'quiz_started']);
    // The formula was wrong, so it is corrected and all answers are marked again.
    await ok(put({ ...question, answer: '2 * a' }));
    expect((await mine(student, id)).points).toBe(1);
  });
});

describe('pictures', () => {
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  async function upload(by: Person): Promise<string> {
    const place = await ok<FileUpload>(
      by.call('POST', `/courses/${courseId}/pictures/files`, { name: 'x.png', size: PNG.length }),
    );
    const sent = await app.inject({
      method: 'PUT',
      url: place.url,
      headers: {
        host: tenant.host,
        cookie: by.cookie,
        'content-type': 'application/octet-stream',
      },
      payload: PNG,
    });
    expect(sent.statusCode).toBe(204);
    await ok(by.call('POST', `/files/${place.id}/complete`));
    return place.id;
  }
  const open = async (by: Person, id: string) =>
    (await by.call('GET', `/files/${id}/content`)).statusCode;

  it('are shown to students who started a quiz with them, and to nobody else', async () => {
    const fileId = await upload(owner);
    const picture = { fileId, alt: 'A dot' };
    const inBank = await ok<Question>(
      owner.call('POST', `/courses/${courseId}/questions`, { ...single(), picture }),
    );
    const quiz = await draft();
    await ok(
      owner.call('POST', `/assessments/${quiz.id}/questions/from-bank`, {
        questionIds: [inBank.id],
      }),
    );
    await change(quiz.id, { published: true });
    expect(await open(owner, fileId)).toBe(200);
    expect(await open(student, fileId)).toBe(404);
    const { questions } = await start(student, quiz.id);
    expect(questions[0]!.picture).toEqual(picture);
    expect(await open(student, fileId)).toBe(200);
    expect(await open(await newStudent(), fileId)).toBe(404);
    // The quiz goes on showing it when the bank forgets it.
    await ok(owner.call('DELETE', `/questions/${inBank.id}`));
    expect(await open(student, fileId)).toBe(200);
    const other = await freshTenant();
    const stranger = await addPerson(app, other, [{ preset: 'owner' }]);
    expect(await open(stranger, fileId)).toBe(404);
  });

  it('must be pictures of the same course', async () => {
    const path = `/courses/${courseId}/pictures/files`;
    expect(await code(owner.call('POST', path, { name: 'x.pdf', size: 1 }))).toEqual([
      422,
      'not_a_picture',
    ]);
    const fileId = await upload(owner);
    const elsewhere = await ok<CourseDetail>(owner.call('POST', '/courses', { title: 'Other' }));
    expect(
      await code(
        owner.call('POST', `/courses/${elsewhere.id}/questions`, {
          ...single(),
          picture: { fileId },
        }),
      ),
    ).toEqual([422, 'picture_not_found']);
    // A course with pictures can still be deleted.
    await ok(
      owner.call('POST', `/courses/${elsewhere.id}/pictures/files`, { name: 'x.png', size: 9 }),
    );
    await ok(owner.call('DELETE', `/courses/${elsewhere.id}`));
  });

  it('can be added by a teacher of one class', async () => {
    const teacher = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    expect(
      (
        await teacher.call('POST', `/courses/${courseId}/pictures/files`, {
          name: 'x.png',
          size: 1,
        })
      ).statusCode,
    ).toBe(404);
    const { id } = await ok<ClassDetail>(
      owner.call('POST', '/classes', { courseId, name: 'A', startsOn: at(0).slice(0, 10) }),
    );
    await asOwner(tenant, (client) =>
      client.query(
        `INSERT INTO class_teachers (tenant_id, class_id, user_id) VALUES ($1, $2, $3)`,
        [tenant.id, id, teacher.id],
      ),
    );
    await upload(teacher);
  });
});

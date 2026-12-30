import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AssessmentDetail,
  AssessmentList,
  AssessmentUpdate,
  Attempt,
  ClassDetail,
  CourseDetail,
  Gradebook,
  PresetRoleKey,
  NewQuestion,
  QuestionList,
  ResultList,
  Review,
  Submission,
  TaskDetail,
  TaskList,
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

const NOBODY = '00000000-0000-7000-8000-000000000000';
const HOUR = 3_600_000;
let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Person;

beforeAll(async () => {
  app = await startApp();
  tenant = await freshTenant();
  owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
});
afterAll(() => app.close());

type Reply = ReturnType<Person['call']>;
type Place = keyof TestTenant['units'] | null;
const code = async (reply: Reply) => {
  const response = await reply;
  return [response.statusCode, response.body ? response.json<{ code?: string }>().code : undefined];
};
/** The body of an answer that must be a success. */
async function ok<T>(reply: Reply): Promise<T> {
  const response = await reply;
  expect(response.statusCode, response.body).toBeLessThan(300);
  return (response.body ? response.json() : undefined) as T;
}
const unit = (place: Place) => place && tenant.units[place];
const person = (preset: PresetRoleKey, place: Place = null) =>
  addPerson(app, tenant, [{ preset, place: unit(place) }]);
const at = (offset: number) => new Date(Date.now() + offset).toISOString();

async function course(place: Place = null): Promise<string> {
  const { id } = await ok<CourseDetail>(
    owner.call('POST', '/courses', { title: 'Algebra', orgUnitId: unit(place) }),
  );
  await ok(owner.call('PATCH', `/courses/${id}`, { status: 'published' }));
  return id;
}
const enroll = (courseId: string, ...people: Person[]) =>
  ok(owner.call('POST', `/courses/${courseId}/students`, { userIds: people.map((p) => p.id) }));

async function openClass(courseId: string, ...people: Person[]): Promise<string> {
  const { id } = await ok<ClassDetail>(
    owner.call('POST', '/classes', { courseId, name: 'Group A', startsOn: at(0).slice(0, 10) }),
  );
  if (people.length) {
    await ok(owner.call('POST', `/classes/${id}/students`, { userIds: people.map((p) => p.id) }));
  }
  return id;
}

const SINGLE: NewQuestion = {
  kind: 'single',
  text: '2 + 2',
  points: 2,
  explanation: 'Count on.',
  options: [
    { id: 'a', text: '4', correct: true },
    { id: 'b', text: '5', correct: false },
  ],
};
const MULTIPLE: NewQuestion = {
  kind: 'multiple',
  text: 'Even numbers',
  points: 3,
  explanation: '',
  options: [
    { id: 'a', text: '2', correct: true },
    { id: 'b', text: '3', correct: false },
    { id: 'c', text: '4', correct: true },
  ],
};
const TRUE_FALSE: NewQuestion = {
  kind: 'true_false',
  text: 'Zero is even',
  points: 1,
  explanation: '',
  correct: true,
};
const SHORT: NewQuestion = {
  kind: 'short',
  text: 'Capital of France',
  points: 1.5,
  explanation: '',
  accepted: ['Paris', 'City of Light'],
};
const ESSAY: NewQuestion = { kind: 'essay', text: 'Why?', points: 10, explanation: '' };

async function add(
  kind: 'quiz' | 'assignment',
  courseId: string,
  settings: AssessmentUpdate = {},
  questions: NewQuestion[] = kind === 'quiz' ? [SINGLE] : [],
  classId: string | null = null,
): Promise<AssessmentDetail> {
  const { id } = await ok<AssessmentDetail>(
    owner.call('POST', '/assessments', { courseId, classId, kind, title: 'Work' }),
  );
  for (const question of questions) {
    await ok(owner.call('POST', `/assessments/${id}/questions`, { question }));
  }
  return ok(owner.call('PATCH', `/assessments/${id}`, { published: true, ...settings }));
}

const start = (by: Person, id: string) =>
  ok<Submission>(by.call('POST', `/learning/assessments/${id}/submissions`));
const save = (by: Person, id: string, values: [string, unknown][], time = Date.now()) =>
  by.call('PUT', `/learning/submissions/${id}`, {
    answers: values.map(([questionId, value]) => ({ questionId, value, at: time })),
  });
const handIn = (by: Person, id: string) => by.call('POST', `/learning/submissions/${id}/hand-in`);
const mine = (by: Person, id: string) =>
  ok<Submission>(by.call('GET', `/learning/submissions/${id}`));
const task = (by: Person, id: string) =>
  ok<TaskDetail>(by.call('GET', `/learning/assessments/${id}`));
const review = (id: string) => ok<Review>(owner.call('GET', `/submissions/${id}`));

/** Lets time pass for an assessment and all work on it. */
const wait = (assessmentId: string, minutes: number) =>
  asOwner(tenant, async (client) => {
    await client.query(
      `UPDATE assessments SET opens_at = opens_at - $2 * interval '1 minute',
         due_at = due_at - $2 * interval '1 minute' WHERE id = $1`,
      [assessmentId, minutes],
    );
    await client.query(
      `UPDATE submissions SET started_at = started_at - $2 * interval '1 minute',
         ends_at = ends_at - $2 * interval '1 minute' WHERE assessment_id = $1`,
      [assessmentId, minutes],
    );
  });

let courseId: string;
let student: Person;
beforeEach(async () => {
  courseId = await course();
  student = await person('student');
  await enroll(courseId, student);
});

/** These routes have no permission of their own, so this table is written out by hand. */
describe('who may do what', () => {
  type Answer = 'yes' | 'no' | 'hidden';
  const STAFF = [
    'see',
    'change',
    'add question',
    'change question',
    'delete question',
    'order questions',
    'add from bank',
    'add file',
    'see results',
    'review',
    'mark',
    'extend',
    'delete',
    'add many questions',
    'add section',
    'change section',
    'delete section',
    'order sections',
    'move question',
    'cancel question',
    'give exception',
    'take exception',
    'see statistics',
    'see answers to question',
  ] as const;
  const COURSE = [
    'create for course',
    'see bank',
    'add to bank',
    'course grades',
    'see topics',
    'add many to bank',
  ] as const;
  const CLASS = ['create for class', 'class grades', 'add picture'] as const;
  const LEARN = [
    'see task',
    'start',
    'see own work',
    'save',
    'check answer',
    'hand in',
    'take back',
  ] as const;
  type Action =
    | (typeof STAFF)[number]
    | (typeof COURSE)[number]
    | (typeof CLASS)[number]
    | (typeof LEARN)[number];
  const ACTIONS: Action[] = [...STAFF, ...COURSE, ...CLASS, ...LEARN];
  const table = (staff: Answer, inCourse: Answer, inClass: Answer, learn: Answer) =>
    Object.fromEntries([
      ...STAFF.map((action) => [action, staff]),
      ...COURSE.map((action) => [action, inCourse]),
      ...CLASS.map((action) => [action, inClass]),
      ...LEARN.map((action) => [action, learn]),
    ]) as Record<Action, Answer>;
  const runs = table('yes', 'yes', 'yes', 'hidden');
  const classTeacher = { ...table('yes', 'hidden', 'yes', 'hidden'), 'add from bank': 'hidden' };
  const office = table('no', 'no', 'no', 'hidden');
  const nobody = table('hidden', 'hidden', 'hidden', 'hidden');
  // Only the first student did the work, so a classmate sees the task but not that work.
  const classmate = { ...nobody, 'see task': 'yes', start: 'yes' };

  type Tie = 'course_teachers' | 'class_teachers' | 'class' | 'course' | null;
  const EXPECTED: [string, PresetRoleKey, Place, Tie, Record<string, string>][] = [
    ['owner', 'owner', null, null, runs],
    ['manager of north-a', 'branch_manager', 'north-a', null, runs],
    ['manager of north-b', 'branch_manager', 'north-b', null, nobody],
    ['coordinator of north', 'academic_coordinator', 'north', null, runs],
    ['support staff of north-a', 'support_staff', 'north-a', null, office],
    ['teacher of the course', 'teacher', 'north-a', 'course_teachers', runs],
    ['teacher of the class', 'teacher', 'north-a', 'class_teachers', classTeacher],
    ['another teacher', 'teacher', 'north-a', null, nobody],
    ['accountant', 'accountant', null, null, nobody],
    ['student of the class', 'student', 'north-a', 'class', classmate],
    ['student of the course only', 'student', 'north-a', 'course', nobody],
    ['another student', 'student', 'north-a', null, nobody],
    ['former class teacher, now a student', 'student', 'north-a', 'class_teachers', nobody],
    ['parent of the student', 'parent', 'north-a', null, nobody],
  ];

  let place: string;
  let group: string;
  let quiz: AssessmentDetail;
  let work: string;
  let waiting: string;
  let bankQuestion: string;
  let section: string;
  let doer: Person;
  beforeAll(async () => {
    place = await course('north-a');
    doer = await person('student', 'north-a');
    group = (
      await ok<ClassDetail>(
        owner.call('POST', '/classes', {
          courseId: place,
          name: 'Group A',
          orgUnitId: unit('north-a'),
          startsOn: at(0).slice(0, 10),
        }),
      )
    ).id;
    await ok(owner.call('POST', `/classes/${group}/students`, { userIds: [doer.id] }));
    quiz = await add('quiz', place, { maxAttempts: 5 }, [SINGLE], group);
    quiz = await ok(owner.call('POST', `/assessments/${quiz.id}/sections`, { title: 'Part' }));
    section = quiz.sections[0]!.id;
    work = (await start(doer, quiz.id)).id;
    await ok(handIn(doer, work));
    waiting = (await start(doer, quiz.id)).id;
    bankQuestion = (
      await ok<{ id: string }>(owner.call('POST', `/courses/${place}/questions`, SINGLE))
    ).id;
  });

  // Each request is harmless, or stopped by something other than the rights.
  const requests: Record<Action, (p: Person) => Reply> = {
    see: (p) => p.call('GET', `/assessments/${quiz.id}`),
    change: (p) => p.call('PATCH', `/assessments/${quiz.id}`, { title: 'Work' }),
    'add question': (p) => p.call('POST', `/assessments/${quiz.id}/questions`, { question: ESSAY }),
    'change question': (p) => p.call('PUT', `/questions/${quiz.questions[0]!.id}`, SINGLE),
    'delete question': (p) => p.call('DELETE', `/questions/${quiz.questions[0]!.id}`),
    'order questions': (p) =>
      p.call('PUT', `/assessments/${quiz.id}/questions/order`, { questionIds: [NOBODY] }),
    'add from bank': async (p) => {
      // Not started, so that the rights to the bank are asked for.
      const fresh = await add('quiz', place, {}, [SINGLE], group);
      return p.call('POST', `/assessments/${fresh.id}/questions/from-bank`, {
        questionIds: [bankQuestion],
      });
    },
    'add file': (p) => p.call('POST', `/assessments/${quiz.id}/files`, { name: 'a.txt', size: 1 }),
    'see results': (p) => p.call('GET', `/assessments/${quiz.id}/results`),
    review: (p) => p.call('GET', `/submissions/${work}`),
    mark: (p) => p.call('PUT', `/submissions/${work}/marks`, { feedback: 'Good' }),
    extend: (p) => p.call('POST', `/submissions/${waiting}/extension`, { minutes: 1 }),
    delete: (p) => p.call('DELETE', `/assessments/${quiz.id}`),
    'add many questions': (p) =>
      p.call('POST', `/assessments/${quiz.id}/questions/many`, { questions: [ESSAY] }),
    'add section': (p) => p.call('POST', `/assessments/${quiz.id}/sections`, { title: 'A' }),
    'change section': (p) =>
      p.call('PUT', `/assessments/${quiz.id}/sections/${section}`, { title: 'Part' }),
    'delete section': (p) => p.call('DELETE', `/assessments/${quiz.id}/sections/${section}`),
    'order sections': (p) =>
      p.call('PUT', `/assessments/${quiz.id}/sections/order`, { sectionIds: [NOBODY] }),
    'move question': (p) =>
      p.call('PUT', `/questions/${quiz.questions[0]!.id}/section`, { sectionId: null }),
    'cancel question': (p) =>
      p.call('PUT', `/questions/${quiz.questions[0]!.id}/cancelled`, { cancelled: false }),
    'give exception': (p) =>
      p.call('PUT', `/assessments/${quiz.id}/exceptions/${doer.id}`, { maxAttempts: 5 }),
    'take exception': (p) => p.call('DELETE', `/assessments/${quiz.id}/exceptions/${doer.id}`),
    'see statistics': (p) => p.call('GET', `/assessments/${quiz.id}/statistics`),
    'see answers to question': (p) =>
      p.call('GET', `/assessments/${quiz.id}/questions/${quiz.questions[0]!.id}/answers`),
    'see topics': (p) => p.call('GET', `/courses/${place}/question-topics`),
    'add many to bank': (p) =>
      p.call('POST', `/courses/${place}/questions/many`, { questions: [ESSAY] }),
    'add picture': (p) =>
      p.call('POST', `/courses/${place}/pictures/files`, { name: 'a.png', size: 1 }),
    'check answer': (p) =>
      p.call('POST', `/learning/submissions/${waiting}/questions/${quiz.questions[0]!.id}/check`, {
        value: null,
      }),
    'create for course': (p) =>
      p.call('POST', '/assessments', { courseId: place, kind: 'quiz', title: 'New' }),
    'create for class': (p) =>
      p.call('POST', '/assessments', {
        courseId: place,
        classId: group,
        kind: 'quiz',
        title: 'New',
      }),
    'see bank': (p) => p.call('GET', `/courses/${place}/questions`),
    'add to bank': (p) => p.call('POST', `/courses/${place}/questions`, ESSAY),
    'course grades': (p) => p.call('GET', `/grades?courseId=${place}`),
    'class grades': (p) => p.call('GET', `/grades?courseId=${place}&classId=${group}`),
    'see task': (p) => p.call('GET', `/learning/assessments/${quiz.id}`),
    start: (p) => p.call('POST', `/learning/assessments/${quiz.id}/submissions`),
    'see own work': (p) => p.call('GET', `/learning/submissions/${work}`),
    save: (p) => save(p, waiting, []),
    'hand in': (p) => handIn(p, waiting),
    'take back': (p) => p.call('DELETE', `/learning/submissions/${waiting}/hand-in`),
  };

  it.each(EXPECTED)('%s', async (_name, preset, where, tie, expected) => {
    const someone = await person(preset, where);
    if (tie === 'class') {
      await ok(owner.call('POST', `/classes/${group}/students`, { userIds: [someone.id] }));
    } else if (tie === 'course') await enroll(place, someone);
    else if (tie) {
      const [column, id] = tie === 'class_teachers' ? ['class_id', group] : ['course_id', place];
      await asOwner(tenant, (client) =>
        client.query(`INSERT INTO ${tie} (tenant_id, ${column}, user_id) VALUES ($1, $2, $3)`, [
          tenant.id,
          id,
          someone.id,
        ]),
      );
    }
    if (preset === 'parent') {
      await asOwner(tenant, (client) =>
        client.query(
          `INSERT INTO guardianships (tenant_id, guardian_id, student_id)
           SELECT $1, $2, user_id FROM submissions WHERE id = $3`,
          [tenant.id, someone.id, work],
        ),
      );
    }
    const found: Partial<Record<Action, string>> = {};
    for (const action of ACTIONS) {
      const response = await requests[action](someone);
      const status = response.statusCode;
      expect(status).toBeLessThan(500);
      found[action] = status === 404 ? 'hidden' : status === 403 ? 'no' : 'yes';
    }
    expect(found).toEqual(expected);

    const list = await ok<AssessmentList>(someone.call('GET', `/assessments?classId=${group}`));
    expect(list.items.some(({ id }) => id === quiz.id)).toBe(expected.see === 'yes');
    const tasks = await ok<TaskList>(someone.call('GET', '/learning/assessments'));
    expect(tasks.items.some(({ id }) => id === quiz.id)).toBe(expected['see task'] === 'yes');
  });

  it('keeps tenants apart', async () => {
    const other = await freshTenant();
    const stranger = await addPerson(app, other, [{ preset: 'owner' }]);
    for (const action of ACTIONS) {
      if (action === 'add from bank') continue;
      expect([action, (await requests[action](stranger)).statusCode]).toEqual([action, 404]);
    }
    const list = await ok<AssessmentList>(stranger.call('GET', '/assessments'));
    expect(list.items).toEqual([]);
    const own = await ok<CourseDetail>(stranger.call('POST', '/courses', { title: 'Mine' }));
    expect(
      await code(
        stranger.call('POST', '/assessments', {
          courseId: own.id,
          classId: group,
          kind: 'quiz',
          title: 'x',
        }),
      ),
    ).toEqual([404, 'class_not_found']);
  });

  it('does not let someone who is not signed in do anything', async () => {
    const nobodyAtAll = {
      ...owner,
      call: (method: string, url: string, payload?: object) =>
        app.inject({
          method: method as 'GET',
          url: `/api/v1${url}`,
          headers: { host: tenant.host },
          ...(payload && { payload }),
        }),
    } as Person;
    for (const action of ACTIONS) {
      expect((await requests[action](nobodyAtAll)).statusCode).toBe(401);
    }
  });
});

describe('assignments', () => {
  async function upload(by: Person, target: string, name: string, content = 'Hello') {
    const started = await ok<{ id: string; url: string }>(
      by.call('POST', `${target}/files`, { name, size: Buffer.byteLength(content) }),
    );
    if (started.url.startsWith('/')) {
      const sent = await app.inject({
        method: 'PUT',
        url: started.url,
        headers: {
          host: tenant.host,
          cookie: by.cookie,
          'content-type': 'application/octet-stream',
        },
        payload: content,
      });
      expect(sent.statusCode).toBe(204);
    } else await fetch(started.url, { method: 'PUT', body: content });
    return started.id;
  }
  const finish = (by: Person, id: string) => by.call('POST', `/files/${id}/complete`);
  const open = (by: Person, id: string) => by.call('GET', `/files/${id}/content`);

  it('goes from the student to the teacher and back with a mark', async () => {
    const work = await add('assignment', courseId, { maxPoints: 20, body: 'Write a page.' });
    const sheet = await upload(owner, `/assessments/${work.id}`, 'sheet.txt');
    await ok(finish(owner, sheet));
    expect(await task(student, work.id)).toMatchObject({
      state: 'open',
      canStart: true,
      body: 'Write a page.',
      files: [{ id: sheet }],
    });
    expect((await open(student, sheet)).statusCode).toBeLessThan(400);

    const { id } = await start(student, work.id);
    expect((await start(student, work.id)).id).toBe(id);
    expect(await code(handIn(student, id))).toEqual([422, 'work_empty']);
    const target = `/learning/submissions/${id}`;
    const file = await upload(student, target, 'mine.txt');
    await ok(finish(student, file));
    await ok(student.call('PUT', target, { body: 'My page' }));

    // The teacher sees nothing of it before it is handed in.
    expect(await code(owner.call('GET', `/submissions/${id}`))).toEqual([409, 'not_handed_in']);
    expect((await open(owner, file)).statusCode).toBe(404);
    const slow = await upload(student, target, 'slow.txt');
    expect(await ok(handIn(student, id))).toMatchObject({ status: 'submitted', late: false });
    // An upload that was still on its way does not slip in.
    expect(await code(finish(student, slow))).toEqual([409, 'handed_in_already']);
    expect(await code(student.call('DELETE', `/files/${file}`))).toEqual([
      409,
      'handed_in_already',
    ]);
    expect(await code(student.call('PUT', target, { body: 'More' }))).toEqual([
      409,
      'handed_in_already',
    ]);
    expect(await review(id)).toMatchObject({
      body: 'My page',
      files: [{ id: file }],
      student: { id: student.id },
    });
    expect((await open(owner, file)).statusCode).toBeLessThan(400);
    const classmate = await person('student');
    await enroll(courseId, classmate);
    expect((await open(classmate, file)).statusCode).toBe(404);

    const [listed] = (
      await ok<AssessmentList>(owner.call('GET', `/assessments?toMark=true&courseId=${courseId}`))
    ).items;
    expect(listed).toMatchObject({ id: work.id, toMark: 1 });

    // Feedback without points is a draft.
    await ok(owner.call('PUT', `/submissions/${id}/marks`, { feedback: 'Almost' }));
    expect(await mine(student, id)).toMatchObject({
      status: 'submitted',
      feedback: '',
      points: null,
    });
    expect(await code(owner.call('PUT', `/submissions/${id}/marks`, { points: 21 }))).toEqual([
      422,
      'too_many_points',
    ]);
    await ok(owner.call('PUT', `/submissions/${id}/marks`, { points: 17.5, feedback: 'Good' }));
    expect(await mine(student, id)).toMatchObject({
      status: 'marked',
      feedback: 'Good',
      points: 17.5,
      maxPoints: 20,
    });
    expect(await code(student.call('DELETE', `${target}/hand-in`))).toEqual([
      409,
      'handed_in_already',
    ]);
    expect(await code(owner.call('PATCH', `/assessments/${work.id}`, { maxPoints: 10 }))).toEqual([
      422,
      'too_many_points',
    ]);

    // Giving it back opens it again, and the old mark is gone.
    await ok(owner.call('POST', `/submissions/${id}/extension`, { minutes: 60 }));
    expect(await mine(student, id)).toMatchObject({ status: 'active', points: null });
    await ok(student.call('PUT', target, { body: 'Better' }));
    await ok(handIn(student, id));
    expect((await review(id)).points).toBeNull();
  });

  it('can be taken back until it closes, and is late only when that is allowed', async () => {
    const settings = { opensAt: at(-HOUR), dueAt: at(HOUR) };
    const strict = await add('assignment', courseId, { ...settings, acceptLate: false });
    const lenient = await add('assignment', courseId, { ...settings, acceptLate: true });
    for (const { id: assessmentId } of [strict, lenient]) {
      const { id } = await start(student, assessmentId);
      await ok(student.call('PUT', `/learning/submissions/${id}`, { body: 'Text' }));
      await ok(handIn(student, id));
      expect(await ok(student.call('DELETE', `/learning/submissions/${id}/hand-in`))).toMatchObject(
        { status: 'active', submittedAt: null },
      );
      await wait(assessmentId, 90);
    }
    const [strictWork, lenientWork] = [
      (await task(student, strict.id)).attempts[0]!.id,
      (await task(student, lenient.id)).attempts[0]!.id,
    ];
    expect((await task(student, strict.id)).state).toBe('missed');
    expect(await code(handIn(student, strictWork))).toEqual([409, 'time_over']);
    expect(
      await code(student.call('PUT', `/learning/submissions/${strictWork}`, { body: 'x' })),
    ).toEqual([409, 'time_over']);
    expect(await ok(handIn(student, lenientWork))).toMatchObject({ late: true });

    // More time for this student only, and then it is not late.
    await ok(owner.call('POST', `/submissions/${strictWork}/extension`, { minutes: 1440 }));
    expect(await ok(handIn(student, strictWork))).toMatchObject({ late: false });
    const late = await person('student');
    await enroll(courseId, late);
    expect(await code(late.call('POST', `/learning/assessments/${strict.id}/submissions`))).toEqual(
      [409, 'time_over'],
    );
  });

  it('takes at most ten files', async () => {
    const work = await add('assignment', courseId);
    const { id } = await start(student, work.id);
    const target = `/learning/submissions/${id}/files`;
    for (let i = 0; i < 10; i++) await ok(student.call('POST', target, { name: 'a.txt', size: 1 }));
    expect(await code(student.call('POST', target, { name: 'a.txt', size: 1 }))).toEqual([
      409,
      'too_many_files',
    ]);
  });
});

describe('settings', () => {
  it('refuses what cannot be right', async () => {
    const { id } = await ok<AssessmentDetail>(
      owner.call('POST', '/assessments', { courseId, kind: 'quiz', title: 'Q' }),
    );
    const change = (input: AssessmentUpdate) =>
      code(owner.call('PATCH', `/assessments/${id}`, input));
    expect(await change({ published: true })).toEqual([422, 'no_questions']);
    expect(await change({ showResults: 'after_due' })).toEqual([422, 'due_required']);
    expect(await change({ opensAt: at(HOUR), dueAt: at(0) })).toEqual([
      422,
      'closes_before_opening',
    ]);
    expect((await change({ timeLimitMinutes: 0 }))[0]).toBe(400);
    for (const question of [
      { ...SINGLE, options: MULTIPLE.kind === 'multiple' ? MULTIPLE.options : [] },
      {
        ...MULTIPLE,
        options: [
          { text: 'a', correct: false },
          { text: 'b', correct: false },
        ],
      },
      { ...SHORT, accepted: [] },
      { ...ESSAY, points: -1 },
      { ...ESSAY, points: 0.1 },
    ]) {
      expect(
        (await code(owner.call('POST', `/assessments/${id}/questions`, { question })))[0],
      ).toBe(400);
    }
    const otherClass = await openClass(await course());
    expect(
      await code(
        owner.call('POST', '/assessments', {
          courseId,
          classId: otherClass,
          kind: 'quiz',
          title: 'Q',
        }),
      ),
    ).toEqual([422, 'class_not_in_course']);
    const assignment = await add('assignment', courseId);
    expect(
      await code(
        owner.call('POST', `/assessments/${assignment.id}/questions`, { question: ESSAY }),
      ),
    ).toEqual([409, 'not_a_quiz']);
  });

  it('stays hidden until it is published, and tells little until it opens', async () => {
    const quiz = await add('quiz', courseId, { published: false, body: 'Chapter 3' });
    expect((await student.call('GET', `/learning/assessments/${quiz.id}`)).statusCode).toBe(404);
    await ok(
      owner.call('PATCH', `/assessments/${quiz.id}`, { published: true, opensAt: at(HOUR) }),
    );
    const { id: file } = await ok<{ id: string }>(
      owner.call('POST', `/assessments/${quiz.id}/files`, { name: 'a.txt', size: 1 }),
    );
    await asOwner(tenant, (client) =>
      client.query('UPDATE files SET ready = true WHERE id = $1', [file]),
    );
    expect(await task(student, quiz.id)).toMatchObject({
      state: 'upcoming',
      canStart: false,
      body: '',
      files: [],
    });
    expect((await student.call('GET', `/files/${file}/content`)).statusCode).toBe(404);
    expect(
      await code(student.call('POST', `/learning/assessments/${quiz.id}/submissions`)),
    ).toEqual([409, 'not_open_yet']);
    await wait(quiz.id, 61);
    expect(await task(student, quiz.id)).toMatchObject({ state: 'open', body: 'Chapter 3' });
  });

  it('cannot go away once someone has started', async () => {
    const group = await openClass(courseId, student);
    const quiz = await add('quiz', courseId, {}, [SINGLE], group);
    await start(student, quiz.id);
    expect(await code(owner.call('DELETE', `/assessments/${quiz.id}`))).toEqual([
      409,
      'assessment_in_use',
    ]);
    expect(
      await code(owner.call('PATCH', `/assessments/${quiz.id}`, { published: false })),
    ).toEqual([409, 'assessment_in_use']);
    expect(await code(owner.call('DELETE', `/classes/${group}`))).toEqual([409, 'class_in_use']);

    const unused = await add('quiz', courseId);
    await ok(owner.call('POST', `/assessments/${unused.id}/files`, { name: 'a.txt', size: 1 }));
    await ok(owner.call('DELETE', `/assessments/${unused.id}`));
    expect((await owner.call('GET', `/assessments/${unused.id}`)).statusCode).toBe(404);
    const empty = await course();
    const inside = await add('quiz', empty);
    await ok(owner.call('POST', `/assessments/${inside.id}/files`, { name: 'a.txt', size: 1 }));
    await ok(owner.call('DELETE', `/courses/${empty}`));
  });

  it('writes important steps to the audit log', async () => {
    const quiz = await add('quiz', courseId, { timeLimitMinutes: 10 });
    const { id } = await start(student, quiz.id);
    await ok(owner.call('POST', `/submissions/${id}/extension`, { minutes: 5 }));
    await ok(handIn(student, id));
    await ok(owner.call('PUT', `/submissions/${id}/marks`, { feedback: 'Well' }));
    const { rows } = await asOwner(tenant, (client) =>
      client.query<{ action: string }>(
        `SELECT action FROM audit_logs WHERE target_id = $1 OR details->>'assessmentId' = $1::text
         ORDER BY id`,
        [quiz.id],
      ),
    );
    expect(rows.map(({ action }) => action)).toEqual([
      'assessment.created',
      'assessment.updated',
      'submission.extended',
      'submission.marked',
    ]);
  });
});

describe('the question bank', () => {
  it('gives quizzes copies of their own', async () => {
    const made = await ok<{ id: string }>(
      owner.call('POST', `/courses/${courseId}/questions`, SINGLE),
    );
    const quiz = await add('quiz', courseId, { published: false }, []);
    const copied = await ok<AssessmentDetail>(
      owner.call('POST', `/assessments/${quiz.id}/questions/from-bank`, { questionIds: [made.id] }),
    );
    expect(copied).toMatchObject({ maxPoints: 2, questions: [{ question: { text: '2 + 2' } }] });
    await ok(owner.call('PUT', `/questions/${made.id}`, { ...SINGLE, text: '3 + 1' }));
    const after = await ok<AssessmentDetail>(owner.call('GET', `/assessments/${quiz.id}`));
    expect(after.questions[0]!.question.text).toBe('2 + 2');

    await ok(
      owner.call('POST', `/assessments/${quiz.id}/questions`, { question: ESSAY, keep: true }),
    );
    const bank = await ok<QuestionList>(owner.call('GET', `/courses/${courseId}/questions`));
    expect(bank.items.map(({ question }) => question.text)).toEqual(['Why?', '3 + 1']);
    const found = await ok<QuestionList>(
      owner.call('GET', `/courses/${courseId}/questions?search=WHY`),
    );
    expect(found.items).toHaveLength(1);
    await ok(owner.call('DELETE', `/questions/${made.id}`));

    // Neither a question of another course, nor one that is in a quiz.
    const elsewhere = await ok<{ id: string }>(
      owner.call('POST', `/courses/${await course()}/questions`, SINGLE),
    );
    for (const id of [elsewhere.id, after.questions[0]!.id]) {
      expect(
        await code(
          owner.call('POST', `/assessments/${quiz.id}/questions/from-bank`, { questionIds: [id] }),
        ),
      ).toEqual([404, 'question_not_found']);
    }
  });

  it('puts questions in order and adds up their points', async () => {
    const quiz = await add('quiz', courseId, {}, [SINGLE, SHORT, ESSAY]);
    expect(quiz.maxPoints).toBe(13.5);
    const ids = quiz.questions.map(({ id }) => id).reverse();
    const order = (questionIds: string[]) =>
      owner.call('PUT', `/assessments/${quiz.id}/questions/order`, { questionIds });
    expect((await ok<AssessmentDetail>(order(ids))).questions.map(({ id }) => id)).toEqual(ids);
    expect(await code(order(ids.slice(1)))).toEqual([409, 'questions_changed']);
    await ok(owner.call('DELETE', `/questions/${ids[0]}`));
    await ok(owner.call('DELETE', `/questions/${ids[1]}`));
    expect(await ok(owner.call('GET', `/assessments/${quiz.id}`))).toMatchObject({ maxPoints: 2 });
    expect(await code(owner.call('DELETE', `/questions/${ids[2]}`))).toEqual([
      409,
      'last_question',
    ]);
  });
});

describe('quizzes', () => {
  it('marks every kind of question', async () => {
    const quiz = await add('quiz', courseId, { maxAttempts: 20 }, [
      SINGLE,
      MULTIPLE,
      TRUE_FALSE,
      SHORT,
    ]);
    const [single, multiple, yesNo, short] = quiz.questions.map(({ id }) => id) as [
      string,
      string,
      string,
      string,
    ];
    const total = async (values: [string, unknown][]) => {
      const { id } = await start(student, quiz.id);
      if (values.length) await ok(save(student, id, values));
      const { status, points } = await ok<Submission>(handIn(student, id));
      expect(status).toBe('marked');
      return points;
    };
    expect(await total([])).toBe(0);
    expect(
      await total([
        [single, 'a'],
        [multiple, ['c', 'a']],
        [yesNo, true],
        [short, '  PARIS '],
      ]),
    ).toBe(7.5);
    expect(await total([[single, 'b']])).toBe(0);
    expect(await total([[multiple, ['a']]])).toBe(0);
    expect(await total([[multiple, ['a', 'b', 'c']]])).toBe(0);
    expect(await total([[yesNo, false]])).toBe(0);
    expect(await total([[short, 'city   of light']])).toBe(1.5);
    expect(await total([[short, 'Rome']])).toBe(0);
    // An answer can be taken away again.
    const { id } = await start(student, quiz.id);
    await ok(save(student, id, [[single, 'a']], Date.now() - 5));
    await ok(save(student, id, [[single, null]]));
    expect((await ok<Submission>(handIn(student, id))).points).toBe(0);

    const next = await start(student, quiz.id);
    for (const wrong of [
      [single, 'z'],
      [single, ['a']],
      [multiple, 'a'],
      [yesNo, 'true'],
      [short, true],
      [NOBODY, 'a'],
    ] as [string, unknown][]) {
      expect(await code(save(student, next.id, [wrong]))).toEqual([422, 'wrong_answer_kind']);
    }
  });

  it('shows the best attempt, in the lists of students, parents and teachers', async () => {
    const quiz = await add('quiz', courseId, { maxAttempts: 2 });
    const [question] = quiz.questions;
    for (const value of ['a', 'b']) {
      const { id } = await start(student, quiz.id);
      await ok(save(student, id, [[question!.id, value]]));
      await ok(handIn(student, id));
    }
    expect(
      await code(student.call('POST', `/learning/assessments/${quiz.id}/submissions`)),
    ).toEqual([409, 'no_attempts_left']);
    expect(await task(student, quiz.id)).toMatchObject({
      state: 'marked',
      points: 2,
      canStart: false,
    });
    const parent = await person('parent');
    const child = `/learning/children/${student.id}/assessments`;
    expect((await parent.call('GET', child)).statusCode).toBe(404);
    await asOwner(tenant, (client) =>
      client.query(
        'INSERT INTO guardianships (tenant_id, guardian_id, student_id) VALUES ($1, $2, $3)',
        [tenant.id, parent.id, student.id],
      ),
    );
    expect((await ok<TaskList>(parent.call('GET', child))).items).toMatchObject([
      { id: quiz.id, state: 'marked', points: 2, maxPoints: 2 },
    ]);
    const grades = await ok<Gradebook>(owner.call('GET', `/grades?courseId=${courseId}`));
    expect(grades.assessments).toMatchObject([{ id: quiz.id, maxPoints: 2 }]);
    expect(grades.items).toMatchObject([{ id: student.id, points: { [quiz.id]: 2 } }]);
    const results = await ok<ResultList>(owner.call('GET', `/assessments/${quiz.id}/results`));
    expect(results.items[0]!.attempts.map(({ points }) => points)).toEqual([2, 0]);
  });

  it('shows a teacher of one class only the grades of that class', async () => {
    const group = await openClass(courseId, student);
    const inClass = await add('quiz', courseId, {}, [SINGLE], group);
    const inCourse = await add('quiz', courseId);
    const outside = await person('student');
    await enroll(courseId, outside);
    const teacher = await person('teacher');
    await ok(owner.call('PUT', `/classes/${group}/teachers/${teacher.id}`));
    const seen = async (by: Person) => {
      const book = await ok<Gradebook>(
        by.call('GET', `/grades?courseId=${courseId}&classId=${group}`),
      );
      expect(book.items.map(({ id }) => id)).toEqual([student.id]);
      return book.assessments.map(({ id }) => id);
    };
    expect(await seen(teacher)).toEqual([inClass.id]);
    expect(await seen(owner)).toEqual([inClass.id, inCourse.id]);
    expect((await outside.call('GET', `/learning/assessments/${inClass.id}`)).statusCode).toBe(404);
  });

  it('lets a person mark essays, and overrule the system', async () => {
    const quiz = await add('quiz', courseId, {}, [SINGLE, ESSAY]);
    const [single, essay] = quiz.questions.map(({ id }) => id) as [string, string];
    const { id } = await start(student, quiz.id);
    await ok(
      save(student, id, [
        [single, 'b'],
        [essay, 'Because.'],
      ]),
    );
    expect(await ok(handIn(student, id))).toMatchObject({ status: 'submitted', points: null });
    const mark = (answers: object[]) => owner.call('PUT', `/submissions/${id}/marks`, { answers });
    expect(await code(mark([{ questionId: essay, points: 10.25 }]))).toEqual([
      422,
      'too_many_points',
    ]);
    expect(await code(mark([{ questionId: NOBODY, points: 1 }]))).toEqual([
      422,
      'question_not_found',
    ]);
    await ok(mark([{ questionId: essay, points: 8, feedback: 'Nice' }]));
    expect(await mine(student, id)).toMatchObject({
      status: 'marked',
      points: 8,
      questions: [{ result: { points: 0 } }, { result: { points: 8, feedback: 'Nice' } }],
    });
    await ok(mark([{ questionId: single, points: 1 }]));
    expect((await review(id)).points).toBe(9);
    // Null leaves it to the system again.
    await ok(mark([{ questionId: single, points: null }]));
    expect((await review(id)).points).toBe(8);
    await ok(mark([{ questionId: essay, points: null }]));
    expect(await review(id)).toMatchObject({ status: 'submitted', points: null });
  });

  it('needs nobody to mark an essay that was left empty', async () => {
    const quiz = await add('quiz', courseId, {}, [ESSAY]);
    const { id } = await start(student, quiz.id);
    await ok(save(student, id, [[quiz.questions[0]!.id, '  ']]));
    expect(await ok(handIn(student, id))).toMatchObject({ status: 'marked', points: 0 });
  });

  it('marks again when a question is corrected', async () => {
    const quiz = await add('quiz', courseId, { maxAttempts: 2 }, [SINGLE, SHORT]);
    const [single, short] = quiz.questions.map(({ id }) => id) as [string, string];
    const first = await start(student, quiz.id);
    await ok(
      save(student, first.id, [
        [single, 'b'],
        [short, 'Lutetia'],
      ]),
    );
    await ok(handIn(student, first.id));
    const second = await start(student, quiz.id);
    await ok(save(student, second.id, [[single, 'b']]));
    const fix = (id: string, question: NewQuestion) =>
      owner.call('PUT', `/questions/${id}`, question);
    await ok(
      fix(single, {
        ...SINGLE,
        points: 4,
        options: [
          { id: 'a', text: '4', correct: false },
          { id: 'b', text: '5', correct: true },
        ],
      }),
    );
    expect(await review(first.id)).toMatchObject({ status: 'marked', points: 4, maxPoints: 5.5 });
    await ok(fix(short, { ...SHORT, accepted: ['Paris', 'Lutetia'] }));
    expect((await review(first.id)).points).toBe(5.5);
    expect((await ok<Submission>(handIn(student, second.id))).points).toBe(4);

    // A mark from a person stays, but not above the new maximum.
    const byHand = { answers: [{ questionId: single, points: 3 }] };
    await ok(owner.call('PUT', `/submissions/${first.id}/marks`, byHand));
    await ok(fix(single, { ...SINGLE, points: 2.5 }));
    expect((await review(first.id)).points).toBe(4);

    for (const change of [
      fix(single, ESSAY),
      fix(single, {
        ...SINGLE,
        options: [
          { id: 'a', text: '4', correct: true },
          { text: 'new', correct: false },
        ],
      }),
      owner.call('POST', `/assessments/${quiz.id}/questions`, { question: ESSAY }),
      owner.call('DELETE', `/questions/${single}`),
      owner.call('PUT', `/assessments/${quiz.id}/questions/order`, {
        questionIds: [short, single],
      }),
    ]) {
      expect(await code(change)).toEqual([409, 'quiz_started']);
    }
  });

  it('keeps an answer exactly as it was given, also when it looks like a number', async () => {
    const texts = ['42', '007', 'true', 'null', '1e999', '"Paris"', '[1]'];
    // Ids like these come up by chance.
    const options = ['0e184274', '629e1048', '12345678'].map((id) => ({
      id,
      text: id,
      correct: id === '629e1048',
    }));
    const quiz = await add('quiz', courseId, {}, [
      { ...SINGLE, options },
      ...texts.map((text): NewQuestion => ({ ...SHORT, text, accepted: [text] })),
    ]);
    const ids = quiz.questions.map(({ id }) => id);
    const given = ['629e1048', ...texts];
    const attempt = await start(student, quiz.id);
    await ok(
      save(
        student,
        attempt.id,
        ids.map((id, index) => [id, given[index]]),
      ),
    );
    const answersOf = async () =>
      (await mine(student, attempt.id)).questions.map(({ answer }) => answer);
    expect(await answersOf()).toEqual(given);

    const { points, maxPoints } = await ok<Submission>(handIn(student, attempt.id));
    expect(points).toBe(maxPoints);
    // A correction marks what was saved once more.
    await ok(
      owner.call('PUT', `/questions/${ids[1]}`, {
        ...SHORT,
        text: '42',
        accepted: ['42', 'forty-two'],
      }),
    );
    expect(await mine(student, attempt.id)).toMatchObject({ points });
  });

  it('marks answers correctly that arrive while a question is being corrected', async () => {
    const quiz = await add('quiz', courseId);
    const [question] = quiz.questions;
    const people = await Promise.all(Array.from({ length: 6 }, () => person('student')));
    await enroll(courseId, ...people);
    const work = await Promise.all(
      people.map(async (by) => ({ by, id: (await start(by, quiz.id)).id })),
    );
    const other = {
      ...SINGLE,
      options: [
        { id: 'a', text: '4', correct: false },
        { id: 'b', text: '5', correct: true },
      ],
    };
    await Promise.all([
      ...work.map(({ by, id }) => ok(save(by, id, [[question!.id, 'b']]))),
      ok(owner.call('PUT', `/questions/${question!.id}`, other)),
    ]);
    for (const { by, id } of work) expect((await ok<Submission>(handIn(by, id))).points).toBe(2);
  });

  it('mixes questions and options, the same way each time', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...MULTIPLE, text: `Q${i}` }));
    const quiz = await add('quiz', courseId, { shuffle: true }, many);
    const other = await person('student');
    await enroll(courseId, other);
    const order = ({ questions }: Submission) => questions.map(({ text }) => text).join();
    const [mineNow, theirs] = [await start(student, quiz.id), await start(other, quiz.id)];
    expect(order(await mine(student, mineNow.id))).toBe(order(mineNow));
    expect(order(mineNow)).not.toBe(order(theirs));
    expect([...mineNow.questions.map(({ text }) => text)].sort()).toEqual(
      many.map(({ text }) => text).sort(),
    );
  });
});

describe('what students can find out', () => {
  const secrets = ['correct', 'explanation', 'Count on', 'accepted', 'Paris', 'solution":{'];
  const leaks = (value: unknown) => secrets.filter((one) => JSON.stringify(value).includes(one));

  it('never sends the right answers before they may be seen', async () => {
    const quiz = await add(
      'quiz',
      courseId,
      { dueAt: at(HOUR), showResults: 'after_due', maxAttempts: 2 },
      [SINGLE, SHORT],
    );
    const { id, ...paper } = await start(student, quiz.id);
    expect(leaks(paper)).toEqual([]);
    expect(leaks(await task(student, quiz.id))).toEqual([]);
    await ok(save(student, id, [[quiz.questions[0]!.id, 'a']]));
    const done = await ok<Submission>(handIn(student, id));
    expect(done).toMatchObject({ status: 'submitted', points: null, questions: [] });
    expect(await task(student, quiz.id)).toMatchObject({
      state: 'submitted',
      points: null,
      attempts: [{ status: 'submitted', points: null }],
    });
    // The teacher knows already.
    expect((await review(id)).points).toBe(2);

    // Someone with more time is still working, so the others wait.
    const slow = await person('student');
    await enroll(courseId, slow);
    const { id: theirs } = await start(slow, quiz.id);
    await ok(owner.call('POST', `/submissions/${theirs}/extension`, { minutes: 60 }));
    await wait(quiz.id, 70);
    expect((await mine(student, id)).status).toBe('submitted');
    await ok(handIn(slow, theirs));
    const seen = await mine(student, id);
    expect(seen).toMatchObject({ status: 'marked', points: 2 });
    expect(seen.questions[0]!.result!.solution).toEqual({
      correct: ['a'],
      matches: {},
      explanation: 'Count on.',
    });
  });

  it('shows the right answers at once only when no attempt is left', async () => {
    const quiz = await add('quiz', courseId, { maxAttempts: 2 }, [SINGLE, SHORT]);
    const first = await start(student, quiz.id);
    const done = await ok<Submission>(handIn(student, first.id));
    expect(done).toMatchObject({ status: 'marked', points: 0 });
    expect(leaks(done)).toEqual([]);
    const second = await start(student, quiz.id);
    expect(leaks(await mine(student, first.id))).toEqual([]);
    expect(leaks(await ok(handIn(student, second.id)))).not.toEqual([]);

    const secret = await add('quiz', courseId, { showAnswers: false }, [SINGLE, SHORT]);
    const { id } = await start(student, secret.id);
    expect(leaks(await ok(handIn(student, id)))).toEqual([]);
  });
});

describe('time', () => {
  const minutesLeft = ({ endsAt }: { endsAt: string | null }) =>
    endsAt === null ? null : Math.round((Date.parse(endsAt) - Date.now()) / 60_000);

  it('ends an attempt at its limit or when the exam closes', async () => {
    const quiz = await add('quiz', courseId, { timeLimitMinutes: 30, dueAt: at(HOUR) });
    expect(minutesLeft(await start(student, quiz.id))).toBe(30);
    await wait(quiz.id, 50);
    const late = await person('student');
    await enroll(courseId, late);
    expect(minutesLeft(await start(late, quiz.id))).toBe(10);
  });

  it('accepts answers a little late, and then hands in by itself', async () => {
    const quiz = await add('quiz', courseId, { timeLimitMinutes: 30 });
    const [question] = quiz.questions;
    const { id } = await start(student, quiz.id);
    await wait(quiz.id, 30.2);
    await ok(save(student, id, [[question!.id, 'a']]));
    await wait(quiz.id, 1);
    expect(await code(save(student, id, [[question!.id, 'b']]))).toEqual([409, 'time_over']);
    const done = await mine(student, id);
    expect(done).toMatchObject({ status: 'marked', points: 2 });
    expect(done.submittedAt).toBe(done.endsAt);
    // Handing it in now is no error, and changes nothing.
    expect(await ok(handIn(student, id))).toMatchObject({
      submittedAt: done.submittedAt,
      points: 2,
    });
  });

  it('counts an attempt that nobody ended, wherever the results are read', async () => {
    const read: [string, (quiz: string, by: Person) => Promise<unknown>][] = [
      ['results', (quiz) => ok(owner.call('GET', `/assessments/${quiz}/results`))],
      ['grades', () => ok(owner.call('GET', `/grades?courseId=${courseId}`))],
      ['list', () => ok(owner.call('GET', `/assessments?courseId=${courseId}`))],
      ['tasks', (_quiz, by) => ok(by.call('GET', '/learning/assessments'))],
    ];
    for (const [name, look] of read) {
      const quiz = await add('quiz', courseId, { timeLimitMinutes: 5 });
      const { id } = await start(student, quiz.id);
      await ok(save(student, id, [[quiz.questions[0]!.id, 'a']]));
      await wait(quiz.id, 10);
      await look(quiz.id, student);
      const { rows } = await asOwner(tenant, (client) =>
        client.query('SELECT status, points::float FROM submissions WHERE id = $1', [id]),
      );
      expect([name, rows[0]]).toEqual([name, { status: 'marked', points: 2 }]);
    }
  });

  it('spreads the start of a very large exam', async () => {
    const spread = async (id: string) => (await task(student, id)).startSpreadSeconds;
    const soon = await add('quiz', courseId, { opensAt: at(HOUR / 2) });
    expect(await spread(soon.id)).toBe(0);
    await asOwner(tenant, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO users (tenant_id, display_name, username, status, password_hash)
         SELECT $1, 'Student', 'many-' || n, 'active', 'nobody signs in'
         FROM generate_series(1, 450) n RETURNING id`,
        [tenant.id],
      );
      await client.query(
        `INSERT INTO enrollments (tenant_id, course_id, user_id) SELECT $1, $2, unnest($3::uuid[])`,
        [tenant.id, courseId, rows.map(({ id }) => id)],
      );
    });
    expect(await spread(soon.id)).toBe(3);
    // Without an opening moment nobody starts together, and long before it nobody waits.
    expect(await spread((await add('quiz', courseId)).id)).toBe(0);
    expect(await spread((await add('quiz', courseId, { opensAt: at(5 * HOUR) })).id)).toBe(0);
  });

  it('gives more time to one student, and to everyone', async () => {
    const quiz = await add('quiz', courseId, { timeLimitMinutes: 30, dueAt: at(HOUR) });
    const { id } = await start(student, quiz.id);
    await ok(owner.call('POST', `/submissions/${id}/extension`, { minutes: 15 }));
    expect(minutesLeft(await mine(student, id))).toBe(45);
    const change = (input: AssessmentUpdate) =>
      ok(owner.call('PATCH', `/assessments/${quiz.id}`, input));
    await change({ timeLimitMinutes: 50 });
    expect(minutesLeft(await mine(student, id))).toBe(50);
    // Less time never reaches someone who has started.
    await change({ timeLimitMinutes: 10 });
    expect(minutesLeft(await mine(student, id))).toBe(50);
    // The answer to a save tells the student.
    const saved = await ok<{ endsAt: string }>(save(student, id, [[quiz.questions[0]!.id, 'a']]));
    expect(minutesLeft(saved)).toBe(50);

    // A connection that was gone until after the end: the teacher opens the attempt again.
    await wait(quiz.id, 120);
    expect((await mine(student, id)).status).toBe('marked');
    const again = await ok<Attempt>(
      owner.call('POST', `/submissions/${id}/extension`, { minutes: 5 }),
    );
    expect([again.status, minutesLeft(again)]).toEqual(['active', 5]);
    const back = await start(student, quiz.id);
    expect([back.id, back.questions[0]!.answer]).toEqual([id, 'a']);
    await ok(save(student, id, [[quiz.questions[0]!.id, 'b']]));
    expect((await ok<Submission>(handIn(student, id))).points).toBe(0);

    const endless = await add('quiz', courseId, { maxAttempts: 2 });
    const open = await start(student, endless.id);
    const extend = (one: string) =>
      owner.call('POST', `/submissions/${one}/extension`, { minutes: 5 });
    expect(await code(extend(open.id))).toEqual([409, 'no_time_limit']);
    await ok(handIn(student, open.id));
    await start(student, endless.id);
    expect(await code(extend(open.id))).toEqual([409, 'attempt_active']);
  });
});

describe('a connection that comes and goes', () => {
  it('goes on with the same attempt on another device, with all answers', async () => {
    const quiz = await add('quiz', courseId, { timeLimitMinutes: 30 }, [SINGLE, SHORT]);
    const first = await start(student, quiz.id);
    await ok(save(student, first.id, [[quiz.questions[1]!.id, 'Par']]));
    const second = await start(student, quiz.id);
    expect([second.id, second.endsAt]).toEqual([first.id, first.endsAt]);
    expect(second.questions.map(({ answer }) => answer)).toEqual([null, 'Par']);
  });

  it('starts one attempt when the button is pressed many times', async () => {
    const quiz = await add('quiz', courseId, { maxAttempts: 5 });
    const all = await Promise.all(Array.from({ length: 8 }, () => start(student, quiz.id)));
    expect(new Set(all.map(({ id }) => id)).size).toBe(1);
  });

  it('keeps the newest answer when saves arrive twice or out of order', async () => {
    const quiz = await add('quiz', courseId, {}, [SHORT]);
    const question = quiz.questions[0]!.id;
    const { id } = await start(student, quiz.id);
    const now = Date.now();
    const answer = async () => (await mine(student, id)).questions[0]!.answer;
    await ok(save(student, id, [[question, 'new']], now - 1000));
    await ok(save(student, id, [[question, 'old']], now - 2000));
    await ok(save(student, id, [[question, 'new']], now - 1000));
    expect(await answer()).toBe('new');
    // A clock that is a day ahead does not block later answers.
    await ok(save(student, id, [[question, 'future']], now + 24 * HOUR));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await ok(save(student, id, [[question, 'after']]));
    expect(await answer()).toBe('after');
    // The same question twice in one request.
    await ok(
      student.call('PUT', `/learning/submissions/${id}`, {
        answers: [
          { questionId: question, value: 'second', at: Date.now() + 2 },
          { questionId: question, value: 'first', at: Date.now() + 1 },
        ],
      }),
    );
    expect(await answer()).toBe('second');
  });

  it('counts an answer that arrives together with the hand-in, or refuses it', async () => {
    const quiz = await add('quiz', courseId, { maxAttempts: 20 });
    for (let round = 0; round < 8; round++) {
      const { id } = await start(student, quiz.id);
      const [saved, done] = await Promise.all([
        save(student, id, [[quiz.questions[0]!.id, 'a']]),
        ok<Submission>(handIn(student, id)),
      ]);
      expect(done.points).toBe(saved.statusCode === 200 ? 2 : 0);
    }
  });
});

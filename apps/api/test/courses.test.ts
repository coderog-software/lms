import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  CandidateList,
  ChildList,
  CourseDetail,
  CourseList,
  CoursePlaces,
  CourseStudentList,
  LearnCourse,
  Lesson,
  MyCourseList,
  PublicCourseList,
} from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addPerson,
  asOwner,
  caller,
  freshTenant,
  type Person,
  startApp,
  type TestTenant,
} from './support.js';

const NOBODY = '00000000-0000-7000-8000-000000000000';
let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Person;

beforeAll(async () => {
  app = await startApp();
  tenant = await freshTenant();
  owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
});
afterAll(() => app.close());

const student = (place: string | null = null) =>
  addPerson(app, tenant, [{ preset: 'student', place }]);
const status = async (reply: ReturnType<Person['call']>) => (await reply).statusCode;
const code = async (reply: ReturnType<Person['call']>) => {
  const response = await reply;
  return [response.statusCode, response.json<{ code?: string }>().code];
};

/** A published course with one published and one draft lesson. */
async function publishedCourse(by: Person, orgUnitId: string | null = null, extra = {}) {
  const created = await by.call('POST', '/courses', { title: 'Algebra', orgUnitId });
  expect(created.statusCode).toBe(201);
  const { id } = created.json<CourseDetail>();
  const [module] = (
    await by.call('POST', `/courses/${id}/modules`, { title: 'Start' })
  ).json<CourseDetail>().modules;
  const lesson = async (title: string, published: boolean) => {
    const made = (
      await by.call('POST', `/courses/${id}/lessons`, { moduleId: module!.id, title })
    ).json<Lesson>();
    await by.call('PATCH', `/lessons/${made.id}`, { body: `About ${title}`, published });
    return made.id;
  };
  const open = await lesson('Open', true);
  const draft = await lesson('Draft', false);
  const published = await by.call('PATCH', `/courses/${id}`, { status: 'published', ...extra });
  expect(published.statusCode).toBe(200);
  return { id, moduleId: module!.id, open, draft };
}

/**
 * These routes have no permission of their own, so this table takes the place of the one in
 * permissions.test.ts. It is written out by hand on purpose.
 */
describe('who may do what with a course in north-a', () => {
  type Answer = 'yes' | 'no' | 'hidden';
  const ACTIONS = [
    'see',
    'preview',
    'rename',
    'move',
    'add section',
    'write lesson',
    'read draft',
    'list students',
    'find students',
    'enroll',
    'unenroll',
    'add teacher',
    'remove teacher',
    'delete',
  ] as const;
  type Action = (typeof ACTIONS)[number];
  const all = (answer: Answer) =>
    Object.fromEntries(ACTIONS.map((action) => [action, answer])) as Record<Action, Answer>;
  const manager = all('yes');
  const teacher: Record<Action, Answer> = {
    ...all('yes'),
    move: 'no',
    'find students': 'no',
    enroll: 'no',
    unenroll: 'no',
    'add teacher': 'no',
    'remove teacher': 'no',
  };
  const office: Record<Action, Answer> = {
    ...all('no'),
    see: 'yes',
    preview: 'hidden',
    'list students': 'yes',
    'find students': 'yes',
    enroll: 'yes',
    unenroll: 'yes',
  };

  const EXPECTED: [string, () => Promise<Person>, Record<Action, Answer>][] = [
    ['owner', () => addPerson(app, tenant, [{ preset: 'owner' }]), manager],
    ['admin', () => addPerson(app, tenant, [{ preset: 'admin' }]), manager],
    ['manager of north-a', () => at('branch_manager', 'north-a'), manager],
    ['manager of north', () => at('branch_manager', 'north'), manager],
    ['manager of north-b', () => at('branch_manager', 'north-b'), all('hidden')],
    ['coordinator of north', () => at('academic_coordinator', 'north'), manager],
    ['support staff of north-a', () => at('support_staff', 'north-a'), office],
    ['support staff of south', () => at('support_staff', 'south'), all('hidden')],
    ['teacher of the course', () => at('teacher', 'north-a', true), teacher],
    ['teacher of the course from south', () => at('teacher', 'south', true), teacher],
    ['assistant teacher of the course', () => at('assistant_teacher', 'north-a', true), teacher],
    ['another teacher in north-a', () => at('teacher', 'north-a'), all('hidden')],
    ['accountant', () => at('accountant', null), all('hidden')],
    ['student who is enrolled', () => at('student', 'north-a', false, true), all('hidden')],
    ['former teacher, now a student', () => at('student', 'north-a', true), all('hidden')],
    ['parent', () => at('parent', 'north-a'), all('hidden')],
  ];

  let course: Awaited<ReturnType<typeof publishedCourse>>;
  beforeAll(async () => {
    course = await publishedCourse(owner, tenant.units['north-a']);
  });

  async function at(
    preset: Parameters<typeof addPerson>[2][number] extends infer R
      ? R extends { preset: infer P }
        ? P
        : never
      : never,
    place: keyof TestTenant['units'] | null,
    teaches = false,
    enrolled = false,
  ): Promise<Person> {
    const person = await addPerson(app, tenant, [{ preset, place: place && tenant.units[place] }]);
    const table = teaches ? 'course_teachers' : enrolled ? 'enrollments' : null;
    if (table) {
      await asOwner(tenant, (client) =>
        client.query(`INSERT INTO ${table} (tenant_id, course_id, user_id) VALUES ($1, $2, $3)`, [
          tenant.id,
          course.id,
          person.id,
        ]),
      );
    }
    return person;
  }

  // Each action succeeds, or is stopped only by a record that does not exist.
  const requests: Record<Action, (person: Person) => ReturnType<Person['call']>> = {
    see: (p) => p.call('GET', `/courses/${course.id}`),
    // Whoever is enrolled may of course open it, which is checked further down.
    preview: (p) => p.call('GET', `/learning/lessons/${course.draft}`),
    rename: (p) => p.call('PATCH', `/courses/${course.id}`, { title: 'Algebra' }),
    move: (p) => p.call('PATCH', `/courses/${course.id}`, { orgUnitId: tenant.units['north-a'] }),
    'add section': (p) => p.call('POST', `/courses/${course.id}/modules`, { title: 'More' }),
    'write lesson': (p) => p.call('PATCH', `/lessons/${course.draft}`, { body: 'Text' }),
    'read draft': (p) => p.call('GET', `/lessons/${course.draft}`),
    'list students': (p) => p.call('GET', `/courses/${course.id}/students`),
    'find students': (p) => p.call('GET', `/courses/${course.id}/candidates?kind=student`),
    enroll: (p) => p.call('POST', `/courses/${course.id}/students`, { userIds: [NOBODY] }),
    unenroll: (p) => p.call('DELETE', `/courses/${course.id}/students/${NOBODY}`),
    'add teacher': (p) => p.call('PUT', `/courses/${course.id}/teachers/${NOBODY}`),
    'remove teacher': (p) => p.call('DELETE', `/courses/${course.id}/teachers/${NOBODY}`),
    delete: (p) => p.call('DELETE', `/courses/${course.id}`),
  };

  it.each(EXPECTED)('%s', async (_name, make, expected) => {
    // Someone is enrolled, so that deleting is refused for everyone and the course stays.
    await owner.call('POST', `/courses/${course.id}/students`, {
      userIds: [(await student()).id],
    });
    const person = await make();
    const found: Partial<Record<Action, Answer>> = {};
    for (const action of ACTIONS) {
      const response = await requests[action](person);
      const problem = response.statusCode >= 400 ? response.json<{ code: string }>().code : '';
      found[action] = ['course_not_found', 'lesson_not_found'].includes(problem)
        ? 'hidden'
        : problem === 'forbidden'
          ? 'no'
          : 'yes';
    }
    // Moving a course to where it already is changes nothing, so everyone who may edit gets a yes.
    if (expected.move === 'no' && expected.rename === 'yes') found.move = 'no';
    expect(found).toEqual(expected);

    const visible = (await person.call('GET', '/courses')).json<CourseList>().items;
    expect(visible.some((item) => item.id === course.id)).toBe(expected.see === 'yes');
  });
});

describe('opening and changing a course', () => {
  it('makes a teacher the teacher of their new course, only in their own places', async () => {
    const teacher = await addPerson(app, tenant, [
      { preset: 'teacher', place: tenant.units['north-a'] },
    ]);
    const places = (await teacher.call('GET', '/courses/places')).json<CoursePlaces>();
    expect(places.wholeOrganization).toBe(false);
    expect(places.orgUnits.map((unit) => unit.name)).toEqual(['north-a']);
    expect(await status(teacher.call('POST', '/courses', { title: 'X' }))).toBe(403);
    expect(
      await status(teacher.call('POST', '/courses', { title: 'X', orgUnitId: tenant.units.south })),
    ).toBe(403);
    const created = await teacher.call('POST', '/courses', {
      title: 'Mine',
      orgUnitId: tenant.units['north-a'],
    });
    expect(created.json()).toMatchObject({
      status: 'draft',
      orgUnitName: 'north-a',
      teachers: [{ id: teacher.id }],
      can: { edit: true, manage: false, enroll: false },
    });
    const { id } = created.json<CourseDetail>();
    // A teacher cannot give the course to another place.
    for (const orgUnitId of [null, tenant.units.south]) {
      expect(await status(teacher.call('PATCH', `/courses/${id}`, { orgUnitId }))).toBe(403);
    }
  });

  it('lets a manager move a course only between their own places', async () => {
    const manager = await addPerson(app, tenant, [
      { preset: 'branch_manager', place: tenant.units.north },
    ]);
    const { id } = await publishedCourse(manager, tenant.units['north-a']);
    const move = (orgUnitId: string | null) =>
      status(manager.call('PATCH', `/courses/${id}`, { orgUnitId }));
    expect(await move(tenant.units['north-b'])).toBe(200);
    expect(await move(tenant.units.south)).toBe(403);
    expect(await move(null)).toBe(403);
  });

  it('refuses a place that does not exist, and keeps a place that has courses', async () => {
    expect(await code(owner.call('POST', '/courses', { title: 'X', orgUnitId: NOBODY }))).toEqual([
      422,
      'org_unit_not_found',
    ]);
    await publishedCourse(owner, tenant.units.south);
    expect(await code(owner.call('DELETE', `/organization/units/${tenant.units.south}`))).toEqual([
      409,
      'org_unit_in_use',
    ]);
  });

  it('deletes a course only while nobody has ever joined', async () => {
    const { id, open } = await publishedCourse(owner);
    const person = await student();
    await owner.call('POST', `/courses/${id}/students`, { userIds: [person.id] });
    await owner.call('DELETE', `/courses/${id}/students/${person.id}`);
    expect(await code(owner.call('DELETE', `/courses/${id}`))).toEqual([409, 'course_in_use']);
    const empty = await publishedCourse(owner);
    expect(await status(owner.call('DELETE', `/courses/${empty.id}`))).toBe(204);
    expect(await status(owner.call('GET', `/lessons/${empty.open}`))).toBe(404);
    expect(await status(owner.call('GET', `/lessons/${open}`))).toBe(200);
  });

  it('searches and pages through courses', async () => {
    const names = ['Zeta 1', 'Zeta 2', 'Zeta_3'];
    for (const title of names) await owner.call('POST', '/courses', { title });
    const page = async (query: string) =>
      (await owner.call('GET', `/courses?${query}`)).json<CourseList>();
    const first = await page('search=zeta&limit=2');
    expect(first.items.map((item) => item.title)).toEqual(['Zeta_3', 'Zeta 2']);
    const second = await page(`search=zeta&limit=2&cursor=${first.nextCursor}`);
    expect([second.items.map((item) => item.title), second.nextCursor]).toEqual([['Zeta 1'], null]);
    expect((await page('search=zeta_')).items.map((item) => item.title)).toEqual(['Zeta_3']);
  });
});

describe('sections and lessons', () => {
  it('puts everything in a new order, also into another section', async () => {
    const { id, moduleId, open, draft } = await publishedCourse(owner);
    const { modules } = (
      await owner.call('POST', `/courses/${id}/modules`, { title: 'End' })
    ).json<CourseDetail>();
    const end = modules[1]!.id;
    const order = [
      { id: end, lessonIds: [draft] },
      { id: moduleId, lessonIds: [open] },
    ];
    const changed = await owner.call('PUT', `/courses/${id}/outline`, { modules: order });
    expect(changed.statusCode).toBe(200);
    const saved = (await owner.call('GET', `/courses/${id}`)).json<CourseDetail>().modules;
    expect(saved.map((m) => ({ id: m.id, lessonIds: m.lessons.map((l) => l.id) }))).toEqual(order);
  });

  it('refuses an order that misses, repeats or adds something', async () => {
    const { id, moduleId, open, draft } = await publishedCourse(owner);
    const other = await publishedCourse(owner);
    for (const modules of [
      [],
      [{ id: moduleId, lessonIds: [open] }],
      [{ id: moduleId, lessonIds: [open, open] }],
      [{ id: moduleId, lessonIds: [open, draft, other.open] }],
      [{ id: other.moduleId, lessonIds: [open, draft] }],
    ]) {
      expect(await code(owner.call('PUT', `/courses/${id}/outline`, { modules }))).toEqual([
        409,
        'outline_changed',
      ]);
    }
  });

  it('keeps sections of other courses out of reach', async () => {
    const { id } = await publishedCourse(owner);
    const other = await publishedCourse(owner);
    const url = `/courses/${id}/modules/${other.moduleId}`;
    expect(await status(owner.call('PATCH', url, { title: 'X' }))).toBe(404);
    expect(await status(owner.call('DELETE', url))).toBe(404);
    expect(
      await status(
        owner.call('POST', `/courses/${id}/lessons`, { moduleId: other.moduleId, title: 'X' }),
      ),
    ).toBe(404);
  });

  it('deletes a section only when it is empty', async () => {
    const { id, moduleId, open, draft } = await publishedCourse(owner);
    const url = `/courses/${id}/modules/${moduleId}`;
    expect(await code(owner.call('DELETE', url))).toEqual([409, 'module_not_empty']);
    await owner.call('DELETE', `/lessons/${open}`);
    await owner.call('DELETE', `/lessons/${draft}`);
    expect((await owner.call('DELETE', url)).json<CourseDetail>().modules).toEqual([]);
  });

  it('accepts only YouTube and Vimeo links', async () => {
    const { open } = await publishedCourse(owner);
    const set = (videoUrl: string | null) =>
      status(owner.call('PATCH', `/lessons/${open}`, { videoUrl }));
    expect(await set('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(200);
    expect(await set('https://vimeo.com/76979871')).toBe(200);
    expect(await set(null)).toBe(200);
    for (const link of [
      'javascript:alert(1)',
      'https://evil.example/watch?v=dQw4w9WgXcQ',
      'https://youtube.com.evil.example/embed/dQw4w9WgXcQ',
    ]) {
      expect(await set(link)).toBe(400);
    }
  });
});

describe('students and teachers', () => {
  it('enrolls students once, and lets them come back with their progress', async () => {
    const { id, open } = await publishedCourse(owner);
    const person = await student();
    const enroll = () =>
      status(owner.call('POST', `/courses/${id}/students`, { userIds: [person.id, person.id] }));
    expect([await enroll(), await enroll()]).toEqual([204, 204]);
    expect(await status(person.call('PUT', `/learning/lessons/${open}/completion`))).toBe(204);

    expect(await status(owner.call('DELETE', `/courses/${id}/students/${person.id}`))).toBe(204);
    expect(await status(person.call('GET', `/learning/courses/${id}`))).toBe(404);
    expect(await status(person.call('GET', `/learning/lessons/${open}`))).toBe(404);
    expect(await enroll()).toBe(204);
    const list = (await owner.call('GET', `/courses/${id}/students`)).json<CourseStudentList>()
      .items;
    expect(list).toMatchObject([{ id: person.id, completed: 1, lessons: 1 }]);
  });

  it('accepts only students, and only staff as teachers', async () => {
    const { id } = await publishedCourse(owner);
    const learner = await student();
    const parent = await addPerson(app, tenant, [{ preset: 'parent' }]);
    const teacher = await addPerson(app, tenant, [{ preset: 'teacher' }]);
    for (const userId of [parent.id, teacher.id, NOBODY]) {
      expect(
        await code(
          owner.call('POST', `/courses/${id}/students`, { userIds: [learner.id, userId] }),
        ),
      ).toEqual([422, 'person_not_eligible']);
    }
    for (const userId of [parent.id, learner.id]) {
      expect(await code(owner.call('PUT', `/courses/${id}/teachers/${userId}`))).toEqual([
        422,
        'person_not_eligible',
      ]);
    }
    expect(await status(owner.call('PUT', `/courses/${id}/teachers/${teacher.id}`))).toBe(204);
    expect(await status(teacher.call('GET', `/courses/${id}`))).toBe(200);
    expect(await status(owner.call('DELETE', `/courses/${id}/teachers/${teacher.id}`))).toBe(204);
    expect(await status(teacher.call('GET', `/courses/${id}`))).toBe(404);
  });

  it('gives a branch office only its own students, also in a shared course', async () => {
    const { id } = await publishedCourse(owner);
    const office = await addPerson(app, tenant, [
      { preset: 'support_staff', place: tenant.units.north },
    ]);
    const mine = await student(tenant.units['north-a']);
    const theirs = await student(tenant.units.south);
    const enroll = (userId: string) =>
      status(office.call('POST', `/courses/${id}/students`, { userIds: [userId] }));
    const found = (
      await office.call('GET', `/courses/${id}/candidates?kind=student`)
    ).json<CandidateList>().items;
    expect(found.map((item) => item.id)).toContain(mine.id);
    expect(found.map((item) => item.id)).not.toContain(theirs.id);
    expect([await enroll(mine.id), await enroll(theirs.id)]).toEqual([204, 422]);

    await owner.call('POST', `/courses/${id}/students`, { userIds: [theirs.id] });
    const list = (await office.call('GET', `/courses/${id}/students`)).json<CourseStudentList>()
      .items;
    expect(list.map((item) => item.id)).toEqual([mine.id]);
    expect(await status(office.call('DELETE', `/courses/${id}/students/${theirs.id}`))).toBe(404);
  });
});

describe('learning', () => {
  it('shows a student only published lessons, and counts only those', async () => {
    const { id, open, draft } = await publishedCourse(owner);
    const person = await student();
    await owner.call('POST', `/courses/${id}/students`, { userIds: [person.id] });
    const seen = (await person.call('GET', `/learning/courses/${id}`)).json<LearnCourse>();
    expect(seen.enrolled).toBe(true);
    expect(seen.modules.flatMap((m) => m.lessons)).toEqual([
      { id: open, title: 'Open', completed: false },
    ]);
    expect(await status(person.call('GET', `/learning/lessons/${draft}`))).toBe(404);
    expect(await status(person.call('PUT', `/learning/lessons/${draft}/completion`))).toBe(404);

    const mine = async () =>
      (await person.call('GET', '/learning/courses')).json<MyCourseList>().items;
    await person.call('PUT', `/learning/lessons/${open}/completion`);
    await person.call('PUT', `/learning/lessons/${open}/completion`);
    expect(await mine()).toMatchObject([{ id, completed: 1, lessons: 1 }]);
    await person.call('DELETE', `/learning/lessons/${open}/completion`);
    expect(await mine()).toMatchObject([{ id, completed: 0, lessons: 1 }]);
  });

  it('hides a course from students until it is published, and after it is archived', async () => {
    const { id, open } = await publishedCourse(owner);
    const person = await student();
    await owner.call('POST', `/courses/${id}/students`, { userIds: [person.id] });
    for (const state of ['draft', 'archived']) {
      await owner.call('PATCH', `/courses/${id}`, { status: state });
      expect(await status(person.call('GET', `/learning/courses/${id}`))).toBe(404);
      expect(await status(person.call('GET', `/learning/lessons/${open}`))).toBe(404);
      expect((await person.call('GET', '/learning/courses')).json<MyCourseList>().items).toEqual(
        [],
      );
    }
    expect(
      await code(
        owner.call('POST', `/courses/${id}/students`, { userIds: [(await student()).id] }),
      ),
    ).toEqual([409, 'course_archived']);
  });

  it('gives no progress to staff who look at a course', async () => {
    const { id, open } = await publishedCourse(owner);
    const seen = (await owner.call('GET', `/learning/courses/${id}`)).json<LearnCourse>();
    expect([seen.enrolled, seen.modules[0]!.lessons.length]).toEqual([false, 2]);
    expect(await status(owner.call('PUT', `/learning/lessons/${open}/completion`))).toBe(403);
  });

  it('lets students join open courses, but not after they were removed', async () => {
    const open = await publishedCourse(owner, null, { listed: true, selfEnroll: true });
    const closed = await publishedCourse(owner, null, { listed: true });
    const unlisted = await publishedCourse(owner, null, { selfEnroll: true });
    const person = await student();
    const join = (id: string, who = person) =>
      status(who.call('POST', `/learning/courses/${id}/enrollment`));
    expect(await join(open.id)).toBe(204);
    expect(await join(open.id)).toBe(204);
    expect(await join(closed.id)).toBe(404);
    expect(await join(unlisted.id)).toBe(404);
    expect(await join(open.id, owner)).toBe(403);
    await owner.call('DELETE', `/courses/${open.id}/students/${person.id}`);
    expect(await join(open.id)).toBe(403);

    // Visitors see the listed ones, and nothing that is private.
    const { items } = (
      await caller(app, tenant.host)('GET', '/site/courses')
    ).json<PublicCourseList>();
    expect(items.map((item) => item.id).sort()).toEqual([open.id, closed.id].sort());
    expect(items[0]).toEqual({
      id: expect.any(String) as string,
      title: 'Algebra',
      subject: '',
      summary: '',
      lessons: 1,
      selfEnroll: expect.any(Boolean) as boolean,
    });
  });
});

describe('personal details and guardians', () => {
  it('keeps details for those who manage the person', async () => {
    const person = await student(tenant.units['north-a']);
    const url = `/users/${person.id}/profile`;
    const at = (place: string) => addPerson(app, tenant, [{ preset: 'support_staff', place }]);
    const office = await at(tenant.units['north-a']);
    const other = await at(tenant.units.south);
    const teacher = await addPerson(app, tenant, [
      { preset: 'teacher', place: tenant.units['north-a'] },
    ]);
    expect((await office.call('GET', url)).json()).toMatchObject({ phone: '', birthDate: null });
    const details = { phone: '+94 11 555 0100', birthDate: '2010-04-30', school: 'Hill School' };
    expect(await status(office.call('PUT', url, details))).toBe(200);
    expect((await office.call('GET', url)).json()).toMatchObject(details);
    expect(await status(office.call('PUT', url, { birthDate: '30/04/2010' }))).toBe(400);
    expect(await status(other.call('GET', url))).toBe(404);
    expect(await status(teacher.call('GET', url))).toBe(403);
    expect(await status(person.call('GET', url))).toBe(403);
    // The activity log must not repeat them.
    const log = await asOwner(tenant, (client) =>
      client.query(`SELECT * FROM audit_logs WHERE action = 'user.profile_updated'`),
    );
    expect(log.rows).toHaveLength(1);
    expect(JSON.stringify(log.rows)).not.toContain('555');
  });

  it("shows a parent only their own children's progress", async () => {
    const { id, open } = await publishedCourse(owner);
    const child = await student();
    const parent = await addPerson(app, tenant, [{ preset: 'parent' }]);
    await owner.call('POST', `/courses/${id}/students`, { userIds: [child.id] });
    await child.call('PUT', `/learning/lessons/${open}/completion`);
    const children = async () =>
      (await parent.call('GET', '/learning/children')).json<ChildList>().items;
    expect(await children()).toEqual([]);
    const link = `/users/${child.id}/guardians/${parent.id}`;
    expect([await status(owner.call('PUT', link)), await status(owner.call('PUT', link))]).toEqual([
      204, 204,
    ]);
    expect(await children()).toMatchObject([
      { id: child.id, courses: [{ id, completed: 1, lessons: 1 }] },
    ]);
    // Following a student does not open the lessons.
    expect(await status(parent.call('GET', `/learning/courses/${id}`))).toBe(404);
    expect(await status(owner.call('DELETE', link))).toBe(204);
    expect(await children()).toEqual([]);
  });

  it('refuses a guardian who is not a parent', async () => {
    const [one, two] = [await student(), await student()];
    expect(await code(owner.call('PUT', `/users/${one.id}/guardians/${two.id}`))).toEqual([
      422,
      'not_parent_and_student',
    ]);
  });
});

it("never reaches another tenant's courses", async () => {
  const { id, moduleId, open } = await publishedCourse(owner, null, { listed: true });
  const learner = await student();
  const elsewhere = await freshTenant();
  const stranger = await addPerson(app, elsewhere, [{ preset: 'owner' }, { preset: 'student' }]);
  const requests: Parameters<Person['call']>[] = [
    ['GET', `/courses/${id}`],
    ['PATCH', `/courses/${id}`, { title: 'Stolen' }],
    ['DELETE', `/courses/${id}`],
    ['POST', `/courses/${id}/modules`, { title: 'X' }],
    ['PUT', `/courses/${id}/outline`, { modules: [] }],
    ['POST', `/courses/${id}/lessons`, { moduleId, title: 'X' }],
    ['GET', `/courses/${id}/students`],
    ['POST', `/courses/${id}/students`, { userIds: [stranger.id] }],
    ['PUT', `/courses/${id}/teachers/${stranger.id}`],
    ['GET', `/lessons/${open}`],
    ['PATCH', `/lessons/${open}`, { title: 'Stolen' }],
    ['DELETE', `/lessons/${open}`],
    ['POST', `/lessons/${open}/files`, { name: 'a.pdf', size: 1 }],
    ['GET', `/learning/courses/${id}`],
    ['GET', `/learning/lessons/${open}`],
    ['PUT', `/learning/lessons/${open}/completion`],
    ['POST', `/learning/courses/${id}/enrollment`],
    ['GET', `/users/${learner.id}/profile`],
    ['PUT', `/users/${learner.id}/profile`, {}],
    ['PUT', `/users/${learner.id}/guardians/${stranger.id}`],
  ];
  for (const request of requests) {
    expect([...request.slice(0, 2), await status(stranger.call(...request))]).toEqual([
      ...request.slice(0, 2),
      404,
    ]);
  }
  expect((await stranger.call('GET', '/courses')).json<CourseList>().items).toEqual([]);
  const visit = caller(app, elsewhere.host);
  expect((await visit('GET', '/site/courses')).json<PublicCourseList>().items).toEqual([]);

  // Someone else's student cannot be enrolled either.
  const own = await publishedCourse(stranger);
  expect(
    await code(stranger.call('POST', `/courses/${own.id}/students`, { userIds: [learner.id] })),
  ).toEqual([422, 'person_not_eligible']);
});

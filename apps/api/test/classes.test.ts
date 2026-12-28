import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AnnouncementList,
  CandidateList,
  ClassDetail,
  ClassList,
  ClassSession,
  ClassStudent,
  CourseDetail,
  CourseStudentList,
  MyClassList,
  NewClass,
  PresetRoleKey,
  SessionDetail,
  Timetable,
} from '@coderog/contracts';
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addPerson,
  asOwner,
  freshTenant,
  OWNER_URL,
  type Person,
  startApp,
  type TestTenant,
  withClient,
} from './support.js';

const NOBODY = '00000000-0000-7000-8000-000000000000';
const DAY = 86_400_000;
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
const status = async (reply: Reply) => (await reply).statusCode;
const code = async (reply: Reply) => {
  const response = await reply;
  return [response.statusCode, response.json<{ code?: string }>().code];
};
const unit = (place: Place) => place && tenant.units[place];
const person = (preset: PresetRoleKey, place: Place = null) =>
  addPerson(app, tenant, [{ preset, place: unit(place) }]);
const isoDay = (offset = 0) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const everyDay = (startTime: string, durationMinutes = 60) =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startTime, durationMinutes }));

async function course(place: Place = null, by = owner): Promise<string> {
  const made = await by.call('POST', '/courses', { title: 'Algebra', orgUnitId: unit(place) });
  expect(made.statusCode).toBe(201);
  const { id } = made.json<CourseDetail>();
  await by.call('PATCH', `/courses/${id}`, { status: 'published' });
  return id;
}

async function openClass(
  input: Partial<Omit<NewClass, 'courseId'>> & { courseId?: string } = {},
  by = owner,
): Promise<ClassDetail> {
  const made = await by.call('POST', '/classes', {
    courseId: input.courseId ?? (await course()),
    name: 'Group A',
    startsOn: isoDay(),
    ...input,
  });
  expect(made.json()).toMatchObject({ name: 'Group A' });
  return made.json<ClassDetail>();
}

const join = async (classId: string, ...people: Person[]) =>
  expect(
    await status(
      owner.call('POST', `/classes/${classId}/students`, { userIds: people.map((p) => p.id) }),
    ),
  ).toBe(204);

async function lessons(
  by: Person,
  classId: string,
  { from = Date.now() - DAY, days = 14, studentId = '' } = {},
): Promise<ClassSession[]> {
  const query = new URLSearchParams({
    from: new Date(from).toISOString(),
    to: new Date(from + days * DAY).toISOString(),
    classId,
    ...(studentId ? { studentId } : {}),
  });
  const reply = await by.call('GET', `/timetable?${query.toString()}`);
  expect(reply.statusCode).toBe(200);
  return reply.json<Timetable>().items;
}

/** Puts a lesson at some minutes from now, as time would. */
const shift = (id: string, minutes: number) =>
  asOwner(tenant, (client) =>
    client.query(
      `UPDATE class_sessions SET starts_at = now() + $2 * interval '1 minute',
         ends_at = now() + ($2 + 60) * interval '1 minute' WHERE id = $1`,
      [id, minutes],
    ),
  );

/** These routes have no permission of their own, so this table is written out by hand. */
describe('who may do what with a class in north-a', () => {
  type Answer = 'yes' | 'no' | 'hidden';
  const ACTIONS = [
    'see',
    'rename',
    'list students',
    'find students',
    'find teachers',
    'add student',
    'add new student',
    'remove student',
    'add teacher',
    'remove teacher',
    'add lesson',
    'see lesson',
    'move lesson',
    'cancel lesson',
    'restore lesson',
    'take attendance',
    'join meeting',
    'announce',
    'delete',
  ] as const;
  type Action = (typeof ACTIONS)[number];
  const all = (answer: Answer) =>
    Object.fromEntries(ACTIONS.map((action) => [action, answer])) as Record<Action, Answer>;
  const manager = all('yes');
  const courseTeacher: Record<Action, Answer> = {
    ...manager,
    'find teachers': 'no',
    'add new student': 'no',
    'add teacher': 'no',
    'remove teacher': 'no',
  };
  const classTeacher: Record<Action, Answer> = {
    ...courseTeacher,
    rename: 'no',
    'find students': 'no',
    'add student': 'no',
    'remove student': 'no',
    delete: 'no',
  };
  const coordinator = manager;
  const office: Record<Action, Answer> = {
    ...all('no'),
    see: 'yes',
    'list students': 'yes',
    'find students': 'yes',
    'add student': 'yes',
    'add new student': 'yes',
    'remove student': 'yes',
    'join meeting': 'hidden',
  };
  const learner: Record<Action, Answer> = { ...all('hidden'), 'join meeting': 'yes' };

  type Tie = 'course_teachers' | 'class_teachers' | 'student' | null;
  const EXPECTED: [string, PresetRoleKey, Place, Tie, Record<Action, Answer>][] = [
    ['owner', 'owner', null, null, manager],
    ['admin', 'admin', null, null, manager],
    ['manager of north-a', 'branch_manager', 'north-a', null, manager],
    ['manager of north', 'branch_manager', 'north', null, manager],
    ['manager of north-b', 'branch_manager', 'north-b', null, all('hidden')],
    ['coordinator of north', 'academic_coordinator', 'north', null, coordinator],
    ['support staff of north-a', 'support_staff', 'north-a', null, office],
    ['support staff of south', 'support_staff', 'south', null, all('hidden')],
    ['teacher of the course', 'teacher', 'north-a', 'course_teachers', courseTeacher],
    ['teacher of the class', 'teacher', 'north-a', 'class_teachers', classTeacher],
    ['assistant of the class', 'assistant_teacher', 'south', 'class_teachers', classTeacher],
    ['another teacher in north-a', 'teacher', 'north-a', null, all('hidden')],
    ['accountant', 'accountant', null, null, all('hidden')],
    ['student of the class', 'student', 'north-a', 'student', learner],
    ['another student', 'student', 'north-a', null, all('hidden')],
    ['former class teacher, now a student', 'student', 'north-a', 'class_teachers', all('hidden')],
    ['parent', 'parent', 'north-a', null, all('hidden')],
  ];

  let group: ClassDetail;
  let lesson: string;
  let enrolled: Person;
  beforeAll(async () => {
    group = await openClass({
      courseId: await course('north-a'),
      orgUnitId: unit('north-a'),
      slots: everyDay('12:00'),
      meeting: { kind: 'link', url: 'https://zoom.example.com/j/1' },
    });
    enrolled = await person('student', 'north-a');
    await join(group.id, enrolled);
    lesson = (await lessons(owner, group.id)).at(3)!.id;
    await shift(lesson, 5);
  });

  const base = () => `/classes/${group.id}`;
  const time = { date: isoDay(3), startTime: '08:00', durationMinutes: 30 };
  // Each request is harmless, or stopped by something other than the rights.
  const requests: Record<Action, (p: Person) => Reply> = {
    see: (p) => p.call('GET', base()),
    rename: (p) => p.call('PATCH', base(), { name: 'Group A' }),
    'list students': (p) => p.call('GET', `${base()}/students`),
    'find students': (p) => p.call('GET', `${base()}/candidates?kind=student`),
    'find teachers': (p) => p.call('GET', `${base()}/candidates?kind=teacher`),
    'add student': (p) => p.call('POST', `${base()}/students`, { userIds: [enrolled.id] }),
    'add new student': async (p) =>
      p.call('POST', `${base()}/students`, { userIds: [(await person('student', 'north-a')).id] }),
    'remove student': (p) => p.call('DELETE', `${base()}/students/${NOBODY}`),
    'add teacher': (p) => p.call('PUT', `${base()}/teachers/${NOBODY}`),
    'remove teacher': (p) => p.call('DELETE', `${base()}/teachers/${NOBODY}`),
    'add lesson': (p) => p.call('POST', `${base()}/sessions`, time),
    'see lesson': (p) => p.call('GET', `/sessions/${lesson}`),
    'move lesson': (p) => p.call('PUT', `/sessions/${lesson}/time`, time),
    'cancel lesson': (p) => p.call('PUT', `/sessions/${lesson}/cancellation`, {}),
    'restore lesson': (p) => p.call('DELETE', `/sessions/${lesson}/cancellation`),
    'take attendance': (p) =>
      p.call('PUT', `/sessions/${lesson}/attendance`, {
        records: [{ userId: enrolled.id, status: 'present' }],
      }),
    'join meeting': (p) => p.call('GET', `/sessions/${lesson}/meeting`),
    announce: (p) =>
      p.call('POST', '/announcements', { title: 'Hi', body: 'x', audience: { classId: group.id } }),
    // Refused for everyone because of the attendance, so the class stays.
    delete: (p) => p.call('DELETE', base()),
  };

  it.each(EXPECTED)('%s', async (_name, preset, place, tie, expected) => {
    const someone = await person(preset, place);
    if (tie === 'student') await join(group.id, someone);
    else if (tie) {
      const [column, id] =
        tie === 'class_teachers' ? ['class_id', group.id] : ['course_id', group.courseId];
      await asOwner(tenant, (client) =>
        client.query(`INSERT INTO ${tie} (tenant_id, ${column}, user_id) VALUES ($1, $2, $3)`, [
          tenant.id,
          id,
          someone.id,
        ]),
      );
    }
    const found: Partial<Record<Action, Answer>> = {};
    for (const action of ACTIONS) {
      const response = await requests[action](someone);
      const problem = response.statusCode >= 400 ? response.json<{ code: string }>().code : '';
      found[action] = ['class_not_found', 'class_session_not_found'].includes(problem)
        ? 'hidden'
        : problem === 'forbidden' ||
            (action === 'add new student' && problem === 'person_not_eligible')
          ? 'no'
          : 'yes';
      if (action === 'move lesson') await shift(lesson, 5);
    }
    expect(found).toEqual(expected);

    const visible = (await someone.call('GET', '/classes')).json<ClassList>().items;
    expect(visible.some(({ id }) => id === group.id)).toBe(expected.see === 'yes');
    const timetable = await lessons(someone, group.id);
    expect(timetable.length > 0).toBe(expected.see === 'yes' || tie === 'student');
    expect(timetable.every((item) => item.staff)).toBe(
      timetable.length === 0 || expected['see lesson'] === 'yes',
    );
  });

  it('gives the meeting address only to those who hold the lessons', async () => {
    const url = 'https://zoom.example.com/j/1';
    const office = await person('support_staff', 'north-a');
    const seen = async (p: Person) => (await p.call('GET', base())).json<ClassDetail>().meeting;
    expect(await seen(owner)).toEqual({ kind: 'link', url });
    expect(await seen(office)).toEqual({ kind: 'link', url: '' });
  });

  it('shows the office only its own students in a class of the whole organization', async () => {
    const wide = await openClass();
    const [north, south] = [await person('student', 'north-a'), await person('student', 'south')];
    await join(wide.id, north, south);
    const ids = async (p: Person) =>
      (await p.call('GET', `/classes/${wide.id}/students`))
        .json<{ items: ClassStudent[] }>()
        .items.map(({ id }) => id);
    expect(await ids(await person('support_staff', 'north-a'))).toEqual([north.id]);
    expect((await ids(owner)).sort()).toEqual([north.id, south.id].sort());
  });
});

describe('opening a class', () => {
  it('takes the place, time zone and teacher that make sense', async () => {
    const teacher = await person('teacher', 'north-a');
    const courseId = await course('north-a', teacher);
    const made = await openClass({ courseId, orgUnitId: unit('north-a') }, teacher);
    expect(made).toMatchObject({
      timeZone: 'UTC',
      orgUnitName: 'north-a',
      teachers: [{ id: teacher.id }],
      can: { run: true, edit: true, manage: false, enroll: false },
    });
    const wrong = { courseId, name: 'X', startsOn: isoDay() };
    for (const orgUnitId of [unit('south'), unit('north'), null]) {
      expect(await code(owner.call('POST', '/classes', { ...wrong, orgUnitId }))).toEqual([
        422,
        'class_wrong_place',
      ]);
    }
    expect(await code(owner.call('POST', '/classes', { ...wrong, orgUnitId: NOBODY }))).toEqual([
      422,
      'org_unit_not_found',
    ]);
    const stranger = await person('teacher', 'north-a');
    expect(
      await code(stranger.call('POST', '/classes', { ...wrong, orgUnitId: unit('north-a') })),
    ).toEqual([404, 'course_not_found']);
  });

  it('refuses dates, times, zones and links that cannot be right', async () => {
    const courseId = await course();
    const good = { courseId, name: 'X', startsOn: '2027-01-10' };
    const slot = { weekday: 1, startTime: '09:00', durationMinutes: 60 };
    for (const wrong of [
      { endsOn: '2027-01-09' },
      { startsOn: '2027-02-30' },
      { timeZone: 'Mars/Base' },
      { timeZone: '+05:30' },
      { slots: [{ ...slot, weekday: 8 }] },
      { slots: [{ ...slot, startTime: '24:00' }] },
      { slots: [slot, { ...slot, durationMinutes: 30 }] },
      { meeting: { kind: 'link', url: 'http://zoom.example.com/j/1' } },
      { meeting: { kind: 'link', url: 'javascript:alert(1)' } },
    ]) {
      expect([wrong, await status(owner.call('POST', '/classes', { ...good, ...wrong }))]).toEqual([
        wrong,
        400,
      ]);
    }
    const { id } = await openClass({ courseId, startsOn: '2027-01-10' });
    expect(await code(owner.call('PATCH', `/classes/${id}`, { endsOn: '2027-01-09' }))).toEqual([
      422,
      'dates_out_of_order',
    ]);
  });

  it('deletes a class without attendance, and searches by class and course', async () => {
    const { id, courseId } = await openClass({ slots: everyDay('10:00') });
    const found = async (query: string) =>
      (await owner.call('GET', `/classes?${query}`)).json<ClassList>().items.map((c) => c.id);
    expect(await found(`courseId=${courseId}&search=group`)).toEqual([id]);
    expect(await found(`courseId=${courseId}&search=algeb`)).toEqual([id]);
    expect(await found(`courseId=${courseId}&search=other`)).toEqual([]);
    expect(await status(owner.call('DELETE', `/classes/${id}`))).toBe(204);
    expect(await status(owner.call('GET', `/classes/${id}`))).toBe(404);
  });
});

describe('students of a class', () => {
  it('enrolls new students in the course too, and only active ones count', async () => {
    const { id, courseId } = await openClass({ slots: everyDay('10:00') });
    const student = await person('student');
    await join(id, student);
    const inCourse = (
      await owner.call('GET', `/courses/${courseId}/students`)
    ).json<CourseStudentList>().items;
    expect(inCourse.map((item) => item.id)).toEqual([student.id]);
    expect((await lessons(student, id)).length).toBeGreaterThan(5);

    await owner.call('DELETE', `/courses/${courseId}/students/${student.id}`);
    expect(await lessons(student, id)).toEqual([]);
    expect((await owner.call('GET', `/classes/${id}`)).json<ClassDetail>().studentCount).toBe(0);
    const again = await owner.call('GET', `/classes/${id}/candidates?kind=student&search=u-`);
    expect(again.json<CandidateList>().items.length).toBeGreaterThan(0);
    await join(id, student);
    expect((await lessons(student, id)).length).toBeGreaterThan(5);

    // An unpublished course, and a class that ended, are not for students.
    await owner.call('PATCH', `/courses/${courseId}`, { status: 'draft' });
    expect(await lessons(student, id)).toEqual([]);
    await owner.call('PATCH', `/courses/${courseId}`, { status: 'published' });
    await owner.call('PATCH', `/classes/${id}`, { status: 'ended' });
    expect(await lessons(student, id)).toEqual([]);
    expect(
      await code(owner.call('POST', `/classes/${id}/students`, { userIds: [student.id] })),
    ).toEqual([409, 'class_ended']);
  });

  it('refuses people who are not students', async () => {
    const { id } = await openClass();
    const parent = await person('parent');
    expect(
      await code(owner.call('POST', `/classes/${id}/students`, { userIds: [parent.id] })),
    ).toEqual([422, 'person_not_eligible']);
    expect(await code(owner.call('PUT', `/classes/${id}/teachers/${parent.id}`))).toEqual([
      422,
      'person_not_eligible',
    ]);
  });
});

describe('a weekly timetable', () => {
  const local = (iso: string, timeZone: string) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));

  it('keeps the time of its own clock when the clocks change, in both hemispheres', async () => {
    // Melbourne leaves summer time on 4 April 2027, and London enters it on 28 March.
    const { id } = await openClass({
      timeZone: 'Australia/Melbourne',
      startsOn: '2027-03-01',
      endsOn: '2027-04-30',
      slots: [{ weekday: 2, startTime: '18:00', durationMinutes: 90 }],
    });
    const items = await lessons(owner, id, { from: Date.parse('2027-02-25'), days: 62 });
    expect(items.map((item) => item.startsAt.slice(0, 16))).toEqual([
      '2027-03-02T07:00',
      '2027-03-09T07:00',
      '2027-03-16T07:00',
      '2027-03-23T07:00',
      '2027-03-30T07:00',
      '2027-04-06T08:00',
      '2027-04-13T08:00',
      '2027-04-20T08:00',
      '2027-04-27T08:00',
    ]);
    const times = (zone: string) => [...new Set(items.map((item) => local(item.startsAt, zone)))];
    expect(times('Australia/Melbourne')).toEqual(['Tue 18:00']);
    // What a student in each other place must see.
    expect(times('Asia/Colombo')).toEqual(['Tue 12:30', 'Tue 13:30']);
    expect(times('Europe/London')).toEqual(['Tue 07:00', 'Tue 08:00', 'Tue 09:00']);
    expect(items.every((i) => Date.parse(i.endsAt) - Date.parse(i.startsAt) === 90 * 60_000)).toBe(
      true,
    );
  });

  it('still holds a lesson at a time that the clock change skips', async () => {
    const { id } = await openClass({
      timeZone: 'Europe/London',
      startsOn: '2027-03-28',
      endsOn: '2027-03-28',
      slots: [{ weekday: 7, startTime: '01:30', durationMinutes: 60 }],
    });
    const items = await lessons(owner, id, { from: Date.parse('2027-03-27'), days: 3 });
    expect(items.map((item) => item.startsAt)).toEqual(['2027-03-28T01:30:00.000Z']);
  });

  it('accepts every time zone that people can choose', async () => {
    await withClient(OWNER_URL, async (client) => {
      for (const zone of ['UTC', ...Intl.supportedValuesOf('timeZone')]) {
        const at = new Date('2027-07-01T12:00:00Z');
        const { rows } = await client.query<{ local: string }>(
          `SELECT to_char($1::timestamptz AT TIME ZONE $2, 'HH24:MI') AS local`,
          [at, zone],
        );
        expect([zone, rows[0]!.local]).toEqual([
          zone,
          at.toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }),
        ]);
      }
    });
  });

  it('makes each lesson once, however many people look at the same time', async () => {
    const { id } = await openClass({ slots: everyDay('10:00') });
    const from = Date.parse(isoDay(60));
    const answers = await Promise.all(
      Array.from({ length: 12 }, () => lessons(owner, id, { from, days: 10 })),
    );
    expect(answers[0]).toHaveLength(10);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    // The far future is refused politely rather than filled.
    expect(await lessons(owner, id, { from: Date.now() + 3000 * DAY })).toEqual([]);
    expect(
      await status(
        owner.call('GET', '/timetable?from=2027-01-01T00:00:00Z&to=2027-12-01T00:00:00Z'),
      ),
    ).toBe(400);
  });

  it('changes the future and keeps the past, cancelled, moved and extra lessons', async () => {
    const slots = everyDay('12:00');
    const { id } = await openClass({ slots });
    const change = async (body: object) =>
      expect(await status(owner.call('PATCH', `/classes/${id}`, body))).toBe(200);
    const [, past, attended, cancelled, moved] = await lessons(owner, id, { from: Date.now() });
    const student = await person('student');
    await join(id, student);
    await shift(past!.id, -3 * 24 * 60);
    await shift(attended!.id, 30);
    await owner.call('PUT', `/sessions/${attended!.id}/attendance`, {
      records: [{ userId: student.id, status: 'late' }],
    });
    await owner.call('PUT', `/sessions/${cancelled!.id}/cancellation`, { note: 'Holiday' });
    const later = { date: isoDay(10), startTime: '20:00', durationMinutes: 45 };
    await owner.call('PUT', `/sessions/${moved!.id}/time`, later);
    const extra = (
      await owner.call('POST', `/classes/${id}/sessions`, { ...later, startTime: '21:00' })
    ).json<SessionDetail>();
    const kept = [past, attended, cancelled, moved, extra].map((item) => item!.id);
    const all = () => lessons(owner, id, { from: Date.now() - 5 * DAY, days: 20 });

    // Another time zone moves ordinary lessons and the cancelled one, and nothing is doubled.
    await change({ timeZone: 'Asia/Colombo' });
    let items = await all();
    expect(kept.every((wanted) => items.some((item) => item.id === wanted))).toBe(true);
    const find = (wanted: string) => items.find((item) => item.id === wanted)!;
    expect(find(cancelled!.id)).toMatchObject({ status: 'cancelled', note: 'Holiday' });
    expect(find(cancelled!.id).startsAt.slice(11, 16)).toBe('06:30');
    expect(find(moved!.id)).toMatchObject({ moved: true, startsAt: `${later.date}T20:00:00.000Z` });
    const ordinary = items.filter((item) => !kept.includes(item.id));
    expect(new Set(ordinary.map((item) => item.startsAt.slice(11, 16)))).toEqual(
      new Set(['06:30']),
    );
    expect(ordinary.map((item) => item.startsAt.slice(0, 10))).not.toContain(
      cancelled!.startsAt.slice(0, 10),
    );

    // Without its line in the timetable a future lesson is gone. History and extra lessons stay.
    await change({ slots: [] });
    items = await all();
    expect(items.map((item) => item.id).sort()).toEqual([past!.id, attended!.id, extra.id].sort());

    await change({ slots, status: 'active' });
    expect((await all()).length).toBeGreaterThan(10);
    await change({ status: 'ended' });
    items = await all();
    expect(items.map((item) => item.id).sort()).toEqual([past!.id, attended!.id, extra.id].sort());
    await change({ status: 'active' });
    expect((await all()).length).toBeGreaterThan(10);
  });

  it('stops at the last day', async () => {
    const { id } = await openClass({ slots: everyDay('23:59'), endsOn: isoDay(5) });
    const before = (await lessons(owner, id)).length;
    expect(before).toBe(6);
    await owner.call('PATCH', `/classes/${id}`, { endsOn: isoDay(2) });
    expect(await lessons(owner, id)).toHaveLength(3);
    await owner.call('PATCH', `/classes/${id}`, { endsOn: null });
    expect((await lessons(owner, id)).length).toBeGreaterThan(before);
  });
});

describe('single lessons and attendance', () => {
  it('deletes only extra lessons, and gives moved ones the clock of the class', async () => {
    const { id } = await openClass({ timeZone: 'Asia/Colombo', slots: everyDay('12:00') });
    const [first] = await lessons(owner, id, { from: Date.now() });
    expect(await code(owner.call('DELETE', `/sessions/${first!.id}`))).toEqual([
      409,
      'session_not_extra',
    ]);
    const added = await owner.call('POST', `/classes/${id}/sessions`, {
      date: '2027-05-01',
      startTime: '09:00',
      durationMinutes: 60,
    });
    expect(added.json()).toMatchObject({ extra: true, startsAt: '2027-05-01T03:30:00.000Z' });
    expect(await status(owner.call('DELETE', `/sessions/${added.json<SessionDetail>().id}`))).toBe(
      204,
    );
  });

  it('records, changes and clears attendance, and counts it for the student', async () => {
    const { id } = await openClass({ slots: everyDay('12:00') });
    const [ann, ben, stranger] = [
      await person('student'),
      await person('student'),
      await person('student'),
    ];
    await join(id, ann, ben);
    const [, lesson, other] = await lessons(owner, id, { from: Date.now() });
    const mark = (p: Person, value: string | null, sessionId = lesson!.id) =>
      owner.call('PUT', `/sessions/${sessionId}/attendance`, {
        records: [{ userId: p.id, status: value }],
      });
    await shift(lesson!.id, 90);
    expect(await code(mark(ann, 'present'))).toEqual([409, 'session_not_started']);
    await shift(lesson!.id, 50);
    expect(await code(mark(stranger, 'present'))).toEqual([422, 'person_not_in_class']);
    await mark(ann, 'present');
    await mark(ben, 'absent');
    const changed = (await mark(ben, 'late')).json<SessionDetail>();
    expect(Object.fromEntries(changed.students.map((s) => [s.id, s.status]))).toEqual({
      [ann.id]: 'present',
      [ben.id]: 'late',
    });
    for (const [method, path, body] of [
      ['PUT', 'cancellation', {}],
      ['PUT', 'time', { date: isoDay(1), startTime: '10:00', durationMinutes: 60 }],
    ] as const) {
      expect(await code(owner.call(method, `/sessions/${lesson!.id}/${path}`, body))).toEqual([
        409,
        'attendance_taken',
      ]);
    }
    expect(await code(owner.call('DELETE', `/classes/${id}`))).toEqual([409, 'class_in_use']);

    const mine = (await ben.call('GET', '/learning/classes')).json<MyClassList>().items;
    expect(mine).toMatchObject([{ id, attendance: { present: 0, late: 1, absent: 0 } }]);
    const seen = (await lessons(ben, id)).find((item) => item.id === lesson!.id);
    expect(seen).toMatchObject({ attendance: 'late', staff: false });

    // Someone who left keeps their record in the lesson.
    await owner.call('DELETE', `/classes/${id}/students/${ben.id}`);
    const after = (await owner.call('GET', `/sessions/${lesson!.id}`)).json<SessionDetail>();
    expect(after.students).toHaveLength(2);
    const cleared = (await mark(ben, null)).json<SessionDetail>();
    expect(cleared.students.map((s) => s.id)).toEqual([ann.id]);

    await owner.call('PUT', `/sessions/${other!.id}/cancellation`, {});
    await shift(other!.id, 0);
    expect(await code(mark(ann, 'present', other!.id))).toEqual([409, 'session_cancelled']);
  });
});

describe('parents', () => {
  it('see the lessons and attendance of their own child, but cannot join', async () => {
    const { id } = await openClass({
      slots: everyDay('12:00'),
      meeting: { kind: 'link', url: 'https://meet.example.com/abc' },
    });
    const [child, other, parent] = [
      await person('student'),
      await person('student'),
      await person('parent'),
    ];
    await join(id, child, other);
    expect(await status(owner.call('PUT', `/users/${child.id}/guardians/${parent.id}`))).toBe(204);
    const [lesson] = await lessons(parent, id, { studentId: child.id });
    expect(lesson).toMatchObject({ classId: id, staff: false });
    expect(await lessons(parent, id)).toEqual([]);
    await shift(lesson!.id, 0);
    expect(await code(parent.call('GET', `/sessions/${lesson!.id}/meeting`))).toEqual([
      404,
      'class_session_not_found',
    ]);
    const classesOf = (p: Person) => parent.call('GET', `/learning/children/${p.id}/classes`);
    expect((await classesOf(child)).json<MyClassList>().items.map((c) => c.id)).toEqual([id]);
    expect(await status(classesOf(other))).toBe(404);
    const query = `from=2027-01-01T00:00:00Z&to=2027-01-02T00:00:00Z&studentId=${other.id}`;
    expect(await status(parent.call('GET', `/timetable?${query}`))).toBe(404);
  });
});

describe('online meetings', () => {
  it('opens for students shortly before the lesson and closes after it', async () => {
    const url = 'https://zoom.example.com/j/1?pwd=x';
    const { id } = await openClass({ slots: everyDay('12:00'), meeting: { kind: 'link', url } });
    const student = await person('student');
    await join(id, student);
    const [, lesson] = await lessons(owner, id, { from: Date.now() });
    const enter = (p: Person) => p.call('GET', `/sessions/${lesson!.id}/meeting`);
    for (const [minutes, expected] of [
      [16, 'too_early'],
      [14, null],
      [-85, null],
      [-95, 'session_over'],
    ] as const) {
      await shift(lesson!.id, minutes);
      const reply = await enter(student);
      if (expected) expect(reply.json<{ code: string }>().code).toBe(expected);
      else {
        expect([reply.statusCode, reply.headers.location]).toEqual([302, url]);
        expect(reply.headers['cache-control']).toBe('no-store');
      }
      expect(await status(enter(owner))).toBe(302);
    }
    await shift(lesson!.id, 5);
    await owner.call('PUT', `/sessions/${lesson!.id}/cancellation`, {});
    expect(await code(enter(student))).toEqual([409, 'session_cancelled']);
    await owner.call('DELETE', `/sessions/${lesson!.id}/cancellation`);
    await owner.call('PATCH', `/classes/${id}`, { meeting: { kind: 'none' } });
    expect(await code(enter(student))).toEqual([409, 'not_online']);
  });

  it('gives each class a private Jitsi room that keeps its name', async () => {
    const room = async (id: string) => {
      const [lesson] = await lessons(owner, id, { from: Date.now() });
      return (await owner.call('GET', `/sessions/${lesson!.id}/meeting`)).headers.location;
    };
    const make = () => openClass({ slots: everyDay('12:00'), meeting: { kind: 'jitsi' } });
    const [one, two] = [await make(), await make()];
    const address = await room(one.id);
    expect(address).toMatch(/^https:\/\/meet\.jit\.si\/[0-9a-f]{32}$/);
    expect(await room(two.id)).not.toBe(address);
    await owner.call('PATCH', `/classes/${one.id}`, { meeting: { kind: 'none' } });
    await owner.call('PATCH', `/classes/${one.id}`, { meeting: { kind: 'jitsi' } });
    expect(await room(one.id)).toBe(address);
  });

  it('signs a token for a Jitsi server that asks for one', async () => {
    const own = await startApp({
      JITSI_URL: 'https://video.example.org',
      JITSI_APP_ID: 'coderog',
      JITSI_APP_SECRET: 'a-shared-secret-of-enough-length',
    });
    try {
      const { id } = await openClass({ slots: everyDay('12:00'), meeting: { kind: 'jitsi' } });
      const student = await person('student');
      await join(id, student);
      const [, lesson] = await lessons(owner, id, { from: Date.now() });
      await shift(lesson!.id, 5);
      for (const [who, affiliation] of [
        [owner, 'owner'],
        [student, 'member'],
      ] as const) {
        const reply = await own.inject({
          url: `/api/v1/sessions/${lesson!.id}/meeting`,
          headers: { host: tenant.host, cookie: who.cookie },
        });
        const url = new URL(reply.headers.location as string);
        const [head, body, signature] = url.searchParams.get('jwt')!.split('.');
        expect(signature).toBe(
          createHmac('sha256', 'a-shared-secret-of-enough-length')
            .update(`${head}.${body}`)
            .digest('base64url'),
        );
        const claims = JSON.parse(Buffer.from(body!, 'base64url').toString()) as { exp: number };
        expect(claims).toMatchObject({
          iss: 'coderog',
          sub: 'video.example.org',
          room: url.pathname.slice(1),
          context: { user: { name: who.username, affiliation } },
        });
        expect(claims.exp * 1000).toBeGreaterThan(Date.now() + 60 * 60_000);
      }
    } finally {
      await own.close();
    }
  });
});

describe('announcements', () => {
  const publish = (by: Person, title: string, audience: object) =>
    by.call('POST', '/announcements', { title, body: 'Text', audience });
  const titles = async (by: Person, query = '') =>
    (await by.call('GET', `/announcements?limit=100${query}`))
      .json<AnnouncementList>()
      .items.map(({ title }) => title);

  it('reach the class, the branch below or everyone, and nobody else', async () => {
    const group = await openClass({
      courseId: await course('north-a'),
      orgUnitId: unit('north-a'),
    });
    const [inside, outside, south, parent, teacher] = [
      await person('student', 'north-a'),
      await person('student', 'north-a'),
      await person('student', 'south'),
      await person('parent'),
      await person('teacher', 'south'),
    ];
    await join(group.id, inside);
    await owner.call('PUT', `/users/${inside.id}/guardians/${parent.id}`);
    await owner.call('PUT', `/classes/${group.id}/teachers/${teacher.id}`);
    expect(await status(publish(teacher, 'to class', { classId: group.id }))).toBe(201);
    expect(await status(publish(owner, 'to north', { orgUnitId: unit('north') }))).toBe(201);
    expect(await status(publish(owner, 'to all', { orgUnitId: null }))).toBe(201);
    const mine = async (p: Person) =>
      (await titles(p)).filter((title) => title.startsWith('to ')).sort();
    expect(await mine(inside)).toEqual(['to all', 'to class', 'to north']);
    expect(await mine(outside)).toEqual(['to all', 'to north']);
    expect(await mine(south)).toEqual(['to all']);
    expect(await mine(parent)).toEqual(['to all', 'to class', 'to north']);
    expect(await mine(teacher)).toEqual(['to all', 'to class']);
    expect(await titles(owner, `&classId=${group.id}`)).toEqual(['to class']);
    expect(await titles(south, `&classId=${group.id}`)).toEqual([]);
  });

  it('come only from people who may write there, and go when they say so', async () => {
    const manager = await person('branch_manager', 'north');
    const student = await person('student', 'north-a');
    expect(await status(publish(manager, 'M', { orgUnitId: unit('north-a') }))).toBe(201);
    for (const orgUnitId of [unit('south'), null]) {
      expect(await status(publish(manager, 'M', { orgUnitId }))).toBe(403);
      expect(await status(publish(student, 'S', { orgUnitId }))).toBe(403);
    }
    expect(await status(publish(owner, 'X', { orgUnitId: NOBODY }))).toBe(422);
    expect(await status(publish(owner, 'X', { orgUnitId: null, classId: NOBODY }))).toBe(400);

    const list = (await student.call('GET', '/announcements')).json<AnnouncementList>().items;
    const { id, canDelete } = list.find((item) => item.title === 'M')!;
    expect(canDelete).toBe(false);
    expect(await status(student.call('DELETE', `/announcements/${id}`))).toBe(403);
    const stranger = await person('student', 'south');
    expect(await status(stranger.call('DELETE', `/announcements/${id}`))).toBe(404);
    expect(await status(owner.call('DELETE', `/announcements/${id}`))).toBe(204);
  });
});

it('keeps classes, lessons and announcements of another organization out of reach', async () => {
  const { id } = await openClass({ slots: everyDay('12:00') });
  const [lesson] = await lessons(owner, id);
  const news = await owner.call('POST', '/announcements', {
    title: 'Ours',
    body: 'x',
    audience: { orgUnitId: null },
  });
  const other = await freshTenant();
  const thief = await addPerson(app, other, [{ preset: 'owner' }]);
  for (const [method, url, body] of [
    ['GET', `/classes/${id}`],
    ['PATCH', `/classes/${id}`, { name: 'X' }],
    ['DELETE', `/classes/${id}`],
    ['GET', `/classes/${id}/students`],
    ['PUT', `/classes/${id}/teachers/${thief.id}`],
    ['GET', `/sessions/${lesson!.id}`],
    ['GET', `/sessions/${lesson!.id}/meeting`],
    ['PUT', `/sessions/${lesson!.id}/cancellation`, {}],
    ['DELETE', `/announcements/${news.json<{ id: string }>().id}`],
    ['POST', '/announcements', { title: 'X', body: 'x', audience: { classId: id } }],
  ] as const) {
    expect([url, await status(thief.call(method, url, body))]).toEqual([url, 404]);
  }
  expect(await lessons(thief, id)).toEqual([]);
  for (const url of ['/classes', '/announcements']) {
    expect((await thief.call('GET', url)).json()).toEqual({ items: [], nextCursor: null });
  }
});

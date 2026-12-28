import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  Analytics,
  AttendanceHistory,
  CertificateList,
  ClassDetail,
  CourseDetail,
  CourseReport,
  PresetRoleKey,
  PublicCertificate,
  ReportCard,
  ReportCardList,
  Term,
  TermList,
  TermStudentList,
} from '@coderog/contracts';
import { DEFAULT_GRADES } from '@coderog/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, dayIn } from '../src/dates.js';
import { toCsv } from '../src/http/csv.js';
import {
  addPerson,
  asOwner,
  caller,
  freshTenant,
  ownCell,
  type Person,
  startApp,
  type TestTenant,
  workNow,
} from './support.js';

const NOBODY = '00000000-0000-7000-8000-000000000000';
const today = dayIn('UTC');
let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Person;

beforeAll(async () => {
  tenant = await freshTenant();
  app = await startApp({ CELL_ID: await ownCell(tenant) });
  owner = await person('owner');
});
afterAll(() => app.close());

type Reply = ReturnType<Person['call']>;
type Place = keyof TestTenant['units'] | null;
async function ok<T>(reply: Reply): Promise<T> {
  const response = await reply;
  expect(response.statusCode, response.body).toBeLessThan(300);
  return (response.body ? response.json() : undefined) as T;
}
const code = async (reply: Reply) => {
  const response = await reply;
  return [response.statusCode, response.json<{ code?: string }>().code];
};
const unit = (place: Place) => place && tenant.units[place];
const person = (preset: PresetRoleKey, place: Place = null) =>
  addPerson(app, tenant, [{ preset, place: unit(place) }]);

async function course(students: Person[], place: Place = null, title = 'Algebra') {
  const { id } = await ok<CourseDetail>(
    owner.call('POST', '/courses', { title, orgUnitId: unit(place) }),
  );
  await ok(owner.call('PATCH', `/courses/${id}`, { status: 'published' }));
  if (students.length > 0) {
    await ok(
      owner.call('POST', `/courses/${id}/students`, { userIds: students.map((one) => one.id) }),
    );
  }
  return id;
}
async function openClass(courseId: string, students: Person[], place: Place = null) {
  const { id } = await ok<ClassDetail>(
    owner.call('POST', '/classes', {
      courseId,
      name: 'Group A',
      startsOn: today,
      orgUnitId: unit(place),
    }),
  );
  await ok(
    owner.call('POST', `/classes/${id}/students`, { userIds: students.map((one) => one.id) }),
  );
  return id;
}
/** Marked work that was due some days ago. Null: handed in and waiting. Undefined: nothing. */
async function graded(
  courseId: string,
  maxPoints: number,
  results: [Person, (number | null)?][],
  { daysAgo = 1, classId = null as string | null, title = 'Test' } = {},
) {
  await asOwner(tenant, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO assessments (tenant_id, course_id, class_id, kind, title, published, due_at, max_points)
       VALUES ($1, $2, $3, 'assignment', $4, true, now() - $5 * interval '1 day', $6) RETURNING id`,
      [tenant.id, courseId, classId, title, daysAgo, maxPoints],
    );
    for (const [who, points] of results) {
      if (points === undefined) continue;
      await client.query(
        `INSERT INTO submissions (tenant_id, assessment_id, user_id, status, submitted_at, points, marked_at)
         VALUES ($1, $2, $3, $4, now(), $5, $6)`,
        [
          tenant.id,
          rows[0]!.id,
          who.id,
          points === null ? 'submitted' : 'marked',
          points,
          points === null ? null : new Date(),
        ],
      );
    }
  });
}
async function lessons(classId: string, marks: [Person, string[]][], daysAgo = 1) {
  await asOwner(tenant, async (client) => {
    const most = Math.max(...marks.map(([, statuses]) => statuses.length));
    for (let index = 0; index < most; index += 1) {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO class_sessions (tenant_id, class_id, extra, starts_at, ends_at)
         VALUES ($1, $2, true, now() - $3 * interval '1 day' + $4 * interval '1 minute',
           now() - $3 * interval '1 day' + $4 * interval '1 minute' + interval '1 hour') RETURNING id`,
        [tenant.id, classId, daysAgo, index],
      );
      for (const [who, statuses] of marks) {
        if (!statuses[index]) continue;
        await client.query(
          `INSERT INTO attendance_records (tenant_id, session_id, user_id, status)
           VALUES ($1, $2, $3, $4)`,
          [tenant.id, rows[0]!.id, who.id, statuses[index]],
        );
      }
    }
  });
}
const term = (fields: object = {}) =>
  ok<Term>(
    owner.call('POST', '/terms', {
      title: 'Term 1',
      startsOn: addDays(today, -30),
      endsOn: today,
      ...fields,
    }),
  );
async function publish(id: string) {
  expect(await ok<Term>(owner.call('POST', `/terms/${id}/publish`))).toMatchObject({
    status: 'publishing',
  });
  await workNow(app, tenant);
}
const cardsOf = async (who: Person, studentId?: string) =>
  (
    await ok<ReportCardList>(
      who.call('GET', `/learning/report-cards${studentId ? `?studentId=${studentId}` : ''}`),
    )
  ).items;

describe('a parent', () => {
  it('sees attendance, results, fees, report cards and certificates of their own children only', async () => {
    const [mine, other, parent, stranger] = [
      await person('student'),
      await person('student'),
      await person('parent'),
      await person('parent'),
    ];
    await ok(owner.call('PUT', `/users/${mine.id}/guardians/${parent.id}`));
    await ok(owner.call('PUT', `/users/${other.id}/guardians/${stranger.id}`));
    const courseId = await course([mine, other]);
    const classId = await openClass(courseId, [mine, other]);
    await lessons(classId, [
      [mine, ['present', 'late', 'absent']],
      [other, ['absent', 'absent', 'absent']],
    ]);
    await graded(courseId, 10, [
      [mine, 8],
      [other, 2],
    ]);
    for (const who of [mine, other]) {
      await ok(
        owner.call('POST', '/invoices', {
          studentId: who.id,
          currency: 'USD',
          dueOn: addDays(today, 7),
          lines: [{ text: 'Books', quantity: 1, unitAmount: 100 }],
        }),
      );
    }
    await ok(owner.call('POST', '/certificates', { courseId, studentIds: [mine.id, other.id] }));
    const { id: termId } = await term();
    await publish(termId);

    const month = `from=${new Date(Date.now() - 864e6).toISOString()}&to=${new Date().toISOString()}`;
    const pages = [
      '/learning/attendance?',
      '/learning/invoices?',
      '/learning/report-cards?',
      '/learning/certificates?',
      `/timetable?${month}&`,
    ].map((path) => (id: string) => `${path}studentId=${id}`);
    const checks = [
      ...pages,
      (id: string) => `/learning/children/${id}/classes`,
      (id: string) => `/learning/children/${id}/assessments`,
    ];
    for (const path of checks) {
      const { items } = await ok<{ items: unknown[] }>(parent.call('GET', path(mine.id)));
      expect(items.length, path('mine')).toBeGreaterThan(0);
      expect(JSON.stringify(items)).not.toContain(other.username);
      expect(await code(parent.call('GET', path(other.id))), path('other')).toEqual([
        404,
        'user_not_found',
      ]);
      expect(await code(parent.call('GET', path(NOBODY)))).toEqual([404, 'user_not_found']);
      // One student does not see another one, and staff use their own pages.
      expect(await code(mine.call('GET', path(other.id)))).toEqual([404, 'user_not_found']);
      expect(await code(owner.call('GET', path(mine.id)))).toEqual([404, 'user_not_found']);
    }
    const attendance = await ok<AttendanceHistory>(
      parent.call('GET', `/learning/attendance?studentId=${mine.id}&limit=2`),
    );
    expect(attendance.totals).toEqual({ present: 1, late: 1, absent: 1, excused: 0 });
    expect(attendance.items.map(({ status }) => status)).toEqual(['absent', 'late']);
    const rest = await ok<AttendanceHistory>(
      parent.call(
        'GET',
        `/learning/attendance?studentId=${mine.id}&cursor=${attendance.nextCursor}`,
      ),
    );
    expect(rest.items.map(({ status }) => status)).toEqual(['present']);

    const [card] = await cardsOf(stranger, other.id);
    expect((await stranger.call('GET', `/learning/report-cards/${card!.id}`)).statusCode).toBe(200);
    for (const who of [parent, mine, owner]) {
      expect(await code(who.call('GET', `/learning/report-cards/${card!.id}`))).toEqual([
        404,
        'report_card_not_found',
      ]);
    }
    // From the moment that the office ends it, nothing is left to see.
    await ok(owner.call('DELETE', `/users/${mine.id}/guardians/${parent.id}`));
    for (const path of checks) {
      expect(await code(parent.call('GET', path(mine.id)))).toEqual([404, 'user_not_found']);
    }
  });
});

describe('report cards', () => {
  it('count work and lessons of the term, with zero for what was not handed in', async () => {
    const [student, classmate] = [await person('student'), await person('student')];
    const courseId = await course([student, classmate]);
    const classId = await openClass(courseId, [student]);
    const otherClass = await openClass(courseId, [classmate]);
    await graded(courseId, 30, [[student, 27]]);
    await graded(courseId, 10, [[student, 5]]);
    await graded(courseId, 10, [[student]]);
    // These do not count: waiting for marks, before the term, and meant for another class.
    await graded(courseId, 50, [[student, null]]);
    await graded(courseId, 50, [[student, 0]], { daysAgo: 40 });
    await graded(courseId, 50, [[student]], {
      classId: otherClass,
    });
    await lessons(classId, [[student, ['present', 'excused', 'absent']]]);
    await lessons(classId, [[student, ['absent']]], 40);
    const second = await course([student], null, 'Biology');
    await graded(second, 4, [[student, 1]]);
    const third = await course([student], null, 'Chemistry');

    const { id } = await term();
    await ok(
      owner.call('PUT', `/terms/${id}/comments`, {
        courseId,
        studentId: student.id,
        comment: 'Works well',
      }),
    );
    const preview = await ok<ReportCard>(owner.call('GET', `/terms/${id}/students/${student.id}`));
    expect(preview.id).toBeNull();
    expect(
      preview.content.courses.map(({ courseId, percent, grade }) => [courseId, percent, grade]),
    ).toEqual([
      [courseId, 64, 'C'],
      [second, 25, 'W'],
      [third, null, null],
    ]);
    expect(preview.content).toMatchObject({ average: 44.5, grade: 'S' });
    expect(preview.content.courses[0]).toMatchObject({
      attendance: { present: 1, late: 0, absent: 1, excused: 1 },
      comment: 'Works well',
      commentBy: owner.username,
    });
    expect(await cardsOf(student)).toEqual([]);

    await publish(id);
    const [card] = await cardsOf(student);
    expect(card).toMatchObject({ termTitle: 'Term 1', average: 44.5, grade: 'S' });
    const published = await ok<ReportCard>(
      student.call('GET', `/learning/report-cards/${card!.id}`),
    );
    expect(published.content).toEqual(preview.content);

    // Later marks change nothing until it is published again.
    await graded(second, 4, [[student, 4]]);
    expect((await cardsOf(student))[0]).toMatchObject({ average: 44.5 });
    expect(await code(owner.call('DELETE', `/terms/${id}`))).toEqual([409, 'term_published']);
    expect(
      await code(
        owner.call('PUT', `/terms/${id}/comments`, {
          courseId,
          studentId: student.id,
          comment: 'x',
        }),
      ),
    ).toEqual([409, 'term_published']);
    await ok(owner.call('POST', `/terms/${id}/withdraw`));
    expect(await cardsOf(student)).toEqual([]);
    expect(await code(student.call('GET', `/learning/report-cards/${card!.id}`))).toEqual([
      404,
      'report_card_not_found',
    ]);
    await publish(id);
    expect((await cardsOf(student))[0]).toMatchObject({ id: card!.id, average: 63.3 });
  });

  it('are made for more students than fit in one batch, and a withdrawn run stops', async () => {
    const own = await ok<{ id: string }>(
      owner.call('POST', '/organization/units', { kind: 'branch', name: 'Large' }),
    );
    const courseId = await course([]);
    await asOwner(tenant, (client) =>
      client.query(
        `WITH people AS (
           INSERT INTO users (tenant_id, display_name, username, status, password_hash)
           SELECT $1, 'S' || n, 'many-' || n, 'active', 'x' FROM generate_series(1, 230) n RETURNING id
         ), roles AS (
           INSERT INTO role_assignments (tenant_id, user_id, preset, org_unit_id)
           SELECT $1, id, 'student', $3 FROM people
         )
         INSERT INTO enrollments (tenant_id, course_id, user_id) SELECT $1, $2, id FROM people`,
        [tenant.id, courseId, own.id],
      ),
    );
    const { id } = await term({ orgUnitId: own.id });
    await ok(owner.call('POST', `/terms/${id}/publish`));
    await ok(owner.call('POST', `/terms/${id}/withdraw`));
    await workNow(app, tenant);
    const cards = () =>
      asOwner(tenant, async (client) => {
        const { rows } = await client.query<{ total: number }>(
          'SELECT count(*)::int AS total FROM report_cards WHERE term_id = $1',
          [id],
        );
        return rows[0]!.total;
      });
    expect(await cards()).toBe(0);
    await publish(id);
    expect(await cards()).toBe(230);
    const list = await ok<TermList>(owner.call('GET', '/terms'));
    expect(list.items.find((item) => item.id === id)).toMatchObject({ status: 'published' });
  });

  it('belong to the managers of their place', async () => {
    const [north, south] = [
      await person('branch_manager', 'north'),
      await person('branch_manager', 'south'),
    ];
    const [inside, outside] = [
      await person('student', 'north-a'),
      await person('student', 'south'),
    ];
    await course([inside, outside]);
    const input = { title: 'North', startsOn: addDays(today, -9), endsOn: today };
    const own = await ok<Term>(
      north.call('POST', '/terms', { ...input, orgUnitId: tenant.units.north }),
    );
    expect(await code(north.call('POST', '/terms', input))).toEqual([403, 'forbidden']);
    expect(await code(south.call('PUT', `/terms/${own.id}`, input))).toEqual([
      404,
      'term_not_found',
    ]);
    for (const path of ['students', `students/${inside.id}`]) {
      expect(await code(south.call('GET', `/terms/${own.id}/${path}`))).toEqual([
        404,
        'term_not_found',
      ]);
    }
    const { items } = await ok<TermStudentList>(north.call('GET', `/terms/${own.id}/students`));
    expect(items.map(({ id }) => id)).toContain(inside.id);
    expect(items.map(({ id }) => id)).not.toContain(outside.id);
    expect(await code(north.call('GET', `/terms/${own.id}/students/${outside.id}`))).toEqual([
      404,
      'report_card_not_found',
    ]);
    const titles = async (who: Person) =>
      (await ok<TermList>(who.call('GET', '/terms'))).items.map(({ id }) => id);
    expect(await titles(await person('teacher', 'north-a'))).toContain(own.id);
    expect(await titles(south)).not.toContain(own.id);
    expect(await code(inside.call('GET', '/terms'))).toEqual([403, 'forbidden']);
    // The grades count for everyone, so a branch cannot change them.
    const settings = {
      grades: DEFAULT_GRADES,
      certificateTitle: '',
      certificateText: '',
      signerName: '',
      signerRole: '',
    };
    expect(await code(north.call('PUT', '/report-settings', settings))).toEqual([403, 'forbidden']);
    expect(
      await code(
        owner.call('PUT', '/report-settings', { ...settings, grades: [{ grade: 'A', from: 50 }] }),
      ),
    ).toEqual([400, 'invalid_input']);
    expect(await ok(owner.call('PUT', '/report-settings', settings))).toEqual(settings);
  });

  it('take comments from the teachers of the student only', async () => {
    const [student, other, classTeacher, teacher] = [
      await person('student'),
      await person('student'),
      await person('teacher'),
      await person('teacher'),
    ];
    const courseId = await course([student, other]);
    const classId = await openClass(courseId, [student]);
    await ok(owner.call('PUT', `/classes/${classId}/teachers/${classTeacher.id}`));
    const { id } = await term();
    const path = `/terms/${id}/comments`;
    const about = (who: Person, comment = 'Good') => ({ courseId, studentId: who.id, comment });
    await ok(classTeacher.call('PUT', path, about(student)));
    for (const call of [
      classTeacher.call('PUT', path, about(other)),
      teacher.call('PUT', path, about(student)),
      teacher.call('GET', `${path}?courseId=${courseId}`),
    ]) {
      expect((await code(call))[0]).toBe(404);
    }
    expect(await code(student.call('PUT', path, about(student)))).toEqual([403, 'forbidden']);
    const list = await ok<CourseReport>(
      classTeacher.call('GET', `${path}?courseId=${courseId}&classId=${classId}`),
    );
    expect(list.items).toMatchObject([{ id: student.id, comment: 'Good' }]);
    await ok(classTeacher.call('PUT', path, about(student, '')));
    const all = await ok<CourseReport>(owner.call('GET', `${path}?courseId=${courseId}`));
    expect(all.items.map(({ comment }) => comment)).toEqual(['', '']);
  });
});

describe('certificates', () => {
  it('can be checked by anyone who has the code, until they are revoked', async () => {
    const [student, outsider, teacher] = [
      await person('student'),
      await person('student'),
      await person('teacher'),
    ];
    const courseId = await course([student]);
    const issue = (who: Person, ...students: Person[]) =>
      who.call('POST', '/certificates', { courseId, studentIds: students.map(({ id }) => id) });
    expect((await code(issue(teacher, student)))[0]).toBe(404);
    expect((await code(issue(student, student)))[0]).toBe(404);
    expect(await code(issue(owner, student, outsider))).toEqual([422, 'person_not_in_course']);
    const replies = await Promise.all([issue(owner, student), issue(owner, student)]);
    expect(replies.map((reply) => reply.statusCode)).toEqual([201, 201]);
    const [certificate, ...more] = (
      await ok<CertificateList>(owner.call('GET', `/certificates?courseId=${courseId}`))
    ).items;
    expect(more).toEqual([]);

    const visitor = caller(app, tenant.host);
    const check = (text: string) =>
      visitor('GET', `/site/certificates/${encodeURIComponent(text)}`);
    const typed = certificate!.code.toLowerCase().replaceAll('-', ' ');
    const seen = await ok<PublicCertificate>(check(typed));
    expect(seen).toMatchObject({
      studentName: student.username,
      courseTitle: 'Algebra',
      revoked: false,
    });
    expect(Object.keys(seen)).not.toContain('studentId');
    expect(await code(check('AAAA-BBBB-CCCC'))).toEqual([404, 'certificate_not_found']);
    // Another organization does not know this code.
    const elsewhere = await freshTenant();
    const second = await startApp();
    expect(
      await code(caller(second, elsewhere.host)('GET', `/site/certificates/${certificate!.code}`)),
    ).toEqual([404, 'certificate_not_found']);
    await second.close();

    const revoke = (who: Person) =>
      who.call('POST', `/certificates/${certificate!.id}/revoke`, { reason: 'By mistake' });
    expect(await code(revoke(teacher))).toEqual([404, 'certificate_not_found']);
    expect(await code(revoke(student))).toEqual([404, 'certificate_not_found']);
    await ok(revoke(owner));
    expect(await ok(check(typed))).toMatchObject({ revoked: true });
    expect(
      (await ok<CertificateList>(student.call('GET', '/learning/certificates'))).items,
    ).toEqual([]);
    // A new one can follow.
    expect((await ok<CertificateList>(issue(owner, student))).items).toHaveLength(2);
  });
});

describe('analytics', () => {
  it('add up the places of a manager and name the students who need help', async () => {
    const [good, weak] = [await person('student', 'south'), await person('student', 'south')];
    const manager = await person('branch_manager', 'south');
    const elsewhere = await person('branch_manager', 'north');
    const courseId = await course([good, weak], 'south', 'Physics');
    const classId = await openClass(courseId, [good, weak], 'south');
    await lessons(classId, [
      [good, ['present', 'late', 'present', 'excused']],
      [weak, ['absent', 'absent', 'present', 'absent']],
    ]);
    await graded(courseId, 10, [
      [good, 9],
      [weak, 5],
    ]);
    const query = `from=${addDays(today, -40)}&to=${today}`;
    const read = (who: Person, more = '') =>
      ok<Analytics>(who.call('GET', `/analytics?${query}${more}`));
    const result = await read(manager);
    expect(result.totals).toEqual({
      students: 2,
      newEnrollments: 2,
      lessonsHeld: 4,
      attendance: 57.1,
      result: 70,
    });
    expect(result.courses).toEqual([
      {
        id: courseId,
        title: 'Physics',
        students: 2,
        attendance: 57.1,
        result: 70,
        progress: null,
      },
    ]);
    expect(result.needHelp.map(({ id, attendance }) => [id, attendance])).toEqual([[weak.id, 25]]);
    expect(result.months.length).toBeGreaterThanOrEqual(2);
    expect(result.months.at(-1)).toMatchObject({ month: today.slice(0, 7), newEnrollments: 2 });
    expect(await read(owner, `&orgUnitId=${tenant.units.south}`)).toEqual(result);
    expect((await read(owner)).totals.students).toBeGreaterThan(2);
    expect((await read(elsewhere)).totals).toMatchObject({ students: 0, attendance: null });
    expect(
      await code(elsewhere.call('GET', `/analytics?${query}&orgUnitId=${tenant.units.south}`)),
    ).toEqual([422, 'org_unit_not_found']);
    expect(
      await code(owner.call('GET', `/analytics?from=${addDays(today, -500)}&to=${today}`)),
    ).toEqual([400, 'invalid_input']);
  });
});

describe('exports', () => {
  it('give the people of a place what they may see, and leave a trace', async () => {
    const student = await person('student', 'south');
    const courseId = await course([student], 'south');
    const classId = await openClass(courseId, [student], 'south');
    await lessons(classId, [[student, ['present']]]);
    await graded(courseId, 10, [[student, 7.5]], { title: '=1+1, "x"' });
    await ok(
      owner.call('POST', '/invoices', {
        studentId: student.id,
        currency: 'USD',
        dueOn: today,
        lines: [{ text: 'Books', quantity: 1, unitAmount: 1250_50 }],
      }),
    );
    const period = `from=${addDays(today, -3)}&to=${today}`;
    const get = async (who: Person, path: string) => {
      const reply = await who.call('GET', `/exports/${path}`);
      expect(reply.statusCode, reply.body).toBe(200);
      expect(reply.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(reply.headers['content-disposition']).toMatch(/^attachment/);
      return reply.body.trim().split('\r\n');
    };
    const grades = await get(owner, `grades?courseId=${courseId}`);
    expect(grades).toEqual(['Student,"\'=1+1, ""x"""', 'Out of,10', `${student.username},7.5`]);
    const attendance = await get(owner, `attendance?classId=${classId}&${period}`);
    expect(attendance[1]).toMatch(new RegExp(`Group A,${student.username},present$`));
    const accountant = await person('accountant', 'south');
    const invoices = await get(accountant, `invoices?${period}`);
    expect(invoices.at(-1)).toContain('1250.50');
    expect(await get(await person('accountant', 'north'), `invoices?${period}`)).toHaveLength(1);
    expect(await get(accountant, `payments?${period}`)).toHaveLength(1);

    for (const path of [`grades?courseId=${courseId}`, `attendance?classId=${classId}&${period}`]) {
      for (const who of [student, accountant, await person('teacher', 'south')]) {
        expect((await who.call('GET', `/exports/${path}`)).statusCode).toBe(404);
      }
    }
    const { items } = await ok<{ items: { action: string; details: object }[] }>(
      owner.call('GET', '/audit-logs'),
    );
    expect(items.find(({ action }) => action === 'data.exported')?.details).toMatchObject({
      what: 'payments',
    });
  });

  it('never start a formula', () => {
    const [line] = toCsv([['=A1', '+1', '-1', '@x', '\t=1', ' =1', 'a=b', -5, null]]).split('\r\n');
    expect(line).toBe("\uFEFF'=A1,'+1,'-1,'@x,'\t=1,' =1,a=b,-5,");
  });
});

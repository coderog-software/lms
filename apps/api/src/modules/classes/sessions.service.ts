import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ATTENDANCE_MINUTES_BEFORE,
  type AttendanceHistory,
  type AttendanceHistoryQuery,
  type AttendanceInput,
  type ClassExport,
  type ClassSession,
  isStaff,
  MAX_EXPORT_ROWS,
  type MyClassList,
  type SessionDetail,
  type SessionTime,
  type Timetable,
  type TimetableQuery,
} from '@coderog/contracts';
import { and, asc, desc, eq, gt, inArray, lt, or, type SQL, sql } from 'drizzle-orm';
import {
  attendanceRecords,
  classes,
  classSessions,
  classStudents,
  classTeachers,
  courses,
  enrollments,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import type { CsvRow } from '../../http/csv.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { Events } from '../events/index.js';
import { type Composer, Messages } from '../messages/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { attendanceCounts } from './attendance-counts.js';
import { ClassAccess, type ClassRow } from './class-access.js';
import { activeEnrollment } from './class-people.service.js';
import { addSessions, moments } from './timetable.js';

type SessionRow = typeof classSessions.$inferSelect;
const MAX_ROWS = 1000;
/** Time to correct a slip before parents hear about it. */
const ABSENCE_AFTER_SECONDS = 600;
/** Nobody wants to hear today about a lesson long ago. */
const ABSENCE_WITHIN_DAYS = 3;

/** Dated lessons: the timetable, changes to single lessons, and attendance. */
@Injectable()
export class SessionsService implements OnModuleInit {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(ClassAccess) private readonly access: ClassAccess,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(Events) private readonly events: Events,
  ) {}

  onModuleInit(): void {
    this.messages.register('absence', this.composeAbsence);
  }

  /** Tells the guardians of the students who are still marked absent. */
  private readonly composeAbsence: Composer = async (tx, sessionIds) => {
    const absent = await tx
      .select({
        sessionId: classSessions.id,
        startsAt: classSessions.startsAt,
        className: classes.name,
        studentId: users.id,
        student: users.displayName,
      })
      .from(attendanceRecords)
      .innerJoin(classSessions, eq(classSessions.id, attendanceRecords.sessionId))
      .innerJoin(classes, eq(classes.id, classSessions.classId))
      .innerJoin(users, eq(users.id, attendanceRecords.userId))
      .where(
        and(
          inArray(attendanceRecords.sessionId, sessionIds),
          eq(attendanceRecords.status, 'absent'),
          eq(classSessions.status, 'scheduled'),
          gt(classSessions.startsAt, sql`now() - ${ABSENCE_WITHIN_DAYS} * interval '1 day'`),
        ),
      );
    const guardians = await this.messages.guardians(
      tx,
      absent.map(({ studentId }) => studentId),
    );
    return {
      notes: absent.flatMap((row) =>
        guardians(row.studentId).map((userId) => ({
          about: `${row.sessionId}:${row.studentId}`,
          userId,
          path: `/children/${row.studentId}`,
          values: (format) => ({
            student: row.student,
            class: row.className,
            date: format.date(row.startsAt),
          }),
        })),
      ),
    };
  };

  /** How often I came, or a student that I follow, with the latest lessons first. */
  async attendance(
    auth: Auth,
    { studentId, cursor, limit }: AttendanceHistoryQuery,
  ): Promise<AttendanceHistory> {
    return this.db.run(async (tx) => {
      const student = await this.access.student(tx, auth, studentId);
      const counts = await tx
        .select({ status: attendanceRecords.status, total: sql<number>`count(*)::int` })
        .from(attendanceRecords)
        .where(eq(attendanceRecords.userId, student))
        .groupBy(attendanceRecords.status);
      const [last] = cursor
        ? await tx
            .select({ id: classSessions.id, startsAt: classSessions.startsAt })
            .from(classSessions)
            .where(eq(classSessions.id, cursor))
        : [];
      const rows = await tx
        .select({
          id: classSessions.id,
          className: classes.name,
          courseTitle: courses.title,
          startsAt: classSessions.startsAt,
          status: attendanceRecords.status,
        })
        .from(attendanceRecords)
        .innerJoin(classSessions, eq(classSessions.id, attendanceRecords.sessionId))
        .innerJoin(classes, eq(classes.id, classSessions.classId))
        .innerJoin(courses, eq(courses.id, classes.courseId))
        .where(
          and(
            eq(attendanceRecords.userId, student),
            last
              ? or(
                  lt(classSessions.startsAt, last.startsAt),
                  and(eq(classSessions.startsAt, last.startsAt), lt(classSessions.id, last.id)),
                )
              : undefined,
          ),
        )
        .orderBy(desc(classSessions.startsAt), desc(classSessions.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        totals: {
          present: 0,
          late: 0,
          absent: 0,
          excused: 0,
          ...Object.fromEntries(counts.map(({ status, total }) => [status, total])),
        },
        items: page.map((row) => ({ ...row, startsAt: row.startsAt.toISOString() })),
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  /** Lessons of my staff work and lessons that I attend, or those of a student that I follow. */
  async timetable(auth: Auth, query: TimetableQuery): Promise<Timetable> {
    return this.db.run(async (tx) => {
      const student = await this.access.student(tx, auth, query.studentId);
      const attended = await this.sessions(tx, query, this.access.attends(student), {
        staff: sql<boolean>`false`,
        student,
      });
      const visible =
        student === auth.userId && isStaff(auth.info.assignments)
          ? await this.sessions(tx, query, this.access.visible(auth), {
              staff: sql<boolean>`(${this.access.runs(auth) ?? sql`true`})`,
              student: null,
            })
          : [];
      // Someone can hold a lesson and also be listed as its student. Holding it wins.
      const items = new Map([...attended, ...visible].map((item) => [item.id, item]));
      return {
        items: [...items.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
        more: attended.length === MAX_ROWS || visible.length === MAX_ROWS,
      };
    });
  }

  /** The classes that I attend, or those of a student that I follow. */
  async myClasses(auth: Auth, studentId?: string): Promise<MyClassList> {
    return this.db.run(async (tx) => {
      const student = await this.access.student(tx, auth, studentId);
      const rows = await tx
        .select({ id: classes.id, name: classes.name, courseTitle: courses.title })
        .from(classes)
        .innerJoin(courses, eq(courses.id, classes.courseId))
        .where(this.access.attends(student))
        .orderBy(asc(courses.title), asc(classes.name), asc(classes.id));
      if (rows.length === 0) return { items: [] };
      const classIds = rows.map(({ id }) => id);
      const teachers = await tx
        .select({ classId: classTeachers.classId, name: users.displayName })
        .from(classTeachers)
        .innerJoin(users, eq(users.id, classTeachers.userId))
        .where(inArray(classTeachers.classId, classIds))
        .orderBy(asc(users.displayName));
      const counts = await attendanceCounts(tx, { classIds, userIds: [student] });
      return {
        items: rows.map((row) => ({
          ...row,
          teachers: teachers.filter(({ classId }) => classId === row.id).map(({ name }) => name),
          attendance: counts(row.id, student),
        })),
      };
    });
  }

  /** Every mark of a class in a period, one line for each. */
  async export(
    auth: Auth,
    { classId, from, to }: ClassExport,
    client: ClientInfo,
  ): Promise<CsvRow[]> {
    return this.db.run(async (tx) => {
      const { row } = await this.access.forStaff(tx, auth, classId, 'run');
      const start = sql`${classSessions.startsAt} AT TIME ZONE ${row.timeZone}`;
      const rows = await tx
        .select({
          date: sql<string>`to_char(${start}, 'YYYY-MM-DD')`,
          time: sql<string>`to_char(${start}, 'HH24:MI')`,
          student: users.displayName,
          status: attendanceRecords.status,
        })
        .from(attendanceRecords)
        .innerJoin(classSessions, eq(classSessions.id, attendanceRecords.sessionId))
        .innerJoin(users, eq(users.id, attendanceRecords.userId))
        .where(
          and(eq(classSessions.classId, classId), sql`(${start})::date BETWEEN ${from} AND ${to}`),
        )
        .orderBy(asc(classSessions.startsAt), asc(users.displayName), asc(users.id))
        .limit(MAX_EXPORT_ROWS + 1);
      await this.audit.recordExport(tx, client, auth, 'attendance', row.name, rows.length);
      return [
        ['Date', 'Time', 'Class', 'Student', 'Attendance'],
        ...rows.map(({ date, time, student, status }) => [date, time, row.name, student, status]),
      ];
    });
  }

  /** One lesson for the people who hold it. */
  get(auth: Auth, id: string): Promise<SessionDetail> {
    return this.db.run((tx) => this.read(tx, auth, id));
  }

  async add(
    auth: Auth,
    classId: string,
    input: SessionTime,
    client: ClientInfo,
  ): Promise<SessionDetail> {
    return this.db.run(async (tx) => {
      const { row } = await this.access.forStaff(tx, auth, classId, 'run', true);
      if (row.status === 'ended') {
        throw new ProblemException(409, 'class_ended', 'This class has ended');
      }
      const [session] = await tx
        .insert(classSessions)
        .values({
          tenantId: currentTenant().id,
          classId,
          extra: true,
          ...moments(input, row.timeZone),
        })
        .returning();
      await this.record(tx, auth, client, 'session.added', row, session!);
      return this.read(tx, auth, session!.id);
    });
  }

  async move(
    auth: Auth,
    id: string,
    input: SessionTime,
    client: ClientInfo,
  ): Promise<SessionDetail> {
    return this.change(auth, id, client, 'session.moved', (row, session) => ({
      ...moments(input, row.timeZone),
      moved: !session.extra,
    }));
  }

  cancel(auth: Auth, id: string, note: string, client: ClientInfo): Promise<SessionDetail> {
    return this.change(auth, id, client, 'session.cancelled', () => ({
      status: 'cancelled',
      note,
    }));
  }

  restore(auth: Auth, id: string, client: ClientInfo): Promise<SessionDetail> {
    return this.change(auth, id, client, 'session.restored', () => ({
      status: 'scheduled',
      note: '',
    }));
  }

  /** Only lessons that were added by hand. The timetable would make the others again. */
  async delete(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const { row, session } = await this.changeable(tx, auth, id);
      if (!session.extra) {
        throw new ProblemException(409, 'session_not_extra', 'Cancel this lesson instead');
      }
      await tx.delete(classSessions).where(eq(classSessions.id, id));
      await this.record(tx, auth, client, 'session.deleted', row, session);
    });
  }

  async takeAttendance(
    auth: Auth,
    id: string,
    { records }: AttendanceInput,
  ): Promise<SessionDetail> {
    return this.db.run(async (tx) => {
      const { session } = await this.find(tx, auth, id, true);
      if (session.status === 'cancelled') {
        throw new ProblemException(409, 'session_cancelled', 'This lesson is cancelled');
      }
      if (session.startsAt.getTime() - Date.now() > ATTENDANCE_MINUTES_BEFORE * 60_000) {
        throw new ProblemException(409, 'session_not_started', 'This lesson has not started yet');
      }
      const known = new Set((await this.expected(tx, session)).map((person) => person.id));
      if (records.some(({ userId }) => !known.has(userId))) {
        throw new ProblemException(422, 'person_not_in_class', 'Someone is not in this class');
      }
      const byPerson = new Map(records.map(({ userId, status }) => [userId, status]));
      const cleared = [...byPerson]
        .filter(([, status]) => status === null)
        .map(([userId]) => userId);
      if (cleared.length > 0) {
        await tx
          .delete(attendanceRecords)
          .where(
            and(eq(attendanceRecords.sessionId, id), inArray(attendanceRecords.userId, cleared)),
          );
      }
      const values = [...byPerson].flatMap(([userId, status]) =>
        status
          ? [{ tenantId: currentTenant().id, sessionId: id, userId, status, markedBy: auth.userId }]
          : [],
      );
      if (values.length > 0) {
        await tx
          .insert(attendanceRecords)
          .values(values)
          .onConflictDoUpdate({
            target: [
              attendanceRecords.tenantId,
              attendanceRecords.sessionId,
              attendanceRecords.userId,
            ],
            set: {
              status: sql`excluded.status`,
              markedBy: auth.userId,
              markedAt: new Date(),
            },
            // Who marked it stays, unless it really changed.
            setWhere: sql`${attendanceRecords.status} <> excluded.status`,
          });
      }
      if (values.some(({ status }) => status === 'absent')) {
        await this.messages.notify(tx, 'absence', [id], ABSENCE_AFTER_SECONDS);
      }
      await this.events.emit(tx, 'attendance.recorded', [
        { sessionId: id, classId: session.classId },
      ]);
      return this.read(tx, auth, id);
    });
  }

  /** A lesson with its class, for joining the meeting. Tells whether I hold it or attend it. */
  async forJoining(
    auth: Auth,
    id: string,
  ): Promise<{ row: ClassRow; session: SessionRow; staff: boolean }> {
    return this.db.run(async (tx) => {
      const lesson = (condition: SQL | undefined) =>
        tx
          .select({ row: classes, session: classSessions })
          .from(classSessions)
          .innerJoin(classes, eq(classes.id, classSessions.classId))
          .innerJoin(courses, eq(courses.id, classes.courseId))
          .where(and(eq(classSessions.id, id), condition));
      if (isStaff(auth.info.assignments)) {
        const [held] = await lesson(undefined);
        const can = held && (await this.rights(tx, auth, held.row.id));
        if (held && can?.run) return { ...held, staff: true };
      }
      const [attended] = await lesson(this.access.attends(auth.userId));
      if (!attended) throw sessionNotFound();
      return { ...attended, staff: false };
    });
  }

  private async rights(tx: TenantTransaction, auth: Auth, classId: string) {
    try {
      return (await this.access.forStaff(tx, auth, classId)).can;
    } catch (error) {
      if (error instanceof ProblemException) return null;
      throw error;
    }
  }

  /** Lessons in a period, of the classes for which `condition` holds. */
  private async sessions(
    tx: TenantTransaction,
    { from, to, classId }: TimetableQuery,
    condition: SQL | undefined,
    { staff, student }: { staff: SQL<boolean>; student: string | null },
  ): Promise<ClassSession[]> {
    const which = and(condition, classId ? eq(classes.id, classId) : undefined);
    await addSessions(tx, which, new Date(to));
    const rows = await tx
      .select({
        session: classSessions,
        row: classes,
        courseTitle: courses.title,
        attendance: attendanceRecords.status,
        staff,
      })
      .from(classSessions)
      .innerJoin(classes, eq(classes.id, classSessions.classId))
      .innerJoin(courses, eq(courses.id, classes.courseId))
      .leftJoin(
        attendanceRecords,
        student
          ? and(
              eq(attendanceRecords.sessionId, classSessions.id),
              eq(attendanceRecords.userId, student),
            )
          : sql`false`,
      )
      .where(
        and(
          which,
          gt(classSessions.endsAt, new Date(from)),
          lt(classSessions.startsAt, new Date(to)),
        ),
      )
      .orderBy(asc(classSessions.startsAt), asc(classSessions.id))
      .limit(MAX_ROWS);
    return rows.map(toSession);
  }

  private async read(tx: TenantTransaction, auth: Auth, id: string): Promise<SessionDetail> {
    const { row, course, session } = await this.find(tx, auth, id);
    return {
      ...toSession({ row, session, courseTitle: course.title, attendance: null, staff: true }),
      students: await this.expected(tx, session),
    };
  }

  /** Students of the class now, and anyone else who already has attendance for this lesson. */
  private expected(tx: TenantTransaction, session: SessionRow): Promise<SessionDetail['students']> {
    return tx
      .select({
        id: users.id,
        displayName: users.displayName,
        status: attendanceRecords.status,
      })
      .from(users)
      .leftJoin(
        attendanceRecords,
        and(eq(attendanceRecords.userId, users.id), eq(attendanceRecords.sessionId, session.id)),
      )
      .where(
        or(
          sql`${attendanceRecords.status} IS NOT NULL`,
          sql`EXISTS (SELECT 1 FROM ${classStudents} JOIN ${enrollments} ON ${activeEnrollment}
            WHERE ${classStudents.classId} = ${session.classId}
              AND ${classStudents.userId} = ${users}.id)`,
        ),
      )
      .orderBy(asc(users.displayName), asc(users.id));
  }

  private async change(
    auth: Auth,
    id: string,
    client: ClientInfo,
    action: 'session.moved' | 'session.cancelled' | 'session.restored',
    values: (
      row: ClassRow,
      session: SessionRow,
    ) => Parameters<ReturnType<TenantTransaction['update']>['set']>[0],
  ): Promise<SessionDetail> {
    return this.db.run(async (tx) => {
      const { row, session } = await this.changeable(tx, auth, id);
      await tx.update(classSessions).set(values(row, session)).where(eq(classSessions.id, id));
      await this.record(tx, auth, client, action, row, session);
      return this.read(tx, auth, id);
    });
  }

  /** A lesson with attendance took place, so it stays as it is. */
  private async changeable(tx: TenantTransaction, auth: Auth, id: string) {
    const found = await this.find(tx, auth, id, true);
    const [record] = await tx
      .select({ id: attendanceRecords.userId })
      .from(attendanceRecords)
      .where(eq(attendanceRecords.sessionId, id))
      .limit(1);
    if (record) {
      throw new ProblemException(409, 'attendance_taken', 'This lesson already has attendance');
    }
    return found;
  }

  private async find(tx: TenantTransaction, auth: Auth, id: string, lock = false) {
    const lesson = tx.select().from(classSessions).where(eq(classSessions.id, id));
    const [known] = await lesson;
    if (!known) throw sessionNotFound();
    // The class first, as everywhere, so that two changes never wait for each other in a circle.
    const { row, course } = await this.access.forStaff(tx, auth, known.classId, 'run', lock);
    if (!lock) return { row, course, session: known };
    const [session] = await tx.select().from(classSessions).where(eq(classSessions.id, id));
    if (!session) throw sessionNotFound();
    return { row, course, session };
  }

  private async record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action:
      | 'session.added'
      | 'session.moved'
      | 'session.cancelled'
      | 'session.restored'
      | 'session.deleted',
    row: ClassRow,
    session: SessionRow,
  ): Promise<void> {
    await this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id: row.id, name: row.name },
      details: { lesson: session.id, startsAt: session.startsAt.toISOString() },
    });
    await this.events.emit(tx, 'session.changed', [
      { sessionId: session.id, classId: row.id, change: action.replace('session.', '') },
    ]);
  }
}

const toSession = ({
  row,
  session,
  ...rest
}: {
  row: ClassRow;
  session: SessionRow;
  courseTitle: string;
  staff: boolean;
  attendance: ClassSession['attendance'];
}): ClassSession => ({
  id: session.id,
  classId: row.id,
  className: row.name,
  timeZone: row.timeZone,
  startsAt: session.startsAt.toISOString(),
  endsAt: session.endsAt.toISOString(),
  status: session.status,
  moved: session.moved,
  extra: session.extra,
  note: session.note,
  online: row.meetingKind !== 'none',
  ...rest,
});

const sessionNotFound = () =>
  new ProblemException(404, 'class_session_not_found', 'This lesson does not exist');

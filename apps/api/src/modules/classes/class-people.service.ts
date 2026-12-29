import { Inject, Injectable } from '@nestjs/common';
import type {
  CandidateList,
  CandidateQuery,
  ClassStudent,
  CourseListQuery,
} from '@coderog/contracts';
import { and, asc, desc, eq, inArray, lt, or, type SQL, sql } from 'drizzle-orm';
import { classStudents, classTeachers, enrollments, users } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { CourseAccess, CoursePeople, forbidden, matchesPerson } from '../courses/index.js';
import { Events } from '../events/index.js';
import { JobQueue } from '../jobs/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { attendanceCounts } from './attendance-counts.js';
import { ClassAccess, type ClassRow } from './class-access.js';

const contact = sql<string>`coalesce(${users.email}, ${users.username}, '')`;

/** Students and teachers of a class. */
@Injectable()
export class ClassPeople {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(ClassAccess) private readonly access: ClassAccess,
    @Inject(CourseAccess) private readonly courseAccess: CourseAccess,
    @Inject(CoursePeople) private readonly coursePeople: CoursePeople,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Events) private readonly events: Events,
  ) {}

  async students(
    auth: Auth,
    classId: string,
    { search, cursor, limit }: CourseListQuery,
  ): Promise<{ items: ClassStudent[]; nextCursor: string | null }> {
    return this.db.run(async (tx) => {
      const { can } = await this.access.forStaff(tx, auth, classId);
      const rows = await tx
        .select({ id: users.id, displayName: users.displayName, contact })
        .from(classStudents)
        .innerJoin(users, eq(users.id, classStudents.userId))
        .innerJoin(enrollments, activeEnrollment)
        .where(
          and(
            eq(classStudents.classId, classId),
            // Teachers see their whole class. The office sees its own students.
            can.run ? undefined : this.courseAccess.peopleInReach(auth, 'enrollments.manage'),
            matchesPerson(search),
            cursor ? lt(users.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(users.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const counts = await attendanceCounts(tx, {
        classIds: [classId],
        userIds: page.map(({ id }) => id),
      });
      return {
        items: page.map((row) => ({ ...row, attendance: counts(classId, row.id) })),
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  /** People who could be added, at most 20. */
  async candidates(
    auth: Auth,
    classId: string,
    { kind, search }: CandidateQuery,
  ): Promise<CandidateList> {
    return this.db.run(async (tx) => {
      const { row, can } = await this.access.forStaff(tx, auth, classId);
      const allowed: (SQL | undefined)[] = [];
      if (kind === 'teacher') {
        if (!can.manage) throw forbidden();
        allowed.push(this.coursePeople.eligible(auth, 'teacher'));
      } else {
        if (!can.edit && !can.enroll) throw forbidden();
        // Whoever edits the class chooses from its course. The office can also enroll new students.
        if (can.edit) {
          allowed.push(sql`EXISTS (SELECT 1 FROM ${enrollments}
            WHERE ${enrollments.courseId} = ${row.courseId} AND ${enrollments.userId} = ${users}.id
              AND ${enrollments.status} = 'active')`);
        }
        if (can.enroll) allowed.push(this.coursePeople.eligible(auth, 'student'));
      }
      const already =
        kind === 'teacher'
          ? sql`EXISTS (SELECT 1 FROM ${classTeachers}
              WHERE ${classTeachers.classId} = ${classId} AND ${classTeachers.userId} = ${users}.id)`
          : sql`EXISTS (SELECT 1 FROM ${classStudents} JOIN ${enrollments} ON ${activeEnrollment}
              WHERE ${classStudents.classId} = ${classId} AND ${classStudents.userId} = ${users}.id)`;
      const items = await tx
        .select({ id: users.id, displayName: users.displayName, contact })
        .from(users)
        .where(and(or(...allowed), sql`NOT ${already}`, matchesPerson(search)))
        .orderBy(asc(users.displayName), asc(users.id))
        .limit(20);
      return { items };
    });
  }

  /** Students who are not in the course yet are enrolled in it too. */
  async addStudents(
    auth: Auth,
    classId: string,
    userIds: string[],
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const { row, course, can } = await this.access.forStaff(tx, auth, classId, undefined, true);
      if (!can.edit && !can.enroll) throw forbidden();
      if (row.status === 'ended') {
        throw new ProblemException(409, 'class_ended', 'This class has ended');
      }
      const wanted = [...new Set(userIds)];
      const enrolled = can.edit
        ? await tx
            .select({ id: users.id, displayName: users.displayName })
            .from(enrollments)
            .innerJoin(users, eq(users.id, enrollments.userId))
            .where(
              and(
                eq(enrollments.courseId, course.id),
                eq(enrollments.status, 'active'),
                inArray(enrollments.userId, wanted),
              ),
            )
        : [];
      const others = wanted.filter((id) => !enrolled.some((person) => person.id === id));
      if (others.length > 0) {
        if (!can.enroll) throw notEligible();
        await this.coursePeople.enrollIn(tx, auth, course, others, client);
      }
      const added = await tx
        .insert(classStudents)
        .values(
          wanted.map((userId) => ({
            tenantId: currentTenant().id,
            classId,
            courseId: course.id,
            userId,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: classStudents.userId });
      if (added.length > 0) {
        await this.jobs.add(tx, 'finance.bill', { userIds: added.map(({ id }) => id) });
      }
      const people = await this.names(
        tx,
        added.map(({ id }) => id),
      );
      for (const person of people) {
        await this.record(tx, auth, client, 'class.student_added', person, row);
      }
      await this.events.emit(
        tx,
        'class.student_added',
        added.map(({ id }) => ({ classId, studentId: id })),
      );
    });
  }

  /** The student stays in the course, and the attendance stays too. */
  async removeStudent(
    auth: Auth,
    classId: string,
    userId: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const { row, can } = await this.access.forStaff(tx, auth, classId, undefined, true);
      if (!can.edit && !can.enroll) throw forbidden();
      const [person] = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(classStudents)
        .innerJoin(users, eq(users.id, classStudents.userId))
        .where(
          and(
            eq(classStudents.classId, classId),
            eq(classStudents.userId, userId),
            can.edit ? undefined : this.courseAccess.peopleInReach(auth, 'enrollments.manage'),
          ),
        );
      if (!person) throw personNotFound();
      await tx
        .delete(classStudents)
        .where(and(eq(classStudents.classId, classId), eq(classStudents.userId, userId)));
      await this.record(tx, auth, client, 'class.student_removed', person, row);
      await this.events.emit(tx, 'class.student_removed', [{ classId, studentId: userId }]);
    });
  }

  async addTeacher(auth: Auth, classId: string, userId: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const { row } = await this.access.forStaff(tx, auth, classId, 'manage', true);
      const [person] = await this.coursePeople.checked(tx, auth, 'teacher', [userId]);
      const added = await tx
        .insert(classTeachers)
        .values({ tenantId: currentTenant().id, classId, userId })
        .onConflictDoNothing()
        .returning({ id: classTeachers.userId });
      if (added.length > 0) {
        await this.record(tx, auth, client, 'class.teacher_added', person!, row);
      }
    });
  }

  async removeTeacher(
    auth: Auth,
    classId: string,
    userId: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const { row } = await this.access.forStaff(tx, auth, classId, 'manage', true);
      const removed = await tx
        .delete(classTeachers)
        .where(and(eq(classTeachers.classId, classId), eq(classTeachers.userId, userId)))
        .returning({ id: classTeachers.userId });
      const [person] = await this.names(tx, [userId]);
      if (removed.length === 0 || !person) throw personNotFound();
      await this.record(tx, auth, client, 'class.teacher_removed', person, row);
    });
  }

  private async names(
    tx: TenantTransaction,
    ids: string[],
  ): Promise<{ id: string; displayName: string }[]> {
    if (ids.length === 0) return [];
    return tx
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(inArray(users.id, ids));
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action:
      | 'class.student_added'
      | 'class.student_removed'
      | 'class.teacher_added'
      | 'class.teacher_removed',
    person: { id: string; displayName: string },
    row: ClassRow,
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id: person.id, name: person.displayName },
      details: { class: row.name },
    });
  }
}

/** For joining a student of a class with their enrollment in its course. */
export const activeEnrollment = and(
  eq(enrollments.courseId, classStudents.courseId),
  eq(enrollments.userId, classStudents.userId),
  eq(enrollments.status, 'active'),
)!;

const personNotFound = () =>
  new ProblemException(404, 'user_not_found', 'This person does not exist');
const notEligible = () =>
  new ProblemException(422, 'person_not_eligible', 'Some of these people cannot be added');

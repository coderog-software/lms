import { Inject, Injectable } from '@nestjs/common';
import {
  type CandidateList,
  type CandidateQuery,
  type CourseListQuery,
  type CourseStudentList,
  PRESET_ROLE_KEYS,
  presetRole,
} from '@coderog/contracts';
import { and, asc, desc, eq, ilike, inArray, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import {
  courseTeachers,
  enrollments,
  lessonProgress,
  lessons,
  roleAssignments,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { Events } from '../events/index.js';
import { JobQueue } from '../jobs/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { CourseAccess, type CourseRow } from './course-access.js';

const STAFF_PRESETS = PRESET_ROLE_KEYS.filter((key) => presetRole(key).staff);
const contact = sql<string>`coalesce(${users.email}, ${users.username}, '')`;

/** Students and teachers of a course. */
@Injectable()
export class CoursePeople {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(CourseAccess) private readonly access: CourseAccess,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Events) private readonly events: Events,
  ) {}

  /** Students with their progress, newest account first. */
  async students(
    auth: Auth,
    courseId: string,
    { search, cursor, limit }: CourseListQuery,
  ): Promise<CourseStudentList> {
    return this.db.run(async (tx) => {
      const { can } = await this.access.forStaff(tx, auth, courseId);
      const [published] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(lessons)
        .where(and(eq(lessons.courseId, courseId), lessons.published));
      const rows = await tx
        .select({
          id: users.id,
          displayName: users.displayName,
          contact,
          enrolledAt: enrollments.enrolledAt,
          completed: sql<number>`(SELECT count(*)::int FROM ${lessonProgress}
            JOIN ${lessons} ON ${lessons.id} = ${lessonProgress.lessonId}
            WHERE ${lessonProgress.userId} = ${users.id} AND ${lessons.courseId} = ${courseId}
              AND ${lessons.published})`,
        })
        .from(enrollments)
        .innerJoin(users, eq(users.id, enrollments.userId))
        .where(
          and(
            eq(enrollments.courseId, courseId),
            eq(enrollments.status, 'active'),
            // Teachers see their whole class. The office sees its own students.
            can.edit ? undefined : this.access.peopleInReach(auth, 'enrollments.manage'),
            matchesPerson(search),
            cursor ? lt(users.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(users.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        items: page.map((row) => ({
          ...row,
          enrolledAt: row.enrolledAt.toISOString(),
          lessons: published!.total,
        })),
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  /** People who could be added. */
  async candidates(
    auth: Auth,
    courseId: string,
    { kind, search }: CandidateQuery,
  ): Promise<CandidateList> {
    return this.db.run(async (tx) => {
      await this.access.forStaff(tx, auth, courseId, kind === 'student' ? 'enroll' : 'manage');
      const already =
        kind === 'student'
          ? sql`EXISTS (SELECT 1 FROM ${enrollments} WHERE ${and(
              eq(enrollments.courseId, courseId),
              eq(enrollments.userId, users.id),
              eq(enrollments.status, 'active'),
            )})`
          : sql`EXISTS (SELECT 1 FROM ${courseTeachers} WHERE ${and(
              eq(courseTeachers.courseId, courseId),
              eq(courseTeachers.userId, users.id),
            )})`;
      const items = await tx
        .select({ id: users.id, displayName: users.displayName, contact })
        .from(users)
        .where(and(this.eligible(auth, kind), sql`NOT ${already}`, matchesPerson(search)))
        .orderBy(asc(users.displayName), asc(users.id))
        .limit(20);
      return { items };
    });
  }

  async enroll(auth: Auth, courseId: string, userIds: string[], client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const { course } = await this.access.forStaff(tx, auth, courseId, 'enroll', true);
      await this.enrollIn(tx, auth, course, userIds, client);
    });
  }

  /** The caller has checked that this person may enroll students in the course. */
  async enrollIn(
    tx: TenantTransaction,
    auth: Auth,
    course: CourseRow,
    userIds: string[],
    client: ClientInfo,
  ): Promise<void> {
    if (course.status === 'archived') {
      throw new ProblemException(409, 'course_archived', 'This course is archived');
    }
    const people = await this.checked(tx, auth, 'student', userIds);
    const added = await tx
      .insert(enrollments)
      .values(
        people.map(({ id }) => ({
          tenantId: currentTenant().id,
          courseId: course.id,
          userId: id,
        })),
      )
      .onConflictDoUpdate({
        target: [enrollments.tenantId, enrollments.courseId, enrollments.userId],
        set: { status: 'active', enrolledAt: new Date() },
        setWhere: eq(enrollments.status, 'removed'),
      })
      .returning({ id: enrollments.userId });
    await this.jobs.add(tx, 'finance.bill', { userIds: people.map(({ id }) => id) });
    for (const person of people) {
      await this.record(tx, auth, client, 'enrollment.added', person, course);
    }
    await this.events.emit(
      tx,
      'enrollment.added',
      added.map(({ id }) => ({ courseId: course.id, studentId: id })),
    );
  }

  async unenroll(auth: Auth, courseId: string, userId: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const { course } = await this.access.forStaff(tx, auth, courseId, 'enroll', true);
      const [person] = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .innerJoin(enrollments, eq(enrollments.userId, users.id))
        .where(
          and(
            eq(users.id, userId),
            eq(enrollments.courseId, courseId),
            eq(enrollments.status, 'active'),
            this.access.peopleInReach(auth, 'enrollments.manage'),
          ),
        );
      if (!person) throw personNotFound();
      await tx
        .update(enrollments)
        .set({ status: 'removed' })
        .where(and(eq(enrollments.courseId, courseId), eq(enrollments.userId, userId)));
      await this.record(tx, auth, client, 'enrollment.removed', person, course);
      await this.events.emit(tx, 'enrollment.removed', [{ courseId, studentId: userId }]);
    });
  }

  async addTeacher(
    auth: Auth,
    courseId: string,
    userId: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const { course } = await this.access.forStaff(tx, auth, courseId, 'manage', true);
      const [person] = await this.checked(tx, auth, 'teacher', [userId]);
      const added = await tx
        .insert(courseTeachers)
        .values({ tenantId: currentTenant().id, courseId, userId })
        .onConflictDoNothing()
        .returning({ id: courseTeachers.userId });
      if (added.length > 0) {
        await this.record(tx, auth, client, 'course.teacher_added', person!, course);
      }
    });
  }

  async removeTeacher(
    auth: Auth,
    courseId: string,
    userId: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const { course } = await this.access.forStaff(tx, auth, courseId, 'manage', true);
      const removed = await tx
        .delete(courseTeachers)
        .where(and(eq(courseTeachers.courseId, courseId), eq(courseTeachers.userId, userId)))
        .returning({ id: courseTeachers.userId });
      if (removed.length === 0) throw personNotFound();
      const [person] = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(eq(users.id, userId));
      await this.record(tx, auth, client, 'course.teacher_removed', person!, course);
    });
  }

  /** Everyone who may be added as this, within reach. */
  eligible(auth: Auth, kind: 'student' | 'teacher'): SQL | undefined {
    const role =
      kind === 'student'
        ? eq(roleAssignments.preset, 'student')
        : or(isNull(roleAssignments.preset), inArray(roleAssignments.preset, STAFF_PRESETS));
    return and(
      ne(users.status, 'disabled'),
      sql`EXISTS (SELECT 1 FROM ${roleAssignments} WHERE ${and(
        eq(roleAssignments.userId, users.id),
        role,
      )})`,
      this.access.peopleInReach(auth, kind === 'student' ? 'enrollments.manage' : 'courses.manage'),
    );
  }

  async checked(
    tx: TenantTransaction,
    auth: Auth,
    kind: 'student' | 'teacher',
    userIds: string[],
  ): Promise<{ id: string; displayName: string }[]> {
    const wanted = [...new Set(userIds)];
    const people = await tx
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(and(inArray(users.id, wanted), this.eligible(auth, kind)));
    if (people.length !== wanted.length) {
      throw new ProblemException(
        422,
        'person_not_eligible',
        'Some of these people cannot be added',
      );
    }
    return people;
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action:
      'enrollment.added' | 'enrollment.removed' | 'course.teacher_added' | 'course.teacher_removed',
    person: { id: string; displayName: string },
    course: CourseRow,
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id: person.id, name: person.displayName },
      details: { course: course.title },
    });
  }
}

/** Finds people by name, email address or username. */
export function matchesPerson(search: string): SQL | undefined {
  if (!search) return undefined;
  const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  return or(
    ilike(users.displayName, pattern),
    ilike(users.email, pattern),
    ilike(users.username, pattern),
  );
}

const personNotFound = () =>
  new ProblemException(404, 'user_not_found', 'This person does not exist');

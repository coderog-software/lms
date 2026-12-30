import { Inject, Injectable } from '@nestjs/common';
import type {
  ChildList,
  LearnCourse,
  LearnLesson,
  MyCourse,
  MyCourseList,
} from '@coderog/contracts';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  courses,
  enrollments,
  guardianships,
  lessonProgress,
  lessons,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { Events } from '../events/index.js';
import { FileService } from '../files/index.js';
import { JobQueue } from '../jobs/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { CourseAccess, courseNotFound, forbidden } from './course-access.js';
import { readOutline } from './courses.service.js';

/** What students do: join, read lessons and mark them complete. */
@Injectable()
export class LearningService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(CourseAccess) private readonly access: CourseAccess,
    @Inject(FileService) private readonly files: FileService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Events) private readonly events: Events,
  ) {}

  async myCourses(auth: Auth): Promise<MyCourseList> {
    const found = await this.db.run((tx) => this.coursesOf(tx, [auth.userId]));
    return { items: found.get(auth.userId) ?? [] };
  }

  /** The students whose guardian I am, and how they are doing. */
  async children(auth: Auth): Promise<ChildList> {
    return this.db.run(async (tx) => {
      const children = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(guardianships)
        .innerJoin(users, eq(users.id, guardianships.studentId))
        .where(eq(guardianships.guardianId, auth.userId))
        .orderBy(asc(users.displayName), asc(users.id));
      const found = await this.coursesOf(
        tx,
        children.map((child) => child.id),
      );
      return {
        items: children.map((child) => ({ ...child, courses: found.get(child.id) ?? [] })),
      };
    });
  }

  async course(auth: Auth, id: string): Promise<LearnCourse> {
    return this.db.run(async (tx) => {
      const { course, enrolled } = await this.access.forLearning(tx, auth, id);
      const done = await this.completedIn(tx, auth, id);
      const locks = enrolled ? await this.access.lessonLocks(tx, [auth.userId], id) : [];
      return {
        id: course.id,
        title: course.title,
        subject: course.subject,
        summary: course.summary,
        enrolled,
        lockedBy: locks.map(({ invoiceId }) => invoiceId),
        modules: (await readOutline(tx, id))
          .map((module) => ({
            ...module,
            lessons: module.lessons
              .filter((lesson) => lesson.published || !enrolled)
              .map(({ id, title }) => ({ id, title, completed: done.has(id) })),
          }))
          .filter((module) => module.lessons.length > 0),
      };
    });
  }

  async lesson(auth: Auth, id: string): Promise<LearnLesson> {
    return this.db.run(async (tx) => {
      const { lesson } = await this.access.lessonForLearning(tx, auth, id);
      const { courseId, title, body, videoUrl } = lesson;
      return {
        id,
        courseId,
        title,
        body,
        videoUrl,
        files: await this.files.list(tx, 'lesson', id),
      };
    });
  }

  async setCompleted(auth: Auth, lessonId: string, completed: boolean): Promise<void> {
    await this.db.run(async (tx) => {
      const { enrolled } = await this.access.lessonForLearning(tx, auth, lessonId);
      // Someone who only looks at a course has no progress in it.
      if (!enrolled) throw forbidden();
      if (completed) {
        await tx
          .insert(lessonProgress)
          .values({ tenantId: currentTenant().id, userId: auth.userId, lessonId })
          .onConflictDoNothing();
      } else {
        await tx
          .delete(lessonProgress)
          .where(
            and(eq(lessonProgress.userId, auth.userId), eq(lessonProgress.lessonId, lessonId)),
          );
      }
    });
  }

  /** Joins a course that is open to all students. */
  async join(auth: Auth, courseId: string, client: ClientInfo): Promise<void> {
    if (!auth.info.assignments.some(({ preset }) => preset === 'student')) throw forbidden();
    await this.db.run(async (tx) => {
      const [course] = await tx
        .select()
        .from(courses)
        .where(
          and(
            eq(courses.id, courseId),
            eq(courses.status, 'published'),
            courses.listed,
            courses.selfEnroll,
          ),
        );
      if (!course) throw courseNotFound();
      const added = await tx
        .insert(enrollments)
        .values({ tenantId: currentTenant().id, courseId, userId: auth.userId })
        .onConflictDoNothing()
        .returning({ id: enrollments.userId });
      if (added.length === 0) {
        const [existing] = await tx
          .select({ status: enrollments.status })
          .from(enrollments)
          .where(and(eq(enrollments.courseId, courseId), eq(enrollments.userId, auth.userId)));
        // Whoever was removed by the staff cannot simply come back.
        if (existing?.status !== 'active') {
          throw new ProblemException(403, 'enrollment_removed', 'Ask the office to add you again');
        }
        return;
      }
      await this.jobs.add(tx, 'finance.bill', { userIds: [auth.userId] });
      const person = { id: auth.userId, name: auth.displayName };
      await this.audit.record(tx, client, {
        action: 'enrollment.added',
        actor: person,
        target: person,
        details: { course: course.title },
      });
      await this.events.emit(tx, 'enrollment.added', [{ courseId, studentId: auth.userId }]);
    });
  }

  /** Published courses of these students, with their progress, in one query. */
  private async coursesOf(
    tx: TenantTransaction,
    userIds: string[],
  ): Promise<Map<string, MyCourse[]>> {
    const found = new Map<string, MyCourse[]>();
    if (userIds.length === 0) return found;
    const rows = await tx
      .select({
        userId: enrollments.userId,
        id: courses.id,
        title: courses.title,
        subject: courses.subject,
        lessons: sql<number>`count(${lessons.id})::int`,
        completed: sql<number>`count(${lessonProgress.lessonId})::int`,
      })
      .from(enrollments)
      .innerJoin(courses, eq(courses.id, enrollments.courseId))
      .leftJoin(lessons, and(eq(lessons.courseId, courses.id), lessons.published))
      .leftJoin(
        lessonProgress,
        and(eq(lessonProgress.lessonId, lessons.id), eq(lessonProgress.userId, enrollments.userId)),
      )
      .where(
        and(
          inArray(enrollments.userId, userIds),
          eq(enrollments.status, 'active'),
          eq(courses.status, 'published'),
        ),
      )
      .groupBy(enrollments.userId, courses.id)
      .orderBy(asc(courses.title), asc(courses.id));
    const locks = await this.access.lessonLocks(tx, userIds);
    for (const { userId, ...course } of rows) {
      const locked = locks.some((lock) => lock.studentId === userId && lock.courseId === course.id);
      found.set(userId, [...(found.get(userId) ?? []), { ...course, locked }]);
    }
    return found;
  }

  private async completedIn(
    tx: TenantTransaction,
    auth: Auth,
    courseId: string,
  ): Promise<Set<string>> {
    const rows = await tx
      .select({ id: lessonProgress.lessonId })
      .from(lessonProgress)
      .innerJoin(lessons, eq(lessons.id, lessonProgress.lessonId))
      .where(and(eq(lessonProgress.userId, auth.userId), eq(lessons.courseId, courseId)));
    return new Set(rows.map((row) => row.id));
  }
}

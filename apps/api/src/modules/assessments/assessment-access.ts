import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, or, type SQL, sql } from 'drizzle-orm';
import {
  assessmentExceptions,
  assessments,
  classes,
  classStudents,
  courses,
  enrollments,
  submissions,
} from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { ClassAccess } from '../classes/index.js';
import { CourseAccess } from '../courses/index.js';
import type { TenantTransaction } from '../tenancy/index.js';

export type AssessmentRow = typeof assessments.$inferSelect;
export type SubmissionRow = typeof submissions.$inferSelect;
export type ExceptionRow = typeof assessmentExceptions.$inferSelect;

/** The rules for one student. */
export const withException = (row: AssessmentRow, other: ExceptionRow | null): AssessmentRow => ({
  ...row,
  opensAt: other?.opensAt ?? row.opensAt,
  dueAt: other?.dueAt ?? row.dueAt,
  timeLimitMinutes: other?.timeLimitMinutes ?? row.timeLimitMinutes,
  maxAttempts: other?.maxAttempts ?? row.maxAttempts,
});
/** For queries that join assessments. */
export const exceptionOf = (userId: string | SQL) =>
  and(
    eq(assessmentExceptions.assessmentId, assessments.id),
    sql`${assessmentExceptions.userId} = ${userId}`,
  );

export const assessmentNotFound = () =>
  new ProblemException(404, 'assessment_not_found', 'This work does not exist');
export const submissionNotFound = () =>
  new ProblemException(404, 'submission_not_found', 'This work does not exist');

/**
 * Who may do what with assignments and quizzes. The people who edit the course run all of them. A
 * teacher who is named only on a class runs those of that class. Students see what is published for
 * them, and parents see no more than the state and the points.
 */
@Injectable()
export class AssessmentAccess {
  constructor(
    @Inject(CourseAccess) private readonly courseAccess: CourseAccess,
    @Inject(ClassAccess) private readonly classAccess: ClassAccess,
  ) {}

  /** For the people who run it. Anyone who does not even see the course is told nothing. */
  async forStaff(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    lock?: 'update' | 'key share',
  ): Promise<AssessmentRow> {
    const query = tx.select().from(assessments).where(eq(assessments.id, id));
    const [row] = await (lock ? query.for(lock) : query);
    if (!row) throw assessmentNotFound();
    try {
      await this.place(tx, auth, row);
    } catch (error) {
      if (error instanceof ProblemException && error.getStatus() === 404)
        throw assessmentNotFound();
      throw error;
    }
    return row;
  }

  /** Whether I may run work in a course, or in one of its classes. */
  async place(
    tx: TenantTransaction,
    auth: Auth,
    { courseId, classId }: { courseId: string; classId: string | null },
  ): Promise<void> {
    if (!classId) {
      await this.courseAccess.forStaff(tx, auth, courseId, 'edit');
      return;
    }
    const { course } = await this.classAccess.forStaff(tx, auth, classId, 'run');
    if (course.id !== courseId) {
      throw new ProblemException(422, 'class_not_in_course', 'The class is of another course');
    }
  }

  /** Whether I may run any work of the course, also when I only teach one of its classes. */
  async runsIn(tx: TenantTransaction, auth: Auth, courseId: string): Promise<boolean> {
    if (await this.editsCourse(tx, auth, courseId)) return true;
    const [one] = await tx
      .select({ id: classes.id })
      .from(classes)
      .innerJoin(courses, eq(courses.id, classes.courseId))
      .where(and(eq(classes.courseId, courseId), this.runs(auth)))
      .limit(1);
    return one !== undefined;
  }

  async editsCourse(tx: TenantTransaction, auth: Auth, courseId: string): Promise<boolean> {
    try {
      return (await this.courseAccess.forStaff(tx, auth, courseId)).can.edit;
    } catch (error) {
      if (error instanceof ProblemException) return false;
      throw error;
    }
  }

  /**
   * The same rule as `forStaff`, for lists that join courses, and classes if there is one.
   * Undefined means everything.
   */
  runs(auth: Auth): SQL | undefined {
    return this.classAccess.runs(auth);
  }

  /** What a student has to do, for queries that join courses. */
  meantFor(userId: string): SQL {
    return and(
      assessments.published,
      eq(courses.status, 'published'),
      sql`EXISTS (SELECT 1 FROM ${enrollments} WHERE ${enrollments.courseId} = ${assessments.courseId}
        AND ${enrollments.userId} = ${userId} AND ${enrollments.status} = 'active')`,
      // Also when the class has ended, so that its results can still be seen.
      or(
        isNull(assessments.classId),
        sql`EXISTS (SELECT 1 FROM ${classStudents}
          WHERE ${classStudents.classId} = ${assessments.classId}
            AND ${classStudents.userId} = ${userId})`,
      ),
    )!;
  }

  /** With the rules for this student. */
  async forStudent(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
  ): Promise<{ row: AssessmentRow; courseTitle: string; className: string | null }> {
    const [found] = await tx
      .select({
        row: assessments,
        exception: assessmentExceptions,
        courseTitle: courses.title,
        className: classes.name,
      })
      .from(assessments)
      .innerJoin(courses, eq(courses.id, assessments.courseId))
      .leftJoin(classes, eq(classes.id, assessments.classId))
      .leftJoin(assessmentExceptions, exceptionOf(auth.userId))
      .where(and(eq(assessments.id, id), this.meantFor(auth.userId)));
    if (!found) throw assessmentNotFound();
    const { row, exception, ...names } = found;
    return { row: withException(row, exception), ...names };
  }
}

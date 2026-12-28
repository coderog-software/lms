import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, or, type SQL, sql } from 'drizzle-orm';
import {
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

  async forStudent(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
  ): Promise<{ row: AssessmentRow; courseTitle: string; className: string | null }> {
    const [found] = await tx
      .select({ row: assessments, courseTitle: courses.title, className: classes.name })
      .from(assessments)
      .innerJoin(courses, eq(courses.id, assessments.courseId))
      .leftJoin(classes, eq(classes.id, assessments.classId))
      .where(and(eq(assessments.id, id), this.meantFor(auth.userId)));
    if (!found) throw assessmentNotFound();
    return found;
  }
}

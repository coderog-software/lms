import { Inject, Injectable } from '@nestjs/common';
import { isStaff } from '@coderog/contracts';
import { and, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import {
  classes,
  classStudents,
  classTeachers,
  courses,
  enrollments,
  guardianships,
} from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { CourseAccess, type CourseRow, forbidden, reaches } from '../courses/index.js';
import type { TenantTransaction } from '../tenancy/index.js';

export type ClassRow = typeof classes.$inferSelect;

export interface ClassRights {
  run: boolean;
  edit: boolean;
  manage: boolean;
  enroll: boolean;
}

export const classNotFound = () =>
  new ProblemException(404, 'class_not_found', 'This class does not exist');

/**
 * Who may do what with a class. The people who edit its course may change it. A teacher who is named
 * only on the class holds its lessons and nothing more.
 */
@Injectable()
export class ClassAccess {
  constructor(@Inject(CourseAccess) private readonly courseAccess: CourseAccess) {}

  /** A class for the people who run it. Anyone else is told that it does not exist. */
  async forStaff(
    tx: TenantTransaction,
    auth: Auth,
    classId: string,
    needs?: keyof ClassRights,
    lock = false,
  ): Promise<{ row: ClassRow; course: CourseRow; can: ClassRights }> {
    const query = tx
      .select({
        row: classes,
        course: courses,
        teachesClass: this.teaches(auth),
        teachesCourse: this.courseAccess.teaches(auth),
      })
      .from(classes)
      .innerJoin(courses, eq(courses.id, classes.courseId))
      .where(eq(classes.id, classId));
    const [found] = await (lock ? query.for('update', { of: classes }) : query);
    if (!found) throw classNotFound();
    const { row, course } = found;
    const manage =
      reaches(auth, 'courses.manage', row.orgUnitId) ||
      reaches(auth, 'courses.manage', course.orgUnitId);
    const edit = manage || found.teachesCourse;
    const can = {
      manage,
      edit,
      run: edit || found.teachesClass,
      // A branch may add its own students to a class of the whole organization.
      enroll:
        reaches(auth, 'enrollments.manage', row.orgUnitId) ||
        (row.orgUnitId === null && auth.access.hasAnywhere('enrollments.manage')),
    };
    if (!can.run && !can.enroll) throw classNotFound();
    if (needs && !can[needs]) throw forbidden();
    return { row, course, can };
  }

  /**
   * The same rule as `forStaff`, for lists that join classes and courses. Undefined means every
   * class.
   */
  visible(auth: Auth): SQL | undefined {
    const runs = this.runs(auth);
    const enroll = auth.access.where('enrollments.manage');
    if (!runs || enroll === 'all') return undefined;
    if (enroll.size === 0) return runs;
    return or(runs, inArray(classes.orgUnitId, [...enroll]), isNull(classes.orgUnitId));
  }

  /** Classes whose lessons I may hold. Undefined means every class. */
  runs(auth: Auth): SQL | undefined {
    const manage = auth.access.where('courses.manage');
    if (manage === 'all') return undefined;
    const units = [...manage];
    return or(
      this.teaches(auth),
      this.courseAccess.teaches(auth),
      units.length > 0 ? inArray(classes.orgUnitId, units) : undefined,
      units.length > 0 ? inArray(courses.orgUnitId, units) : undefined,
    );
  }

  /** Classes that this student attends now, for lists that join classes and courses. */
  attends(userId: string): SQL {
    return and(
      eq(classes.status, 'active'),
      eq(courses.status, 'published'),
      sql`EXISTS (SELECT 1 FROM ${classStudents} JOIN ${enrollments}
        ON ${enrollments.courseId} = ${classStudents.courseId}
          AND ${enrollments.userId} = ${classStudents.userId}
        WHERE ${classStudents.classId} = ${classes}.id AND ${classStudents.userId} = ${userId}
          AND ${enrollments.status} = 'active')`,
    )!;
  }

  /** The student whose classes to show: myself, or a student whose guardian I am. */
  async student(tx: TenantTransaction, auth: Auth, studentId?: string): Promise<string> {
    if (!studentId || studentId === auth.userId) return auth.userId;
    const [link] = await tx
      .select({ id: guardianships.studentId })
      .from(guardianships)
      .where(
        and(eq(guardianships.studentId, studentId), eq(guardianships.guardianId, auth.userId)),
      );
    if (!link) throw new ProblemException(404, 'user_not_found', 'This person does not exist');
    return link.id;
  }

  /** Being named on a class gives nothing to someone who is no longer staff. */
  private teaches(auth: Auth): SQL<boolean> {
    if (!isStaff(auth.info.assignments)) return sql<boolean>`false`;
    return sql<boolean>`EXISTS (SELECT 1 FROM ${classTeachers}
      WHERE ${classTeachers.classId} = ${classes}.id AND ${classTeachers.userId} = ${auth.userId})`;
  }
}

import { Inject, Injectable } from '@nestjs/common';
import { isStaff, type Permission } from '@coderog/contracts';
import { and, asc, eq, inArray, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import {
  courses,
  courseTeachers,
  enrollments,
  fees,
  invoices,
  lessons,
  paymentCards,
  paymentExtensions,
  roleAssignments,
  users,
} from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { OrganizationReader } from '../organization/index.js';
import type { TenantTransaction } from '../tenancy/index.js';

export type CourseRow = typeof courses.$inferSelect;
type LessonRow = typeof lessons.$inferSelect;

export interface CourseRights {
  /** Change the content and publish it. */
  edit: boolean;
  /** Also choose teachers and the branch. */
  manage: boolean;
  enroll: boolean;
}

export const courseNotFound = () =>
  new ProblemException(404, 'course_not_found', 'This course does not exist');
export const lessonNotFound = () =>
  new ProblemException(404, 'lesson_not_found', 'This lesson does not exist');
const feesUnpaid = () =>
  new ProblemException(403, 'fees_unpaid', 'The lessons are closed until the fees are paid');
export const forbidden = () =>
  new ProblemException(403, 'forbidden', 'You do not have permission to do this');

/** Whether a permission reaches a place. Null stands for the whole organization. */
export function reaches(auth: Auth, permission: Permission, orgUnitId: string | null): boolean {
  const reach = auth.access.where(permission);
  return reach === 'all' || (orgUnitId !== null && reach.has(orgUnitId));
}

/**
 * Who may do what with a course. Staff reach courses through a permission in the course's branch,
 * or by being named as its teacher. Students reach only published courses they are enrolled in.
 */
@Injectable()
export class CourseAccess {
  constructor(@Inject(OrganizationReader) private readonly organization: OrganizationReader) {}

  /** A course for the people who run it. Anyone else is told that it does not exist. */
  async forStaff(
    tx: TenantTransaction,
    auth: Auth,
    courseId: string,
    needs?: keyof CourseRights,
    lock = false,
  ): Promise<{ course: CourseRow; can: CourseRights }> {
    const query = tx
      .select({ course: courses, teaches: this.teaches(auth) })
      .from(courses)
      .where(eq(courses.id, courseId));
    const [row] = await (lock ? query.for('update') : query);
    if (!row) throw courseNotFound();
    const { course } = row;
    const manage = reaches(auth, 'courses.manage', course.orgUnitId);
    const can = {
      manage,
      edit: manage || row.teaches,
      // A branch may enroll its own students in a course of the whole organization.
      enroll:
        reaches(auth, 'enrollments.manage', course.orgUnitId) ||
        (course.orgUnitId === null && auth.access.hasAnywhere('enrollments.manage')),
    };
    if (!can.edit && !can.enroll) throw courseNotFound();
    if (needs && !can[needs]) throw forbidden();
    return { course, can };
  }

  /** The same rule as `forStaff`, for lists. Undefined means every course. */
  visible(auth: Auth): SQL | undefined {
    const manage = auth.access.where('courses.manage');
    const enroll = auth.access.where('enrollments.manage');
    if (manage === 'all' || enroll === 'all') return undefined;
    const units = [...manage, ...enroll];
    return or(
      this.teaches(auth),
      units.length > 0 ? inArray(courses.orgUnitId, units) : undefined,
      enroll.size > 0 ? isNull(courses.orgUnitId) : undefined,
    );
  }

  /** A course as a student sees it. People who may edit it can look too. */
  async forLearning(
    tx: TenantTransaction,
    auth: Auth,
    courseId: string,
  ): Promise<{ course: CourseRow; enrolled: boolean }> {
    const [row] = await tx
      .select({ course: courses, status: enrollments.status })
      .from(courses)
      .leftJoin(
        enrollments,
        and(eq(enrollments.courseId, courses.id), eq(enrollments.userId, auth.userId)),
      )
      .where(eq(courses.id, courseId));
    if (row?.status === 'active' && row.course.status === 'published') {
      return { course: row.course, enrolled: true };
    }
    if (!isStaff(auth.info.assignments)) throw courseNotFound();
    const { course, can } = await this.forStaff(tx, auth, courseId);
    if (!can.edit) throw courseNotFound();
    return { course, enrolled: false };
  }

  /** A lesson as a student sees it. Closed while the student owes a fee that locks the course. */
  async lessonForLearning(
    tx: TenantTransaction,
    auth: Auth,
    lessonId: string,
  ): Promise<{ lesson: LessonRow; enrolled: boolean }> {
    const [lesson] = await tx.select().from(lessons).where(eq(lessons.id, lessonId));
    if (!lesson) throw lessonNotFound();
    const { enrolled } = await this.forLearning(tx, auth, lesson.courseId);
    if (enrolled && !lesson.published) throw lessonNotFound();
    if (enrolled) {
      const locks = await this.lessonLocks(tx, [auth.userId], lesson.courseId);
      if (locks.length > 0) throw feesUnpaid();
    }
    return { lesson, enrolled };
  }

  /** Unpaid invoices that close the lessons of a course for these students, the oldest first. */
  lessonLocks(
    tx: TenantTransaction,
    studentIds: string[],
    courseId?: string,
  ): Promise<{ invoiceId: string; studentId: string; courseId: string }[]> {
    // A saved card that works pays this invoice by itself within a day, so nobody waits for that.
    // If it has not happened by the last day to pay, something is wrong, and the card counts no more.
    const paidByCard = sql`(${invoices.period} <> '' AND EXISTS (SELECT 1 FROM ${paymentCards}
      WHERE ${paymentCards.studentId} = ${invoices.studentId}
        AND ${paymentCards.status} = 'active'
        AND ${paymentCards.failures} = 0
        AND ${paymentCards.coversFrom} <= ${invoices.createdAt}))`;
    return tx
      .select({ invoiceId: invoices.id, studentId: invoices.studentId, courseId: fees.courseId })
      .from(invoices)
      .innerJoin(fees, eq(fees.id, invoices.feeId))
      .where(
        and(
          inArray(invoices.studentId, studentIds),
          eq(invoices.state, 'open'),
          courseId ? eq(fees.courseId, courseId) : undefined,
          or(
            and(eq(fees.lessonLock, 'unpaid'), sql`NOT ${paidByCard}`),
            and(ne(fees.lessonLock, 'never'), lt(invoices.dueOn, this.organization.today)),
          ),
          sql`NOT EXISTS (SELECT 1 FROM ${paymentExtensions}
            WHERE ${paymentExtensions.studentId} = ${invoices.studentId}
              AND ${paymentExtensions.endsOn} >= ${this.organization.today})`,
        ),
      )
      .orderBy(asc(invoices.dueOn), asc(invoices.number));
  }

  /** People within reach of a permission, through a role in one of its places. */
  peopleInReach(auth: Auth, permission: Permission): SQL | undefined {
    const reach = auth.access.where(permission);
    if (reach === 'all') return undefined;
    if (reach.size === 0) return sql`false`;
    return sql`EXISTS (SELECT 1 FROM ${roleAssignments} WHERE ${and(
      eq(roleAssignments.userId, users.id),
      inArray(roleAssignments.orgUnitId, [...reach]),
    )})`;
  }

  /** Being named on a course gives nothing to someone who is no longer staff. */
  teaches(auth: Auth): SQL<boolean> {
    if (!isStaff(auth.info.assignments)) return sql<boolean>`false`;
    return sql<boolean>`EXISTS (SELECT 1 FROM ${courseTeachers} WHERE ${and(
      // Written with the table's name, which a query of one table would otherwise leave out.
      sql`${courseTeachers.courseId} = ${courses}.id`,
      eq(courseTeachers.userId, auth.userId),
    )})`;
  }
}

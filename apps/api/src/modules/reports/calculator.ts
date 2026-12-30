import { Inject, Injectable } from '@nestjs/common';
import {
  type AttendanceCounts,
  type GradeStep,
  gradeFor,
  type ReportContent,
} from '@coderog/contracts';
import { and, asc, eq, inArray, ne, type SQL, sql } from 'drizzle-orm';
import {
  assessmentExceptions,
  assessments,
  attendanceRecords,
  classes,
  classSessions,
  classStudents,
  courses,
  enrollments,
  reportComments,
  submissions,
  type terms,
  users,
} from '../../database/schema.js';
import { gradeOf, Papers } from '../assessments/index.js';
import { OrganizationReader } from '../organization/index.js';
import type { TenantTransaction } from '../tenancy/index.js';
import { ReportSettingsService } from './settings.service.js';

export type TermRow = typeof terms.$inferSelect;

/**
 * Works out what a report card says.
 *
 * Work counts in the term in which it is due. Its rule says which attempt counts, more points weigh more, and
 * work that was not handed in in time counts as zero. Work that waits for its marks does not count.
 */
@Injectable()
export class Calculator {
  constructor(
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(ReportSettingsService) private readonly settings: ReportSettingsService,
    @Inject(Papers) private readonly papers: Papers,
  ) {}

  async compute(
    tx: TenantTransaction,
    term: TermRow,
    studentIds: string[],
    courseId?: string,
  ): Promise<Map<string, ReportContent>> {
    if (studentIds.length === 0) return new Map();
    const { grades } = await this.settings.read(tx);
    const timeZone = await this.organization.timeZone(tx, term.orgUnitId);
    const inTerm = (
      moment: SQL,
    ) => sql`${moment} >= ${term.startsOn}::timestamp AT TIME ZONE ${timeZone}
      AND ${moment} < (${term.endsOn}::date + 1)::timestamp AT TIME ZONE ${timeZone}`;

    const people = await tx
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(inArray(users.id, studentIds));
    const attended = await tx
      .select({ userId: enrollments.userId, courseId: courses.id, title: courses.title })
      .from(enrollments)
      .innerJoin(courses, eq(courses.id, enrollments.courseId))
      .where(
        and(
          inArray(enrollments.userId, studentIds),
          eq(enrollments.status, 'active'),
          ne(courses.status, 'draft'),
          courseId ? eq(courses.id, courseId) : undefined,
        ),
      )
      .orderBy(asc(courses.title), asc(courses.id));
    const work = await this.work(tx, inTerm, studentIds, courseId);
    const lessons = await tx
      .select({
        userId: attendanceRecords.userId,
        courseId: classes.courseId,
        status: attendanceRecords.status,
        total: sql<number>`count(*)::int`,
      })
      .from(attendanceRecords)
      .innerJoin(classSessions, eq(classSessions.id, attendanceRecords.sessionId))
      .innerJoin(classes, eq(classes.id, classSessions.classId))
      .where(
        and(
          inArray(attendanceRecords.userId, studentIds),
          eq(classSessions.status, 'scheduled'),
          inTerm(sql`${classSessions.startsAt}`),
          courseId ? eq(classes.courseId, courseId) : undefined,
        ),
      )
      .groupBy(attendanceRecords.userId, classes.courseId, attendanceRecords.status);
    const comments = await tx
      .select({ row: reportComments, author: users.displayName })
      .from(reportComments)
      .leftJoin(users, eq(users.id, reportComments.authorId))
      .where(
        and(eq(reportComments.termId, term.id), inArray(reportComments.studentId, studentIds)),
      );

    const byStudentAndCourse = <T extends { userId: string; courseId: string }>(rows: T[]) =>
      Map.groupBy(rows, (row) => `${row.userId} ${row.courseId}`);
    const workOf = byStudentAndCourse(work);
    const lessonsOf = byStudentAndCourse(lessons);
    const commentOf = new Map(
      comments.map((found) => [`${found.row.studentId} ${found.row.courseId}`, found]),
    );
    const coursesOf = Map.groupBy(attended, ({ userId }) => userId);
    return new Map(
      people.map((person) => {
        const parts = (coursesOf.get(person.id) ?? []).map((course) => {
          const key = `${person.id} ${course.courseId}`;
          const items = (workOf.get(key) ?? []).map(({ title, points, maxPoints }) => ({
            title,
            points,
            maxPoints,
          }));
          const percent = percentOf(items);
          const attendance: AttendanceCounts = { present: 0, late: 0, absent: 0, excused: 0 };
          for (const { status, total } of lessonsOf.get(key) ?? []) attendance[status] = total;
          const comment = commentOf.get(key);
          return {
            courseId: course.courseId,
            title: course.title,
            percent,
            grade: toGrade(grades, percent),
            items,
            attendance,
            comment: comment?.row.text ?? '',
            commentBy: comment?.author ?? '',
          };
        });
        const results = parts.flatMap(({ percent }) => (percent === null ? [] : [percent]));
        const average = results.length
          ? round(results.reduce((sum, one) => sum + one, 0) / results.length)
          : null;
        return [
          person.id,
          {
            studentName: person.displayName,
            courses: parts,
            average,
            grade: toGrade(grades, average),
          },
        ];
      }),
    );
  }

  private async work(
    tx: TenantTransaction,
    inTerm: (moment: SQL) => SQL,
    studentIds: string[],
    courseId?: string,
  ) {
    await this.papers.settle(tx, inArray(submissions.userId, studentIds));
    const best = tx
      .select({
        assessmentId: submissions.assessmentId,
        userId: submissions.userId,
        points: sql<number | null>`${gradeOf}`.as('best_points'),
      })
      .from(submissions)
      .innerJoin(assessments, eq(assessments.id, submissions.assessmentId))
      .where(inArray(submissions.userId, studentIds))
      .groupBy(submissions.assessmentId, submissions.userId, assessments.gradeFrom)
      .as('best');
    return tx
      .select({
        userId: enrollments.userId,
        courseId: assessments.courseId,
        title: assessments.title,
        // Null in `best` means that it waits for marks. No row means that nothing was handed in.
        points: sql<number>`coalesce(${best.points}, 0)`,
        maxPoints: assessments.maxPoints,
      })
      .from(assessments)
      .innerJoin(
        enrollments,
        and(eq(enrollments.courseId, assessments.courseId), eq(enrollments.status, 'active')),
      )
      .leftJoin(
        best,
        and(eq(best.assessmentId, assessments.id), eq(best.userId, enrollments.userId)),
      )
      .leftJoin(
        assessmentExceptions,
        and(
          eq(assessmentExceptions.assessmentId, assessments.id),
          eq(assessmentExceptions.userId, enrollments.userId),
        ),
      )
      .where(
        and(
          inArray(enrollments.userId, studentIds),
          courseId ? eq(assessments.courseId, courseId) : undefined,
          assessments.published,
          sql`${assessments.maxPoints} > 0`,
          sql`(${assessments.classId} IS NULL OR EXISTS (SELECT 1 FROM ${classStudents}
            WHERE ${classStudents.classId} = ${assessments.classId}
              AND ${classStudents.userId} = ${enrollments.userId}))`,
          inTerm(
            sql`coalesce(${assessments.dueAt}, ${assessments.opensAt}, uuid_extract_timestamp(${assessments.id}))`,
          ),
          sql`(${best.points} IS NOT NULL
            OR (${best.userId} IS NULL
              AND coalesce(${assessmentExceptions.dueAt}, ${assessments.dueAt}) < now()))`,
          // Results that students may not see yet do not show up here either.
          sql`NOT (${assessments.showResults} = 'after_due' AND greatest(${assessments.dueAt},
            (SELECT max(x.due_at) FROM ${assessmentExceptions} x
              WHERE x.assessment_id = ${assessments.id})) > now())`,
        ),
      )
      .orderBy(asc(assessments.dueAt), asc(assessments.id));
  }
}

const round = (value: number) => Math.round(value * 10) / 10;
const toGrade = (grades: GradeStep[], percent: number | null) =>
  percent === null ? null : gradeFor(grades, percent);

function percentOf(items: { points: number; maxPoints: number }[]): number | null {
  const max = items.reduce((sum, item) => sum + item.maxPoints, 0);
  if (max === 0) return null;
  return Math.min(100, round((items.reduce((sum, item) => sum + item.points, 0) / max) * 100));
}

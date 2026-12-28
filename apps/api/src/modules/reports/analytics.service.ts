import { Inject, Injectable } from '@nestjs/common';
import {
  type Analytics,
  type AnalyticsQuery,
  type CoursePlaces,
  LOW_ATTENDANCE,
  LOW_RESULT,
} from '@coderog/contracts';
import { type SQL, sql } from 'drizzle-orm';
import {
  assessments,
  attendanceRecords,
  classes,
  classSessions,
  courses,
  enrollments,
  lessonProgress,
  lessons,
  submissions,
  users,
} from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { reaches } from '../courses/index.js';
import { OrganizationReader } from '../organization/index.js';
import { TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { below, both } from './places.js';

const MAX_COURSES = 100;
const MAX_PEOPLE = 50;
/** One bad day does not make a problem. */
const MIN_LESSONS = 3;
const MIN_RESULTS = 2;

/** How the places of a manager are doing. Totals come from the database, never row by row. */
@Injectable()
export class AnalyticsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
  ) {}

  /** Where I may look, for the choice above the reports. */
  async places(auth: Auth): Promise<CoursePlaces> {
    const units = await this.db.run((tx) => this.organization.units(tx));
    return {
      wholeOrganization: reaches(auth, 'reports.read', null),
      orgUnits: units
        .filter((unit) => reaches(auth, 'reports.read', unit.id))
        .map(({ id, name }) => ({ id, name })),
    };
  }

  async read(auth: Auth, { from, to, orgUnitId }: AnalyticsQuery): Promise<Analytics> {
    return this.db.run(async (tx) => {
      const timeZone = await this.organization.timeZone(tx, orgUnitId ?? null);
      const scope = await this.scope(tx, auth, orgUnitId);
      const local = (moment: SQL | typeof enrollments.enrolledAt) =>
        sql`${moment} AT TIME ZONE ${timeZone}`;
      const within = (moment: SQL) =>
        sql`${moment} >= ${from}::timestamp AT TIME ZONE ${timeZone}
          AND ${moment} < (${to}::date + 1)::timestamp AT TIME ZONE ${timeZone}`;
      const month = (moment: SQL) => sql`to_char(${local(moment)}, 'YYYY-MM')`;
      const inScope = scope
        ? sql`coalesce(${classes.orgUnitId}, ${courses.orgUnitId}) = ANY (${sql.param(scope)}::uuid[])`
        : sql`true`;
      const courseInScope = scope
        ? sql`${courses.orgUnitId} = ANY (${sql.param(scope)}::uuid[])`
        : sql`true`;

      const came = sql`round(100.0 * count(*) FILTER (WHERE ${attendanceRecords.status} IN ('present', 'late'))
        / nullif(count(*) FILTER (WHERE ${attendanceRecords.status} <> 'excused'), 0), 1)::float8`;
      const attended = sql`FROM ${attendanceRecords}
        JOIN ${classSessions} ON ${classSessions.id} = ${attendanceRecords.sessionId}
        JOIN ${classes} ON ${classes.id} = ${classSessions.classId}
        JOIN ${courses} ON ${courses.id} = ${classes.courseId}
        WHERE ${classSessions.status} = 'scheduled' AND ${within(sql`${classSessions.startsAt}`)}
          AND ${inScope}`;
      const average = sql`round(avg(100.0 * ${submissions.points} / ${assessments.maxPoints}), 1)::float8`;
      const marked = sql`FROM ${submissions}
        JOIN ${assessments} ON ${assessments.id} = ${submissions.assessmentId}
        JOIN ${courses} ON ${courses.id} = ${assessments.courseId}
        LEFT JOIN ${classes} ON ${classes.id} = ${assessments.classId}
        WHERE ${submissions.status} = 'marked' AND ${assessments.maxPoints} > 0
          AND ${within(sql`${submissions.markedAt}`)} AND ${inScope}`;

      const attendance = await groups(tx, came, attended, month(sql`${classSessions.startsAt}`));
      const results = await groups(tx, average, marked, month(sql`${submissions.markedAt}`));
      const { rows: joined } = await tx.execute<{ month: string; total: number }>(sql`
        SELECT ${month(sql`${enrollments.enrolledAt}`)} AS month, count(*)::int AS total
        FROM ${enrollments} JOIN ${courses} ON ${courses.id} = ${enrollments.courseId}
        WHERE ${within(sql`${enrollments.enrolledAt}`)} AND ${courseInScope} GROUP BY 1`);
      const { rows: totals } = await tx.execute<{ students: number; lessons: number }>(sql`
        SELECT (SELECT count(DISTINCT ${enrollments.userId})::int FROM ${enrollments}
            JOIN ${courses} ON ${courses.id} = ${enrollments.courseId}
            JOIN ${users} ON ${users.id} = ${enrollments.userId}
            WHERE ${enrollments.status} = 'active' AND ${courses.status} = 'published'
              AND ${users.status} <> 'disabled' AND ${courseInScope}) AS students,
          (SELECT count(*)::int FROM ${classSessions}
            JOIN ${classes} ON ${classes.id} = ${classSessions.classId}
            JOIN ${courses} ON ${courses.id} = ${classes.courseId}
            WHERE ${classSessions.status} = 'scheduled' AND ${classSessions.startsAt} < now()
              AND ${within(sql`${classSessions.startsAt}`)} AND ${inScope}) AS lessons`);
      const { rows: list } = await tx.execute<{
        id: string;
        title: string;
        students: number;
        progress: number | null;
      }>(sql`
        WITH biggest AS (
          SELECT ${courses.id} AS id, ${courses.title} AS title, count(${enrollments.userId})::int AS students
          FROM ${courses} LEFT JOIN ${enrollments} ON ${enrollments.courseId} = ${courses.id}
            AND ${enrollments.status} = 'active'
          WHERE ${courses.status} = 'published' AND ${courseInScope}
          GROUP BY 1, 2 ORDER BY 3 DESC, 1 LIMIT ${MAX_COURSES}
        )
        SELECT b.*, (SELECT round(100.0 * count(${lessonProgress.lessonId})
              / nullif(b.students * count(DISTINCT ${lessons.id}), 0), 1)::float8
            FROM ${lessons} LEFT JOIN (${lessonProgress} JOIN ${enrollments}
                ON ${enrollments.userId} = ${lessonProgress.userId} AND ${enrollments.courseId} = b.id
                  AND ${enrollments.status} = 'active')
              ON ${lessonProgress.lessonId} = ${lessons.id}
            WHERE ${lessons.courseId} = b.id AND ${lessons.published}) AS progress
        FROM biggest b ORDER BY b.students DESC, b.title`);
      const { rows: needHelp } = await tx.execute<Analytics['needHelp'][number]>(sql`
        WITH a AS (
          SELECT ${attendanceRecords.userId} AS id, ${came} AS value ${attended}
          GROUP BY 1 HAVING count(*) FILTER (WHERE ${attendanceRecords.status} <> 'excused') >= ${MIN_LESSONS}
        ), r AS (
          SELECT ${submissions.userId} AS id, ${average} AS value ${marked}
          GROUP BY 1 HAVING count(*) >= ${MIN_RESULTS}
        )
        SELECT u.id, u.display_name AS "displayName", a.value AS attendance, r.value AS result
        FROM a FULL JOIN r ON r.id = a.id JOIN ${users} u ON u.id = coalesce(a.id, r.id)
        WHERE u.status <> 'disabled' AND (a.value < ${LOW_ATTENDANCE} OR r.value < ${LOW_RESULT})
        ORDER BY least(a.value, r.value), u.id LIMIT ${MAX_PEOPLE}`);

      const newEnrollments = new Map(joined.map((row) => [row.month, row.total]));
      return {
        totals: {
          students: totals[0]!.students,
          newEnrollments: joined.reduce((sum, row) => sum + row.total, 0),
          lessonsHeld: totals[0]!.lessons,
          attendance: attendance.total,
          result: results.total,
        },
        months: monthsBetween(from, to).map((name) => ({
          month: name,
          newEnrollments: newEnrollments.get(name) ?? 0,
          attendance: attendance.months.get(name) ?? null,
          result: results.months.get(name) ?? null,
        })),
        courses: list.map((course) => ({
          ...course,
          attendance: attendance.courses.get(course.id) ?? null,
          result: results.courses.get(course.id) ?? null,
        })),
        needHelp,
      };
    });
  }

  /** Null: everything. */
  private async scope(
    tx: TenantTransaction,
    auth: Auth,
    orgUnitId: string | undefined,
  ): Promise<string[] | null> {
    const reach = auth.access.where('reports.read');
    if (!orgUnitId) return reach === 'all' ? null : [...reach];
    const units = await this.organization.units(tx);
    const places = units.some(({ id }) => id === orgUnitId)
      ? both(reach, below(units, orgUnitId))
      : new Set<string>();
    if (places.size === 0) {
      throw new ProblemException(422, 'org_unit_not_found', 'This branch does not exist');
    }
    return [...places];
  }
}

/** One value for each month, for each course, and for everything, with one pass over the rows. */
async function groups(tx: TenantTransaction, value: SQL, rowsOf: SQL, month: SQL) {
  const { rows } = await tx.execute<{
    month: string | null;
    course: string | null;
    value: number | null;
  }>(sql`SELECT m AS month, c AS course, v AS value FROM (
      SELECT ${month} AS m, ${courses.id} AS c, ${value} AS v ${rowsOf}
      GROUP BY GROUPING SETS ((1), (2), ())) x`);
  const months = new Map<string, number | null>();
  const byCourse = new Map<string, number | null>();
  let total: number | null = null;
  for (const row of rows) {
    if (row.month !== null) months.set(row.month, row.value);
    else if (row.course !== null) byCourse.set(row.course, row.value);
    else total = row.value;
  }
  return { months, courses: byCourse, total };
}

function monthsBetween(from: string, to: string): string[] {
  const names: string[] = [];
  const day = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  while (day.toISOString().slice(0, 7) <= to.slice(0, 7)) {
    names.push(day.toISOString().slice(0, 7));
    day.setUTCMonth(day.getUTCMonth() + 1);
  }
  return names;
}

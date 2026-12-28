import type { SessionTime, WeeklySlot } from '@coderog/contracts';
import { and, asc, eq, gt, inArray, isNull, notExists, or, type SQL, sql } from 'drizzle-orm';
import {
  attendanceRecords,
  classes,
  classSchedules,
  classSessions,
  courses,
} from '../../database/schema.js';
import { currentTenant, type TenantTransaction } from '../tenancy/index.js';

/** Lessons are made this much further ahead than anyone looks, so most readers find them ready. */
const EXTRA_DAYS = 30;
/** Nobody can make the database fill up by asking for the year 9000. */
const MAX_DAYS_AHEAD = 400;

const upcoming = (classId: string) =>
  and(
    eq(classSessions.classId, classId),
    eq(classSessions.extra, false),
    gt(classSessions.startsAt, sql`now()`),
  );
const withoutAttendance = (tx: TenantTransaction) =>
  notExists(
    tx
      .select({ one: sql`1` })
      .from(attendanceRecords)
      .where(eq(attendanceRecords.sessionId, classSessions.id)),
  );

/**
 * Turns weekly timetables into dated lessons, up to `until`. PostgreSQL works out each moment from
 * the class's own clock, so lessons keep their local time when the clocks change. Doing this twice
 * changes nothing. `which` is a condition on classes and courses.
 */
export async function addSessions(
  tx: TenantTransaction,
  which: SQL | undefined,
  until: Date,
): Promise<void> {
  // The last day anywhere on Earth. A class that ends earlier stops there.
  const wanted = sql`least((${until.toISOString()}::timestamptz AT TIME ZONE 'UTC')::date + 1,
    current_date + ${MAX_DAYS_AHEAD}::int)`;
  const due = await tx
    .select({ id: classes.id })
    .from(classes)
    .where(
      and(
        which &&
          inArray(
            classes.id,
            tx
              .select({ id: classes.id })
              .from(classes)
              .innerJoin(courses, eq(courses.id, classes.courseId))
              .where(which),
          ),
        eq(classes.status, 'active'),
        or(
          isNull(classes.sessionsUntil),
          sql`${classes.sessionsUntil} < least(${wanted}, ${classes.endsOn})`,
        ),
      ),
    )
    .orderBy(asc(classes.id))
    .for('update');
  if (due.length === 0) return;
  const ids = sql`(${sql.join(
    due.map(({ id }) => sql`${id}::uuid`),
    sql`, `,
  )})`;
  const last = sql`least(${wanted} + ${EXTRA_DAYS}::int, c.ends_on)`;
  await tx.execute(sql`
    INSERT INTO class_sessions (tenant_id, class_id, schedule_id, occurrence_date, starts_at, ends_at)
    SELECT c.tenant_id, c.id, s.id, day::date, moment.at,
      moment.at + s.duration_minutes * interval '1 minute'
    FROM classes c
    JOIN class_schedules s ON s.class_id = c.id
    CROSS JOIN LATERAL generate_series(
      greatest(c.starts_on, c.sessions_until + 1, c.scheduled_since::date - 1)::timestamp,
      ${last}::timestamp, interval '1 day') AS day
    CROSS JOIN LATERAL (SELECT (day::date + s.start_time) AT TIME ZONE c.time_zone AS at) AS moment
    WHERE c.id IN ${ids} AND extract(isodow FROM day) = s.weekday
      AND moment.at > c.scheduled_since
    ON CONFLICT (tenant_id, schedule_id, occurrence_date) DO NOTHING`);
  await tx.execute(sql`UPDATE classes c SET sessions_until = ${last} WHERE c.id IN ${ids}`);
}

/**
 * Applies a changed timetable to the future. Lessons in the past, extra lessons and lessons with
 * attendance stay. Cancelled and moved lessons stay too, as long as their line of the timetable does.
 */
export async function reschedule(
  tx: TenantTransaction,
  classId: string,
  slots?: WeeklySlot[],
): Promise<void> {
  if (slots) await replaceSlots(tx, classId, slots);
  await tx.delete(classSessions).where(
    and(
      upcoming(classId),
      withoutAttendance(tx),
      or(
        and(eq(classSessions.status, 'scheduled'), eq(classSessions.moved, false)),
        // Outside the days on which the class now runs.
        sql`EXISTS (SELECT 1 FROM ${classes} WHERE ${classes.id} = ${classSessions.classId}
              AND (${classSessions.occurrenceDate} < ${classes.startsOn}
                OR ${classSessions.occurrenceDate} > ${classes.endsOn}
                OR ${classes.status} = 'ended'))`,
      ),
    ),
  );
  // What is left at its usual time is cancelled. It follows the clock of the class too, so that it
  // comes back at the right moment if it is held after all.
  await tx.execute(sql`
    UPDATE class_sessions l
    SET starts_at = (l.occurrence_date + s.start_time) AT TIME ZONE c.time_zone,
      ends_at = (l.occurrence_date + s.start_time) AT TIME ZONE c.time_zone
        + s.duration_minutes * interval '1 minute'
    FROM classes c, class_schedules s
    WHERE c.id = ${classId} AND l.class_id = c.id AND s.id = l.schedule_id
      AND l.starts_at > now() AND l.status = 'cancelled' AND NOT l.moved`);
  await tx
    .update(classes)
    .set({ sessionsUntil: null, scheduledSince: sql`now()` })
    .where(eq(classes.id, classId));
  await addSessions(tx, eq(classes.id, classId), new Date());
}

const keyOf = (slot: WeeklySlot) =>
  `${slot.weekday} ${slot.startTime.slice(0, 5)} ${slot.durationMinutes}`;

async function replaceSlots(
  tx: TenantTransaction,
  classId: string,
  slots: WeeklySlot[],
): Promise<void> {
  const before = await tx.select().from(classSchedules).where(eq(classSchedules.classId, classId));
  const wanted = new Set(slots.map(keyOf));
  const gone = before.filter((slot) => !wanted.has(keyOf(slot))).map(({ id }) => id);
  if (gone.length > 0) {
    await tx
      .delete(classSessions)
      .where(
        and(upcoming(classId), withoutAttendance(tx), inArray(classSessions.scheduleId, gone)),
      );
    await tx.delete(classSchedules).where(inArray(classSchedules.id, gone));
  }
  const had = new Set(before.map(keyOf));
  const added = slots.filter((slot) => !had.has(keyOf(slot)));
  if (added.length > 0) {
    await tx
      .insert(classSchedules)
      .values(added.map((slot) => ({ ...slot, tenantId: currentTenant().id, classId })));
  }
}

/** The start and end of a lesson, from a date and time on the wall clock of a class. */
export const moments = ({ date, startTime, durationMinutes }: SessionTime, timeZone: string) => {
  const start = sql`((${date}::date + ${startTime}::time) AT TIME ZONE ${timeZone}::text)`;
  return {
    startsAt: sql<Date>`${start}`,
    endsAt: sql<Date>`${start} + ${durationMinutes}::int * interval '1 minute'`,
  };
};

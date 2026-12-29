import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  ClassDetail,
  ClassList,
  ClassListQuery,
  ClassSummary,
  ClassUpdate,
  Meeting,
  NewClass,
} from '@coderog/contracts';
import { and, asc, desc, eq, ilike, lt, or, sql } from 'drizzle-orm';
import {
  assessments,
  attendanceRecords,
  classes,
  classSchedules,
  classSessions,
  classStudents,
  classTeachers,
  courses,
  enrollments,
  orgUnits,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { CourseAccess, forbidden, reaches } from '../courses/index.js';
import { PluginRegistry } from '../integrations/index.js';
import { OrganizationReader } from '../organization/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { ClassAccess, type ClassRights, type ClassRow } from './class-access.js';
import { MeetingRooms } from './meeting-rooms.service.js';
import { reschedule } from './timetable.js';

const studentCount = sql<number>`(SELECT count(*)::int FROM ${classStudents} JOIN ${enrollments}
  ON ${enrollments.courseId} = ${classStudents.courseId}
    AND ${enrollments.userId} = ${classStudents.userId}
  WHERE ${classStudents.classId} = ${classes}.id AND ${enrollments.status} = 'active')`;

/** Classes and their weekly timetables. */
@Injectable()
export class ClassesService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(ClassAccess) private readonly access: ClassAccess,
    @Inject(CourseAccess) private readonly courseAccess: CourseAccess,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(MeetingRooms) private readonly rooms: MeetingRooms,
    @Inject(PluginRegistry) private readonly plugins: PluginRegistry,
  ) {}

  async list(auth: Auth, { courseId, search, cursor, limit }: ClassListQuery): Promise<ClassList> {
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await this.db.run((tx) =>
      this.summaries(tx)
        .where(
          and(
            this.access.visible(auth),
            courseId ? eq(classes.courseId, courseId) : undefined,
            search ? or(ilike(classes.name, pattern), ilike(courses.title, pattern)) : undefined,
            cursor ? lt(classes.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(classes.id))
        .limit(limit + 1),
    );
    const items = rows.slice(0, limit).map(toSummary);
    return { items, nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
  }

  get(auth: Auth, id: string): Promise<ClassDetail> {
    return this.db.run(async (tx) => {
      const { can } = await this.access.forStaff(tx, auth, id);
      return this.read(tx, id, can);
    });
  }

  async create(auth: Auth, input: NewClass, client: ClientInfo): Promise<ClassDetail> {
    const { slots, meeting, timeZone, ...fields } = input;
    const created = await this.db.run(async (tx) => {
      const { course, can } = await this.courseAccess.forStaff(tx, auth, input.courseId);
      const manages = reaches(auth, 'courses.manage', input.orgUnitId);
      if (!can.edit && !manages) throw forbidden();
      if (course.status === 'archived') {
        throw new ProblemException(409, 'course_archived', 'This course is archived');
      }
      await this.plans.requireActive(tx);
      await this.checkPlace(tx, course.orgUnitId, input.orgUnitId);
      const tenantId = currentTenant().id;
      const [row] = await tx
        .insert(classes)
        .values({
          ...fields,
          ...(await this.meetingColumns(tx, meeting)),
          tenantId,
          timeZone: timeZone ?? (await this.organization.timeZone(tx, input.orgUnitId)),
        })
        .returning();
      // A teacher who opens a class holds its lessons.
      if (!manages) {
        await tx.insert(classTeachers).values({ tenantId, classId: row!.id, userId: auth.userId });
      }
      await reschedule(tx, row!.id, slots);
      await this.record(tx, auth, client, 'class.created', row!);
      return this.read(tx, row!.id, (await this.access.forStaff(tx, auth, row!.id)).can);
    });
    return this.withMeeting(auth, created);
  }

  async update(
    auth: Auth,
    id: string,
    { slots, meeting, ...fields }: ClassUpdate,
    client: ClientInfo,
  ): Promise<ClassDetail> {
    const updated = await this.db.run(async (tx) => {
      const { row, can } = await this.access.forStaff(tx, auth, id, 'edit', true);
      const next = { ...row, ...fields };
      if (next.endsOn && next.endsOn < next.startsOn) {
        throw new ProblemException(422, 'dates_out_of_order', 'The last day is before the first');
      }
      const changed = (['name', 'status', 'timeZone', 'startsOn', 'endsOn'] as const).filter(
        (key) => fields[key] !== undefined && fields[key] !== row[key],
      );
      const place = meeting ? await this.meetingColumns(tx, meeting, row) : {};
      if ('meetingData' in place) await this.rooms.leave(tx, row);
      await tx
        .update(classes)
        .set({
          ...fields,
          ...place,
          updatedAt: new Date(),
        })
        .where(eq(classes.id, id));
      if (slots || changed.some((key) => key !== 'name')) await reschedule(tx, id, slots);
      await this.record(tx, auth, client, 'class.updated', row, {
        fields: [...changed, ...(slots ? ['slots'] : []), ...(meeting ? ['meeting'] : [])],
      });
      return this.read(tx, id, can);
    });
    return this.withMeeting(auth, updated);
  }

  /** Tries again after the service had a problem. */
  async makeMeeting(auth: Auth, id: string): Promise<ClassDetail> {
    const { can } = await this.get(auth, id);
    if (!can.run && !can.edit) throw forbidden();
    await this.rooms.make(id);
    return this.get(auth, id);
  }

  /**
   * Lets the service make the meeting, after the class is saved. A problem there does not undo the
   * class: it is shown, and joining tries again.
   */
  private async withMeeting(auth: Auth, group: ClassDetail): Promise<ClassDetail> {
    if (!group.meetingState || group.meetingState.ready) return group;
    await this.rooms.make(group.id).catch(() => undefined);
    return this.get(auth, group.id);
  }

  /** A room keeps its name, so a link that someone already opened goes on working. */
  private async meetingColumns(tx: TenantTransaction, meeting: Meeting, before?: ClassRow) {
    const room = before?.meetingRoom ?? null;
    return {
      meetingKind: meeting.kind,
      meetingUrl: meeting.kind === 'link' ? meeting.url : null,
      // Nobody can guess it. Letters and digits only, because Jitsi changes other characters.
      meetingRoom: meeting.kind === 'jitsi' ? (room ?? randomBytes(16).toString('hex')) : room,
      ...(meeting.kind === 'provider'
        ? await this.rooms.columns(tx, meeting, before)
        : { meetingProvider: null, meetingHost: null, meetingData: null, meetingError: '' }),
    };
  }

  /** Only a class without attendance or assessments. Others are ended, which keeps the records. */
  async delete(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const { row } = await this.access.forStaff(tx, auth, id, 'edit', true);
      const [record] = await tx
        .select({ id: attendanceRecords.sessionId })
        .from(attendanceRecords)
        .innerJoin(classSessions, eq(classSessions.id, attendanceRecords.sessionId))
        .where(eq(classSessions.classId, id))
        .limit(1);
      const [task] = await tx
        .select({ id: assessments.id })
        .from(assessments)
        .where(eq(assessments.classId, id))
        .limit(1);
      if (record || task) {
        throw new ProblemException(409, 'class_in_use', 'It has records. End it instead');
      }
      await tx.delete(classes).where(eq(classes.id, id));
      await this.rooms.leave(tx, row);
      await this.record(tx, auth, client, 'class.deleted', row);
    });
  }

  private summaries(tx: TenantTransaction) {
    return tx
      .select({
        row: classes,
        courseTitle: courses.title,
        orgUnitName: orgUnits.name,
        studentCount,
      })
      .from(classes)
      .innerJoin(courses, eq(courses.id, classes.courseId))
      .leftJoin(orgUnits, eq(orgUnits.id, classes.orgUnitId));
  }

  private async read(tx: TenantTransaction, id: string, can: ClassRights): Promise<ClassDetail> {
    const [found] = await this.summaries(tx).where(eq(classes.id, id));
    const slots = await tx
      .select({
        weekday: classSchedules.weekday,
        startTime: classSchedules.startTime,
        durationMinutes: classSchedules.durationMinutes,
      })
      .from(classSchedules)
      .where(eq(classSchedules.classId, id))
      .orderBy(asc(classSchedules.weekday), asc(classSchedules.startTime));
    const teachers = await tx
      .select({ id: users.id, displayName: users.displayName })
      .from(classTeachers)
      .innerJoin(users, eq(users.id, classTeachers.userId))
      .where(eq(classTeachers.classId, id))
      .orderBy(asc(users.displayName), asc(users.id));
    const { row } = found!;
    return {
      ...toSummary(found!),
      startsOn: row.startsOn,
      endsOn: row.endsOn,
      slots: slots.map((slot) => ({ ...slot, startTime: slot.startTime.slice(0, 5) })),
      // The office adds students, but has no reason to join.
      meeting: toMeeting(row, can.run),
      meetingState:
        row.meetingKind === 'provider'
          ? {
              name: this.plugins.get(row.meetingProvider!)?.name ?? row.meetingProvider!,
              ready: row.meetingData !== null,
              error: row.meetingError,
            }
          : null,
      teachers,
      can,
    };
  }

  /** A class is where its course is, or below that. */
  private async checkPlace(
    tx: TenantTransaction,
    courseUnitId: string | null,
    orgUnitId: string | null,
  ): Promise<void> {
    const units = await this.organization.units(tx);
    if (orgUnitId !== null && !units.some(({ id }) => id === orgUnitId)) {
      throw new ProblemException(422, 'org_unit_not_found', 'This branch does not exist');
    }
    if (courseUnitId === null) return;
    let place = orgUnitId;
    while (place && place !== courseUnitId) {
      place = units.find(({ id }) => id === place)?.parentId ?? null;
    }
    if (place !== courseUnitId) {
      throw new ProblemException(422, 'class_wrong_place', 'The course belongs to another branch');
    }
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action: 'class.created' | 'class.updated' | 'class.deleted',
    row: ClassRow,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id: row.id, name: row.name },
      details,
    });
  }
}

function toMeeting(row: ClassRow, showLink: boolean): Meeting {
  switch (row.meetingKind) {
    case 'link':
      return { kind: 'link', url: showLink ? row.meetingUrl! : '' };
    case 'provider':
      return { kind: 'provider', provider: row.meetingProvider!, host: row.meetingHost };
    default:
      return { kind: row.meetingKind };
  }
}

const toSummary = ({
  row,
  ...extra
}: {
  row: ClassRow;
  courseTitle: string;
  orgUnitName: string | null;
  studentCount: number;
}): ClassSummary => ({
  id: row.id,
  name: row.name,
  courseId: row.courseId,
  status: row.status,
  orgUnitId: row.orgUnitId,
  timeZone: row.timeZone,
  ...extra,
});

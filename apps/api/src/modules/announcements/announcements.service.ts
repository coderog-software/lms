import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type {
  Announcement,
  AnnouncementList,
  AnnouncementListQuery,
  CoursePlaces,
  NewAnnouncement,
} from '@coderog/contracts';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import {
  announcements,
  classes,
  classStudents,
  classTeachers,
  courses,
  enrollments,
  guardianships,
  orgUnits,
  roleAssignments,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { ClassAccess } from '../classes/index.js';
import { forbidden, reaches } from '../courses/index.js';
import { Events } from '../events/index.js';
import { type Composer, Messages } from '../messages/index.js';
import { OrganizationReader } from '../organization/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';

const PEOPLE_AT_ONCE = 500;

/** News for a class, a branch or everyone. */
@Injectable()
export class AnnouncementsService implements OnModuleInit {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(ClassAccess) private readonly classAccess: ClassAccess,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(Events) private readonly events: Events,
  ) {}

  onModuleInit(): void {
    this.messages.register('announcement', this.compose);
  }

  /** Tells the people that an announcement is for, except its author. */
  private readonly compose: Composer = async (tx, [id], after) => {
    const [row] = await tx.select().from(announcements).where(eq(announcements.id, id!));
    // Taken back in the meantime.
    if (!row) return { notes: [] };
    const people = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.status, 'active'),
          row.authorId ? ne(users.id, row.authorId) : undefined,
          await this.audience(tx, row),
          after ? gt(users.id, after) : undefined,
        ),
      )
      .orderBy(asc(users.id))
      .limit(PEOPLE_AT_ONCE);
    return {
      notes: people.map((person) => ({
        about: row.id,
        userId: person.id,
        path: '/announcements',
        values: () => ({ title: row.title, text: row.body }),
      })),
      next: people.length === PEOPLE_AT_ONCE ? people.at(-1)!.id : undefined,
    };
  };

  private async audience(
    tx: TenantTransaction,
    { classId, orgUnitId }: typeof announcements.$inferSelect,
  ): Promise<SQL | undefined> {
    if (classId) {
      const students = sql`SELECT ${classStudents.userId} FROM ${classStudents}
        JOIN ${enrollments} ON ${enrollments.courseId} = ${classStudents.courseId}
          AND ${enrollments.userId} = ${classStudents.userId}
        WHERE ${classStudents.classId} = ${classId} AND ${enrollments.status} = 'active'`;
      return sql`(${users.id} IN (${students})
        OR ${users.id} IN (SELECT ${guardianships.guardianId} FROM ${guardianships}
          WHERE ${guardianships.studentId} IN (${students}))
        OR ${users.id} IN (SELECT ${classTeachers.userId} FROM ${classTeachers}
          WHERE ${classTeachers.classId} = ${classId}))`;
    }
    if (!orgUnitId) return undefined;
    const units = await this.organization.units(tx);
    const places = new Set([orgUnitId]);
    // Everything below it. A set that grows while it is read is read to its new end.
    for (const place of places) {
      for (const unit of units) if (unit.parentId === place) places.add(unit.id);
    }
    return sql`EXISTS (SELECT 1 FROM ${roleAssignments}
      WHERE ${roleAssignments.userId} = ${users}.id
        AND ${inArray(roleAssignments.orgUnitId, [...places])})`;
  }

  async list(
    auth: Auth,
    { classId, cursor, limit }: AnnouncementListQuery,
  ): Promise<AnnouncementList> {
    return this.db.run(async (tx) => {
      const rows = await this.select(tx)
        .where(
          and(
            await this.forMe(tx, auth),
            classId ? eq(announcements.classId, classId) : undefined,
            cursor ? lt(announcements.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(announcements.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        items: page.map((row) => toAnnouncement(auth, row)),
        nextCursor: rows.length > limit ? (page.at(-1)?.row.id ?? null) : null,
      };
    });
  }

  async places(auth: Auth): Promise<CoursePlaces> {
    const units = await this.db.run((tx) => this.organization.units(tx));
    return {
      wholeOrganization: reaches(auth, 'announcements.publish', null),
      orgUnits: units
        .filter((unit) => reaches(auth, 'announcements.publish', unit.id))
        .map(({ id, name }) => ({ id, name })),
    };
  }

  async publish(
    auth: Auth,
    { title, body, audience }: NewAnnouncement,
    client: ClientInfo,
  ): Promise<Announcement> {
    return this.db.run(async (tx) => {
      if ('classId' in audience) {
        await this.classAccess.forStaff(tx, auth, audience.classId, 'run');
      } else {
        if (!reaches(auth, 'announcements.publish', audience.orgUnitId)) throw forbidden();
        if (audience.orgUnitId) {
          const units = await this.organization.units(tx);
          if (!units.some(({ id }) => id === audience.orgUnitId)) {
            throw new ProblemException(422, 'org_unit_not_found', 'This branch does not exist');
          }
        }
      }
      const [created] = await tx
        .insert(announcements)
        .values({ tenantId: currentTenant().id, authorId: auth.userId, title, body, ...audience })
        .returning({ id: announcements.id });
      await this.record(tx, auth, client, 'announcement.published', { id: created!.id, title });
      // A minute to take it back.
      await this.messages.notify(tx, 'announcement', [created!.id], 60);
      await this.events.emit(tx, 'announcement.published', [{ announcementId: created!.id }]);
      const [row] = await this.select(tx).where(eq(announcements.id, created!.id));
      return toAnnouncement(auth, row!);
    });
  }

  /** Whoever wrote it can take it back, and so can those who may write in its place. */
  async delete(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const [found] = await this.select(tx).where(
        and(eq(announcements.id, id), await this.forMe(tx, auth)),
      );
      if (!found) {
        throw new ProblemException(404, 'announcement_not_found', 'This does not exist');
      }
      if (!mayDelete(auth, found)) throw forbidden();
      await tx.delete(announcements).where(eq(announcements.id, id));
      await this.record(tx, auth, client, 'announcement.deleted', found.row);
    });
  }

  private select(tx: TenantTransaction) {
    return tx
      .select({
        row: announcements,
        authorName: users.displayName,
        className: classes.name,
        orgUnitName: orgUnits.name,
        classUnitId: classes.orgUnitId,
      })
      .from(announcements)
      .leftJoin(users, eq(users.id, announcements.authorId))
      .leftJoin(classes, eq(classes.id, announcements.classId))
      .leftJoin(orgUnits, eq(orgUnits.id, announcements.orgUnitId));
  }

  /** Everything that concerns me: my classes, those of my children, and my places. */
  private async forMe(tx: TenantTransaction, auth: Auth): Promise<SQL> {
    const { presence } = auth.access;
    const units = await this.organization.units(tx);
    const places = new Set(presence === 'all' ? units.map(({ id }) => id) : presence);
    // News for a country also reaches the branches in it.
    for (const start of [...places]) {
      let above = units.find(({ id }) => id === start)?.parentId;
      while (above) {
        places.add(above);
        above = units.find(({ id }) => id === above)?.parentId;
      }
    }
    const children = await tx
      .select({ id: guardianships.studentId })
      .from(guardianships)
      .where(eq(guardianships.guardianId, auth.userId));
    const mine = [auth.userId, ...children.map(({ id }) => id)];
    const myClass = or(
      this.classAccess.visible(auth) ?? sql`true`,
      ...mine.map((id) => this.classAccess.attends(id)),
    );
    return or(
      and(isNull(announcements.classId), isNull(announcements.orgUnitId)),
      places.size > 0 ? inArray(announcements.orgUnitId, [...places]) : undefined,
      and(
        isNotNull(announcements.classId),
        inArray(
          announcements.classId,
          tx
            .select({ id: classes.id })
            .from(classes)
            .innerJoin(courses, eq(courses.id, classes.courseId))
            .where(myClass),
        ),
      ),
    )!;
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action: 'announcement.published' | 'announcement.deleted',
    { id, title }: { id: string; title: string },
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id, name: title },
    });
  }
}

interface Found {
  row: typeof announcements.$inferSelect;
  authorName: string | null;
  className: string | null;
  orgUnitName: string | null;
  classUnitId: string | null;
}

function mayDelete(auth: Auth, { row, classUnitId }: Found): boolean {
  if (row.authorId === auth.userId) return true;
  return row.classId
    ? reaches(auth, 'courses.manage', classUnitId)
    : reaches(auth, 'announcements.publish', row.orgUnitId);
}

const toAnnouncement = (auth: Auth, found: Found): Announcement => ({
  id: found.row.id,
  title: found.row.title,
  body: found.row.body,
  authorName: found.authorName,
  audienceName: found.className ?? found.orgUnitName,
  createdAt: found.row.createdAt.toISOString(),
  canDelete: mayDelete(auth, found),
});

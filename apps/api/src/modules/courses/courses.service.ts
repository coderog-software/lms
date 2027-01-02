import { Inject, Injectable } from '@nestjs/common';
import type {
  Course,
  CourseDetail,
  CourseList,
  CourseListQuery,
  CourseModule,
  CoursePlaces,
  CourseUpdate,
  ModuleInput,
  NewCourse,
  Outline,
  PublicCourseList,
} from '@coderog/contracts';
import { and, asc, desc, eq, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import {
  assessments,
  courseModules,
  courses,
  courseTeachers,
  enrollments,
  lessons,
  questions,
  orgUnits,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { OrganizationReader } from '../organization/index.js';
import { FileService } from '../files/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import {
  CourseAccess,
  courseNotFound,
  type CourseRights,
  type CourseRow,
  forbidden,
  reaches,
} from './course-access.js';

const studentCount = sql<number>`(SELECT count(*)::int FROM ${enrollments}
  WHERE ${enrollments.courseId} = ${courses}.id AND ${enrollments.status} = 'active')`;

/** Running courses: their details, sections and order. */
@Injectable()
export class CoursesService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(CourseAccess) private readonly access: CourseAccess,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(FileService) private readonly files: FileService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PlanReader) private readonly plans: PlanReader,
  ) {}

  /** For visitors. */
  async listPublic(): Promise<PublicCourseList> {
    const items = await this.db.run((tx) =>
      tx
        .select({
          id: courses.id,
          title: courses.title,
          subject: courses.subject,
          summary: courses.summary,
          selfEnroll: courses.selfEnroll,
          lessons: sql<number>`count(${lessons.id})::int`,
        })
        .from(courses)
        .leftJoin(lessons, and(eq(lessons.courseId, courses.id), lessons.published))
        .where(and(courses.listed, eq(courses.status, 'published')))
        .groupBy(courses.id)
        .orderBy(asc(courses.title), asc(courses.id))
        .limit(100),
    );
    return { items };
  }

  async list(auth: Auth, { search, cursor, limit }: CourseListQuery): Promise<CourseList> {
    const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await this.db.run((tx) =>
      tx
        .select({ course: courses, orgUnitName: orgUnits.name, studentCount })
        .from(courses)
        .leftJoin(orgUnits, eq(orgUnits.id, courses.orgUnitId))
        .where(
          and(
            this.access.visible(auth),
            search ? or(ilike(courses.title, pattern), ilike(courses.subject, pattern)) : undefined,
            cursor ? lt(courses.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(courses.id))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit);
    return {
      items: page.map(({ course, ...rest }) => toCourse(course, rest)),
      nextCursor: rows.length > limit ? (page.at(-1)?.course.id ?? null) : null,
    };
  }

  /** Where this person may open a course. */
  async places(auth: Auth): Promise<CoursePlaces> {
    const units = await this.db.run((tx) => this.organization.units(tx));
    return {
      wholeOrganization: reaches(auth, 'courses.create', null),
      orgUnits: units
        .filter((unit) => reaches(auth, 'courses.create', unit.id))
        .map(({ id, name }) => ({ id, name })),
    };
  }

  get(auth: Auth, id: string): Promise<CourseDetail> {
    return this.db.run(async (tx) => {
      const { course, can } = await this.access.forStaff(tx, auth, id);
      return this.read(tx, course, can);
    });
  }

  /** Whoever cannot manage every course there becomes the teacher of the new one. */
  async create(auth: Auth, input: NewCourse, client: ClientInfo): Promise<CourseDetail> {
    if (!reaches(auth, 'courses.create', input.orgUnitId)) throw forbidden();
    return this.db.run(async (tx) => {
      await this.plans.requireActive(tx);
      const tenantId = currentTenant().id;
      await this.checkUnit(tx, input.orgUnitId);
      const [course] = await tx
        .insert(courses)
        .values({ ...input, tenantId })
        .returning();
      if (!reaches(auth, 'courses.manage', input.orgUnitId)) {
        await tx
          .insert(courseTeachers)
          .values({ tenantId, courseId: course!.id, userId: auth.userId });
      }
      await this.record(tx, auth, client, 'course.created', course!);
      const { can } = await this.access.forStaff(tx, auth, course!.id);
      return this.read(tx, course!, can);
    });
  }

  async update(
    auth: Auth,
    id: string,
    input: CourseUpdate,
    client: ClientInfo,
  ): Promise<CourseDetail> {
    return this.db.run(async (tx) => {
      const { course, can } = await this.access.forStaff(tx, auth, id, 'edit', true);
      if (input.orgUnitId !== undefined && input.orgUnitId !== course.orgUnitId) {
        // Moving a course hands it to other people, so both places must be within reach.
        if (!can.manage || !reaches(auth, 'courses.manage', input.orgUnitId)) throw forbidden();
        await this.checkUnit(tx, input.orgUnitId);
      }
      const fields = (Object.keys(input) as (keyof CourseUpdate)[]).filter(
        (key) => input[key] !== undefined && input[key] !== course[key],
      );
      if (fields.length > 0) {
        await tx
          .update(courses)
          .set({ ...input, updatedAt: new Date() })
          .where(eq(courses.id, id));
        await this.record(tx, auth, client, 'course.updated', course, {
          fields,
          ...(input.status ? { status: input.status } : {}),
        });
      }
      const changed = await this.access.forStaff(tx, auth, id);
      return this.read(tx, changed.course, changed.can);
    });
  }

  /** Only a course that nobody ever joined. Others are archived, which keeps student records. */
  async delete(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const { course } = await this.access.forStaff(tx, auth, id, 'edit', true);
      const [student] = await tx
        .select({ id: enrollments.userId })
        .from(enrollments)
        .where(eq(enrollments.courseId, id))
        .limit(1);
      if (student) {
        throw new ProblemException(
          409,
          'course_in_use',
          'Students have joined. Archive it instead',
        );
      }
      const inside = await tx
        .select({ id: lessons.id })
        .from(lessons)
        .where(eq(lessons.courseId, id));
      await this.files.deleteOf(
        tx,
        'lesson',
        inside.map((lesson) => lesson.id),
      );
      const tasks = await tx
        .select({ id: assessments.id })
        .from(assessments)
        .where(eq(assessments.courseId, id));
      await this.files.deleteOf(
        tx,
        'assessment',
        tasks.map((task) => task.id),
      );
      await tx.delete(questions).where(eq(questions.courseId, id));
      await this.files.deleteOf(tx, 'course', [id]);
      await tx.delete(courses).where(eq(courses.id, id));
      await this.record(tx, auth, client, 'course.deleted', course);
    });
  }

  // --- Sections and order ---------------------------------------------------------

  async createModule(auth: Auth, courseId: string, { title }: ModuleInput): Promise<CourseDetail> {
    return this.edit(auth, courseId, async (tx) => {
      const [last] = await tx
        .select({
          total: sql<number>`count(*)::int`,
          position: sql<number>`coalesce(max(${courseModules.position}), -1)`,
        })
        .from(courseModules)
        .where(eq(courseModules.courseId, courseId));
      if (last!.total >= 200) {
        throw new ProblemException(409, 'course_too_large', 'This course has too many sections');
      }
      await tx.insert(courseModules).values({
        tenantId: currentTenant().id,
        courseId,
        title,
        position: last!.position + 1,
      });
    });
  }

  async updateModule(
    auth: Auth,
    courseId: string,
    moduleId: string,
    { title }: ModuleInput,
  ): Promise<CourseDetail> {
    return this.edit(auth, courseId, async (tx) => {
      const changed = await tx
        .update(courseModules)
        .set({ title })
        .where(and(eq(courseModules.id, moduleId), eq(courseModules.courseId, courseId)))
        .returning({ id: courseModules.id });
      if (changed.length === 0) throw moduleNotFound();
    });
  }

  async deleteModule(auth: Auth, courseId: string, moduleId: string): Promise<CourseDetail> {
    return this.edit(auth, courseId, async (tx) => {
      const [lesson] = await tx
        .select({ id: lessons.id })
        .from(lessons)
        .where(and(eq(lessons.moduleId, moduleId), eq(lessons.courseId, courseId)))
        .limit(1);
      if (lesson) {
        throw new ProblemException(409, 'module_not_empty', 'Move or delete its lessons first');
      }
      const deleted = await tx
        .delete(courseModules)
        .where(and(eq(courseModules.id, moduleId), eq(courseModules.courseId, courseId)))
        .returning({ id: courseModules.id });
      if (deleted.length === 0) throw moduleNotFound();
    });
  }

  async reorder(auth: Auth, courseId: string, { modules }: Outline): Promise<CourseDetail> {
    return this.edit(auth, courseId, async (tx) => {
      const now = await this.outline(tx, courseId);
      const same = (a: string[], b: string[]) =>
        a.length === b.length && [...a].sort().join() === [...b].sort().join();
      if (
        !same(
          modules.map((module) => module.id),
          now.map((module) => module.id),
        ) ||
        !same(
          modules.flatMap((module) => module.lessonIds),
          now.flatMap((module) => module.lessons.map((lesson) => lesson.id)),
        )
      ) {
        // Someone else added or removed something in the meantime.
        throw new ProblemException(409, 'outline_changed', 'The course has changed. Load it again');
      }
      // One statement for each table, however long the course is.
      await tx.execute(sql`
        UPDATE course_modules m SET position = o.position - 1
        FROM jsonb_array_elements(${JSON.stringify(modules)}::jsonb) WITH ORDINALITY AS o (value, position)
        WHERE m.id = (o.value->>'id')::uuid AND m.course_id = ${courseId}`);
      await tx.execute(sql`
        UPDATE lessons l SET module_id = (o.value->>'id')::uuid, position = i.position - 1
        FROM jsonb_array_elements(${JSON.stringify(modules)}::jsonb) AS o (value),
             jsonb_array_elements_text(o.value->'lessonIds') WITH ORDINALITY AS i (id, position)
        WHERE l.id = i.id::uuid AND l.course_id = ${courseId}`);
    });
  }

  /** Changes a course's content. Changes to one course wait for each other. */
  private edit(
    auth: Auth,
    courseId: string,
    work: (tx: TenantTransaction) => Promise<void>,
  ): Promise<CourseDetail> {
    return this.db.run(async (tx) => {
      const { course, can } = await this.access.forStaff(tx, auth, courseId, 'edit', true);
      await work(tx);
      return this.read(tx, course, can);
    });
  }

  private async read(
    tx: TenantTransaction,
    course: CourseRow,
    can: CourseRights,
  ): Promise<CourseDetail> {
    const [extra] = await tx
      .select({ orgUnitName: orgUnits.name, studentCount })
      .from(courses)
      .leftJoin(orgUnits, eq(orgUnits.id, courses.orgUnitId))
      .where(eq(courses.id, course.id));
    if (!extra) throw courseNotFound();
    const teachers = await tx
      .select({ id: users.id, displayName: users.displayName })
      .from(courseTeachers)
      .innerJoin(users, eq(users.id, courseTeachers.userId))
      .where(eq(courseTeachers.courseId, course.id))
      .orderBy(asc(users.displayName), asc(users.id));
    return {
      ...toCourse(course, extra),
      modules: await this.outline(tx, course.id),
      teachers,
      can,
    };
  }

  private async outline(tx: TenantTransaction, courseId: string): Promise<CourseModule[]> {
    return readOutline(tx, courseId);
  }

  private async checkUnit(tx: TenantTransaction, orgUnitId: string | null): Promise<void> {
    if (orgUnitId === null) return;
    const found = await tx
      .select({ id: orgUnits.id })
      .from(orgUnits)
      .where(inArray(orgUnits.id, [orgUnitId]));
    if (found.length === 0) {
      throw new ProblemException(422, 'org_unit_not_found', 'This branch does not exist');
    }
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action: 'course.created' | 'course.updated' | 'course.deleted',
    course: CourseRow,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id: course.id, name: course.title },
      details,
    });
  }
}

/** Sections and lessons in their order. */
export async function readOutline(
  tx: TenantTransaction,
  courseId: string,
): Promise<CourseModule[]> {
  const modules = await tx
    .select({ id: courseModules.id, title: courseModules.title })
    .from(courseModules)
    .where(eq(courseModules.courseId, courseId))
    .orderBy(asc(courseModules.position), asc(courseModules.id));
  const rows = await tx
    .select({
      id: lessons.id,
      moduleId: lessons.moduleId,
      title: lessons.title,
      published: lessons.published,
    })
    .from(lessons)
    .where(eq(lessons.courseId, courseId))
    .orderBy(asc(lessons.position), asc(lessons.id));
  return modules.map((module) => ({
    ...module,
    lessons: rows
      .filter((lesson) => lesson.moduleId === module.id)
      .map(({ id, title, published }) => ({ id, title, published })),
  }));
}

const toCourse = (
  course: CourseRow,
  extra: { orgUnitName: string | null; studentCount: number },
): Course => ({
  id: course.id,
  title: course.title,
  subject: course.subject,
  summary: course.summary,
  status: course.status,
  orgUnitId: course.orgUnitId,
  listed: course.listed,
  selfEnroll: course.selfEnroll,
  ...extra,
});

export const moduleNotFound = () =>
  new ProblemException(404, 'module_not_found', 'This section does not exist');

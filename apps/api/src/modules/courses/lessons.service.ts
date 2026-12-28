import { Inject, Injectable } from '@nestjs/common';
import type { Lesson, LessonUpdate, NewLesson } from '@coderog/contracts';
import { and, eq, sql } from 'drizzle-orm';
import { courseModules, lessons } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { FileService } from '../files/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { CourseAccess, lessonNotFound } from './course-access.js';
import { moduleNotFound } from './courses.service.js';

const MAX_LESSONS = 500;

/** Writing lessons. */
@Injectable()
export class LessonsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(CourseAccess) private readonly access: CourseAccess,
    @Inject(FileService) private readonly files: FileService,
  ) {}

  async create(auth: Auth, courseId: string, { moduleId, title }: NewLesson): Promise<Lesson> {
    return this.db.run(async (tx) => {
      await this.access.forStaff(tx, auth, courseId, 'edit', true);
      const [module] = await tx
        .select({ id: courseModules.id })
        .from(courseModules)
        .where(and(eq(courseModules.id, moduleId), eq(courseModules.courseId, courseId)));
      if (!module) throw moduleNotFound();
      const [last] = await tx
        .select({
          total: sql<number>`count(*)::int`,
          position: sql<number>`coalesce(max(${lessons.position}), -1)`,
        })
        .from(lessons)
        .where(eq(lessons.courseId, courseId));
      if (last!.total >= MAX_LESSONS) {
        throw new ProblemException(409, 'course_too_large', 'This course has too many lessons');
      }
      const [row] = await tx
        .insert(lessons)
        .values({
          tenantId: currentTenant().id,
          courseId,
          moduleId,
          title,
          position: last!.position + 1,
        })
        .returning();
      return this.toLesson(tx, row!);
    });
  }

  get(auth: Auth, id: string): Promise<Lesson> {
    return this.db.run(async (tx) => this.toLesson(tx, await this.editable(tx, auth, id)));
  }

  async update(auth: Auth, id: string, input: LessonUpdate): Promise<Lesson> {
    return this.db.run(async (tx) => {
      await this.editable(tx, auth, id);
      const [row] = await tx
        .update(lessons)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(lessons.id, id))
        .returning();
      if (!row) throw lessonNotFound();
      return this.toLesson(tx, row);
    });
  }

  async delete(auth: Auth, id: string): Promise<void> {
    await this.db.run(async (tx) => {
      const lesson = await this.editable(tx, auth, id);
      await tx
        .select({ id: lessons.id })
        .from(lessons)
        .where(eq(lessons.id, lesson.id))
        .for('update');
      await this.files.deleteOf(tx, 'lesson', [id]);
      await tx.delete(lessons).where(eq(lessons.id, id));
    });
  }

  private async editable(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
  ): Promise<typeof lessons.$inferSelect> {
    const [lesson] = await tx.select().from(lessons).where(eq(lessons.id, id));
    if (!lesson) throw lessonNotFound();
    await this.access.forStaff(tx, auth, lesson.courseId, 'edit');
    return lesson;
  }

  private async toLesson(tx: TenantTransaction, row: typeof lessons.$inferSelect): Promise<Lesson> {
    const { id, courseId, title, body, videoUrl, published } = row;
    return {
      id,
      courseId,
      title,
      body,
      videoUrl,
      published,
      files: await this.files.list(tx, 'lesson', id),
    };
  }
}

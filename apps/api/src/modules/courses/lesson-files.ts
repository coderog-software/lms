import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { lessons } from '../../database/schema.js';
import type { Auth } from '../access/index.js';
import { type FileRules, FileService } from '../files/index.js';
import type { TenantTransaction } from '../tenancy/index.js';
import { CourseAccess, lessonNotFound } from './course-access.js';

/** Who may open and change the files of a lesson. */
@Injectable()
export class LessonFiles implements OnModuleInit, FileRules {
  constructor(
    @Inject(CourseAccess) private readonly access: CourseAccess,
    @Inject(FileService) private readonly files: FileService,
  ) {}

  onModuleInit(): void {
    this.files.register('lesson', this);
  }

  async read(tx: TenantTransaction, auth: Auth, lessonId: string): Promise<void> {
    await this.access.lessonForLearning(tx, auth, lessonId);
  }

  async write(tx: TenantTransaction, auth: Auth, lessonId: string): Promise<void> {
    const [lesson] = await tx
      .select({ courseId: lessons.courseId })
      .from(lessons)
      .where(eq(lessons.id, lessonId))
      .for('key share');
    if (!lesson) throw lessonNotFound();
    await this.access.forStaff(tx, auth, lesson.courseId, 'edit');
  }
}

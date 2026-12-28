import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import {
  FILE_TYPES,
  fileExtension,
  type FileUpload,
  type LessonFile,
  type NewFile,
} from '@coderog/contracts';
import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { files, lessons } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import {
  FILE_STORAGE,
  type FileStorage,
  matchesType,
  opensInline,
  storageKey,
  WrongSizeError,
} from '../files/index.js';
import { JobQueue } from '../jobs/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { CourseAccess, lessonNotFound } from './course-access.js';

type FileRow = typeof files.$inferSelect;
const MEGABYTE = 1024 * 1024;

/**
 * Files of a lesson. An upload has three steps: ask for a place, send the content there, and
 * report that it is complete. Only then is the file checked and shown.
 */
@Injectable()
export class LessonFiles {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(CourseAccess) private readonly access: CourseAccess,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(JobQueue) private readonly jobs: JobQueue,
  ) {}

  async list(tx: TenantTransaction, lessonId: string): Promise<LessonFile[]> {
    const rows = await tx
      .select()
      .from(files)
      .where(and(eq(files.lessonId, lessonId), files.ready))
      .orderBy(asc(files.id));
    return rows.map(toFile);
  }

  async start(auth: Auth, lessonId: string, { name, size }: NewFile): Promise<FileUpload> {
    if (size > this.config.MAX_UPLOAD_MB * MEGABYTE) throw tooLarge();
    const row = await this.db.run(async (tx) => {
      await this.editableLesson(tx, auth, lessonId);
      await this.removeUnfinished(tx);
      // Uploads of one tenant wait here for each other, so together they cannot pass the limit.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${currentTenant().id}, 6))`,
      );
      const [used] = await tx
        .select({ bytes: sql<string>`coalesce(sum(${files.size}), 0)` })
        .from(files);
      if (Number(used!.bytes) + size > this.config.TENANT_STORAGE_GB * 1024 * MEGABYTE) {
        throw new ProblemException(409, 'storage_full', 'There is no space left for files');
      }
      const [created] = await tx
        .insert(files)
        .values({
          tenantId: currentTenant().id,
          lessonId,
          name,
          size,
          mimeType: FILE_TYPES[fileExtension(name)!],
        })
        .returning();
      return created!;
    });
    const url = await this.storage.uploadUrl(storageKey(row.id), size);
    return {
      id: row.id,
      method: 'PUT',
      url: url ?? `/api/v1/files/${row.id}/content`,
      headers: { 'content-type': 'application/octet-stream' },
    };
  }

  /** Receives content that does not go to the storage directly. */
  async receive(auth: Auth, id: string, content: unknown): Promise<void> {
    const file = await this.db.run((tx) => this.editable(tx, auth, id));
    if (file.ready) throw new ProblemException(409, 'file_complete', 'This file is complete');
    if (!content || typeof (content as Readable).pipe !== 'function') throw wrongContent();
    if (await this.storage.uploadUrl(storageKey(id), file.size)) {
      throw new ProblemException(409, 'wrong_upload_address', 'Send it to the storage address');
    }
    try {
      await this.storage.write(storageKey(id), content as Readable, file.size);
    } catch (error) {
      // Someone who closes the page in the middle of an upload is not a fault of this server.
      const cancelled = (error as NodeJS.ErrnoException).code === 'ECONNRESET';
      if (error instanceof WrongSizeError || cancelled) throw wrongContent();
      throw error;
    }
  }

  async complete(auth: Auth, id: string): Promise<LessonFile> {
    const file = await this.db.run((tx) => this.editable(tx, auth, id));
    if (file.ready) return toFile(file);
    const stored = await this.storage.inspect(storageKey(id));
    if (!stored) throw new ProblemException(409, 'file_not_received', 'Send the content first');
    const extension = fileExtension(file.name)!;
    if (stored.size !== file.size || !matchesType(extension, stored.start)) {
      await this.db.run((tx) => this.remove(tx, [id]));
      throw wrongContent();
    }
    await this.db.run((tx) => tx.update(files).set({ ready: true }).where(eq(files.id, id)));
    return toFile(file);
  }

  async delete(auth: Auth, id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await this.editable(tx, auth, id);
      await this.remove(tx, [id]);
    });
  }

  /** For anyone who may see the lesson. */
  async open(
    auth: Auth,
    id: string,
  ): Promise<{ file: LessonFile & { inline: boolean }; key: string; url: string | null }> {
    const row = await this.db.run(async (tx) => {
      const [found] = await tx
        .select()
        .from(files)
        .where(and(eq(files.id, id), files.ready));
      if (!found) throw fileNotFound();
      await this.access.lessonForLearning(tx, auth, found.lessonId);
      return found;
    });
    const file = { ...toFile(row), inline: opensInline(row.mimeType) };
    const key = storageKey(id);
    return { file, key, url: await this.storage.downloadUrl(key, file) };
  }

  /** Deletes the files of these lessons, before the lessons themselves. */
  async deleteOf(tx: TenantTransaction, lessonIds: string[]): Promise<void> {
    if (lessonIds.length === 0) return;
    const rows = await tx
      .select({ id: files.id })
      .from(files)
      .where(inArray(files.lessonId, lessonIds));
    await this.remove(
      tx,
      rows.map((row) => row.id),
    );
  }

  private async removeUnfinished(tx: TenantTransaction): Promise<void> {
    const rows = await tx
      .select({ id: files.id })
      .from(files)
      .where(and(sql`NOT ${files.ready}`, lt(files.createdAt, sql`now() - interval '1 day'`)))
      .limit(100)
      .for('update', { skipLocked: true });
    await this.remove(
      tx,
      rows.map((row) => row.id),
    );
  }

  /** The worker deletes the content, and only if this transaction succeeds. */
  private async remove(tx: TenantTransaction, fileIds: string[]): Promise<void> {
    if (fileIds.length === 0) return;
    await tx.delete(files).where(inArray(files.id, fileIds));
    await this.jobs.add(tx, 'files.delete', { fileIds });
  }

  private async editable(tx: TenantTransaction, auth: Auth, id: string): Promise<FileRow> {
    const [file] = await tx.select().from(files).where(eq(files.id, id));
    if (!file) throw fileNotFound();
    await this.editableLesson(tx, auth, file.lessonId);
    return file;
  }

  private async editableLesson(tx: TenantTransaction, auth: Auth, lessonId: string): Promise<void> {
    const [lesson] = await tx
      .select({ courseId: lessons.courseId })
      .from(lessons)
      // Keeps the lesson from being deleted while a file is added.
      .where(eq(lessons.id, lessonId))
      .for('key share');
    if (!lesson) throw lessonNotFound();
    await this.access.forStaff(tx, auth, lesson.courseId, 'edit');
  }
}

const toFile = ({ id, name, mimeType, size }: FileRow): LessonFile => ({
  id,
  name,
  mimeType,
  size,
});

const fileNotFound = () => new ProblemException(404, 'file_not_found', 'This file does not exist');
const tooLarge = () => new ProblemException(413, 'file_too_large', 'This file is too large');
const wrongContent = () =>
  new ProblemException(422, 'wrong_file_content', 'The content does not match the name or size');

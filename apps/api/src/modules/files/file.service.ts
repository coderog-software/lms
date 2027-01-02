import type { Readable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  FILE_TYPES,
  fileExtension,
  type FileUpload,
  type FileInfo,
  type NewFile,
} from '@coderog/contracts';
import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { files } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { JobQueue } from '../jobs/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { matchesType, opensInline } from './file-type.js';
import {
  FILE_STORAGE,
  type FileStorage,
  ReplacedError,
  storageKey,
  type Upload,
  WrongSizeError,
} from './storage.js';
import { UncheckableError, type VirusScanner } from './virus-scanner.js';

type FileRow = typeof files.$inferSelect;
const MEGABYTE = 1024 * 1024;
export const VIRUS_SCANNER = Symbol('VIRUS_SCANNER');

export type FileOwner = 'lesson' | 'assessment' | 'submission' | 'payment' | 'course';

/** What another module says about the files of its things. Both throw when I may not. */
export interface FileRules {
  read(tx: TenantTransaction, auth: Auth, ownerId: string, fileId: string): Promise<void>;
  /** Must also keep the thing from being deleted while a file is added. */
  write(tx: TenantTransaction, auth: Auth, ownerId: string): Promise<void>;
  /** No limit without this. */
  max?: number;
}

const COLUMN = {
  lesson: files.lessonId,
  assessment: files.assessmentId,
  submission: files.submissionId,
  payment: files.paymentId,
  course: files.courseId,
};
function ownerOf(row: FileRow): [FileOwner, string] {
  if (row.lessonId) return ['lesson', row.lessonId];
  if (row.assessmentId) return ['assessment', row.assessmentId];
  if (row.submissionId) return ['submission', row.submissionId];
  if (row.courseId) return ['course', row.courseId];
  return ['payment', row.paymentId!];
}

/**
 * Uploaded files. An upload has three steps: ask for a place, send the content there, and report
 * that it is complete. Only then is the file checked, also for viruses if there is a scanner, and
 * shown.
 */
@Injectable()
export class FileService {
  private readonly logger = new Logger(FileService.name);
  private readonly rules = new Map<FileOwner, FileRules>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(AuditService) private readonly audit: AuditService,
    /** Null when this installation has none. */
    @Inject(VIRUS_SCANNER) private readonly scanner: VirusScanner | null,
  ) {}

  /** Called once by the module that has these things, when the server starts. */
  register(owner: FileOwner, rules: FileRules): void {
    this.rules.set(owner, rules);
  }

  async list(tx: TenantTransaction, owner: FileOwner, ownerId: string): Promise<FileInfo[]> {
    const rows = await tx
      .select()
      .from(files)
      .where(and(eq(COLUMN[owner], ownerId), files.ready))
      .orderBy(asc(files.id));
    return rows.map(toFile);
  }

  async start(
    auth: Auth,
    owner: FileOwner,
    ownerId: string,
    { name, size }: NewFile,
  ): Promise<FileUpload> {
    if (size > this.config.MAX_UPLOAD_MB * MEGABYTE) throw tooLarge();
    // Said before a slow connection sends a large file for nothing.
    await this.orUnavailable(this.scanner?.check());
    const row = await this.db.run(async (tx) => {
      const rules = this.rulesOf(owner);
      await rules.write(tx, auth, ownerId);
      // Students can go on with their work and their payments when the plan has ended.
      if (owner !== 'submission' && owner !== 'payment') await this.plans.requireActive(tx);
      await this.removeUnfinished(tx);
      // Uploads of one tenant wait here for each other, so together they cannot pass the limit.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${currentTenant().id}, 6))`,
      );
      const { maxStorageMb } = await this.plans.read(tx);
      const allowed = (maxStorageMb ?? this.config.TENANT_STORAGE_GB * 1024) * MEGABYTE;
      const [used] = await tx
        .select({ bytes: sql<string>`coalesce(sum(${files.size}), 0)` })
        .from(files);
      if (Number(used!.bytes) + size > allowed) {
        throw new ProblemException(409, 'storage_full', 'There is no space left for files');
      }
      if (rules.max !== undefined) {
        const [count] = await tx
          .select({ total: sql<number>`count(*)::int` })
          .from(files)
          .where(eq(COLUMN[owner], ownerId));
        if (count!.total >= rules.max) {
          throw new ProblemException(409, 'too_many_files', 'There are too many files already');
        }
      }
      const [created] = await tx
        .insert(files)
        .values({
          tenantId: currentTenant().id,
          [`${owner}Id` as const]: ownerId,
          name,
          size,
          mimeType: FILE_TYPES[fileExtension(name)!],
        })
        .returning();
      const delaySeconds = this.storage.clearUploadAfterSeconds;
      if (delaySeconds !== null) {
        await this.jobs.add(tx, 'files.clear_upload', { fileId: created!.id }, { delaySeconds });
      }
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
    if (file.ready) throw complete();
    if (!content || typeof (content as Readable).pipe !== 'function') throw wrongContent();
    if (await this.storage.uploadUrl(storageKey(id), file.size)) {
      throw new ProblemException(409, 'wrong_upload_address', 'Send it to the storage address');
    }
    try {
      await this.storage.write(storageKey(id), content as Readable, file.size);
    } catch (error) {
      // Someone who closes the page in the middle of an upload is not a fault of this server.
      if (error instanceof ReplacedError) throw complete();
      const cancelled = (error as NodeJS.ErrnoException).code === 'ECONNRESET';
      if (error instanceof WrongSizeError || cancelled) throw wrongContent();
      throw error;
    }
  }

  async complete(auth: Auth, id: string, client: ClientInfo): Promise<FileInfo> {
    const file = await this.db.run((tx) => this.editable(tx, auth, id));
    if (file.ready) return toFile(file);
    const stored = await this.storage.received(storageKey(id));
    if (!stored) throw new ProblemException(409, 'file_not_received', 'Send the content first');
    const extension = fileExtension(file.name)!;
    if (stored.size !== file.size || !matchesType(extension, stored.start)) {
      await this.db.run((tx) => this.remove(tx, [id]));
      throw wrongContent();
    }
    try {
      const virus = await this.virusIn(stored, id);
      if (virus) {
        await this.refuseInfected(auth, file, virus, client);
        throw new ProblemException(422, 'file_infected', 'This file contains a virus');
      }
      // Exactly what was checked, whatever arrives from now on.
      await stored.keep();
    } catch (error) {
      if (!(error instanceof ReplacedError)) throw error;
      await this.db.run((tx) => this.remove(tx, [id]));
      throw wrongContent();
    }
    await this.db.run(async (tx) => {
      // Asked again, because work can be handed in while its file is checked.
      await this.editable(tx, auth, id);
      await tx.update(files).set({ ready: true }).where(eq(files.id, id));
    });
    // Not worth an error: the job from the start of the upload removes it otherwise.
    await this.storage.clearUpload(storageKey(id)).catch((error: unknown) => {
      this.logger.warn(`Could not clear an upload: ${String(error)}`);
    });
    return toFile(file);
  }

  private async virusIn(upload: Upload, id: string): Promise<string | null> {
    if (!this.scanner) return null;
    const content = await upload.content();
    try {
      return await this.orUnavailable(this.scanner.scan(content));
    } catch (error) {
      // The browser starts again with a new file, and this one would still count.
      await this.db.run((tx) => this.remove(tx, [id]));
      throw error;
    } finally {
      content.destroy();
    }
  }

  /** Without an answer from the scanner nothing is accepted. */
  private async orUnavailable<T>(answer: Promise<T>): Promise<T>;
  private async orUnavailable<T>(answer: Promise<T> | undefined): Promise<T | undefined>;
  private async orUnavailable<T>(answer: Promise<T> | undefined): Promise<T | undefined> {
    try {
      return await answer;
    } catch (error) {
      if (error instanceof UncheckableError) {
        this.logger.warn(`The virus scanner gave up on a file: ${error.message}`);
        throw new ProblemException(422, 'file_not_checkable', 'This file is too much to check');
      }
      this.logger.error(`Could not check a file for viruses: ${String(error)}`);
      throw new ProblemException(
        503,
        'virus_check_unavailable',
        'Files cannot be checked for viruses at the moment',
      );
    }
  }

  private async refuseInfected(
    auth: Auth,
    file: FileRow,
    virus: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      await this.remove(tx, [file.id]);
      await this.audit.record(tx, client, {
        action: 'file.infected',
        actor: { id: auth.userId, name: auth.displayName },
        target: { id: file.id, name: file.name },
        details: { virus },
      });
    });
  }

  async delete(auth: Auth, id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await this.editable(tx, auth, id);
      await this.remove(tx, [id]);
    });
  }

  /** For anyone who may see what the file belongs to. */
  async open(
    auth: Auth,
    id: string,
  ): Promise<{ file: FileInfo & { inline: boolean }; key: string; url: string | null }> {
    const row = await this.db.run(async (tx) => {
      const [found] = await tx
        .select()
        .from(files)
        .where(and(eq(files.id, id), files.ready));
      if (!found) throw fileNotFound();
      const [owner, ownerId] = ownerOf(found);
      await this.rulesOf(owner).read(tx, auth, ownerId, id);
      return found;
    });
    const file = { ...toFile(row), inline: opensInline(row.mimeType) };
    const key = storageKey(id);
    return { file, key, url: await this.storage.downloadUrl(key, file) };
  }

  /** Deletes the files of these things, before the things themselves. */
  async deleteOf(tx: TenantTransaction, owner: FileOwner, ownerIds: string[]): Promise<void> {
    if (ownerIds.length === 0) return;
    const rows = await tx
      .select({ id: files.id })
      .from(files)
      .where(inArray(COLUMN[owner], ownerIds));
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
  async remove(tx: TenantTransaction, fileIds: string[]): Promise<void> {
    if (fileIds.length === 0) return;
    await tx.delete(files).where(inArray(files.id, fileIds));
    await this.jobs.add(tx, 'files.delete', { fileIds });
  }

  private async editable(tx: TenantTransaction, auth: Auth, id: string): Promise<FileRow> {
    const [file] = await tx.select().from(files).where(eq(files.id, id));
    if (!file) throw fileNotFound();
    const [owner, ownerId] = ownerOf(file);
    await this.rulesOf(owner).write(tx, auth, ownerId);
    return file;
  }

  private rulesOf(owner: FileOwner): FileRules {
    const rules = this.rules.get(owner);
    if (!rules) throw new Error(`Nobody registered rules for files of a ${owner}`);
    return rules;
  }
}

const toFile = ({ id, name, mimeType, size }: FileRow): FileInfo => ({
  id,
  name,
  mimeType,
  size,
});

const fileNotFound = () => new ProblemException(404, 'file_not_found', 'This file does not exist');
const tooLarge = () => new ProblemException(413, 'file_too_large', 'This file is too large');
const complete = () => new ProblemException(409, 'file_complete', 'This file is complete');
const wrongContent = () =>
  new ProblemException(422, 'wrong_file_content', 'The content does not match the name or size');

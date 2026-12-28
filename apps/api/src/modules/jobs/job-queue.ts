import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../tenancy/index.js';

/** Every kind of background work and its payload. Payloads hold ids, never secrets. */
export interface JobPayloads {
  /** Makes the invoices that are missing: of these students, or of everyone. */
  'finance.bill': { userIds?: string[] };
  'files.delete': { fileIds: string[] };
  'mail.signup': { signupId: string };
  'mail.access_link': { userId: string; host: string | null; reason: 'invitation' | 'reset' };
}
export type JobType = keyof JobPayloads;

@Injectable()
export class JobQueue {
  /** Queues work in the caller's transaction: nothing runs if that transaction fails. */
  async add<T extends JobType>(
    tx: TenantTransaction,
    type: T,
    payload: JobPayloads[T],
  ): Promise<void> {
    await tx.execute(sql`SELECT enqueue_job(${type}, ${JSON.stringify(payload)}::jsonb)`);
  }

  /** The same for work that belongs to no tenant. Only the platform's database role may do this. */
  async addForPlatform<T extends JobType>(
    tx: TenantTransaction,
    type: T,
    payload: JobPayloads[T],
  ): Promise<void> {
    await tx.execute(sql`SELECT enqueue_platform_job(${type}, ${JSON.stringify(payload)}::jsonb)`);
  }
}

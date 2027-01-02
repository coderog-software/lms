import { Injectable } from '@nestjs/common';
import type { MessageKind } from '@coderog/contracts';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../tenancy/index.js';

/** Every kind of background work and its payload. Payloads hold ids, never secrets. */
export interface JobPayloads {
  /** Makes the invoices that are missing: of these students, or of everyone. */
  'finance.bill': { userIds?: string[] };
  /** Looks which saved cards have something to pay. */
  'finance.autopay': Record<string, never>;
  /** Pays the monthly fees that are open from a saved card. */
  'finance.charge': { cardId: string };
  /** Finds out how a charge ended whose answer was lost. */
  'finance.charge_check': { paymentId: string };
  'files.delete': { fileIds: string[] };
  /** Removes what a browser sent to the storage, long after its link has expired. */
  'files.clear_upload': { fileId: string };
  /** Finds out who should hear about these things, and writes the messages. */
  'messages.prepare': { kind: MessageKind; ids: string[]; after?: string };
  'messages.send': Record<string, never>;
  /** Makes the report cards of a term, some students at a time. */
  'reports.publish': { termId: string; run: number; after?: string };
  /** Tells other systems what happened. */
  'webhooks.deliver': { webhookId: string };
  'plugins.event': { key: string; id: string; type: string; data: Record<string, unknown> };
  /** Removes a meeting at Zoom, Google or a plugin that no class uses any more. */
  'classes.meeting_remove': { provider: string; meeting: { id: string; joinUrl: string } };
  /** Tells the owners that everything will be deleted at this time. */
  'organization.deletion_mail': { at: string };
  'organization.delete': { tenantId: string };
  'organization.delete_files': { tenantId: string; fileIds: string[] };
  'mail.signup': { signupId: string };
  'mail.access_link': { userId: string; host: string | null; reason: 'invitation' | 'reset' };
}
export type JobType = keyof JobPayloads;

export interface JobOptions {
  delaySeconds?: number;
  /** For large mailings and the like. Everything else goes first. */
  canWait?: boolean;
}

@Injectable()
export class JobQueue {
  /** Queues work in the caller's transaction: nothing runs if that transaction fails. */
  async add<T extends JobType>(
    tx: TenantTransaction,
    type: T,
    payload: JobPayloads[T],
    { delaySeconds = 0, canWait = false }: JobOptions = {},
  ): Promise<void> {
    await tx.execute(sql`SELECT enqueue_job(${type}, ${JSON.stringify(payload)}::jsonb,
      ${Math.max(0, Math.ceil(delaySeconds))}::int, ${canWait ? 10 : 0}::int)`);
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

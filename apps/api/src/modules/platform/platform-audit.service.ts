import { Inject, Injectable } from '@nestjs/common';
import {
  platformAuditListSchema,
  type AuditListQuery,
  type PlatformAuditAction,
  type PlatformAuditList,
} from '@coderog/contracts';
import { desc, lt } from 'drizzle-orm';
import { platformAuditLogs } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { PlatformDb, type PlatformTransaction } from './platform-db.js';

interface PlatformEvent {
  action: PlatformAuditAction;
  actor?: { id: string; name: string } | undefined;
  target?: { id: string; name: string } | undefined;
  /** Never put passwords, codes or links here. */
  details?: Record<string, unknown>;
}

@Injectable()
export class PlatformAuditService {
  constructor(@Inject(PlatformDb) private readonly db: PlatformDb) {}

  /** Writes in the caller's transaction, so a change and its record succeed or fail together. */
  async record(tx: PlatformTransaction, client: ClientInfo, event: PlatformEvent): Promise<void> {
    await tx.insert(platformAuditLogs).values({
      action: event.action,
      actorId: event.actor?.id,
      actorName: event.actor?.name,
      targetId: event.target?.id,
      targetName: event.target?.name,
      details: event.details ?? {},
      ipAddress: client.ipAddress,
      requestId: client.requestId,
    });
  }

  async list({ cursor, limit }: AuditListQuery): Promise<PlatformAuditList> {
    const rows = await this.db.run((tx) =>
      tx
        .select()
        .from(platformAuditLogs)
        .where(cursor ? lt(platformAuditLogs.id, cursor) : undefined)
        .orderBy(desc(platformAuditLogs.id))
        .limit(limit + 1),
    );
    const items = rows.slice(0, limit);
    return platformAuditListSchema.parse({
      items: items.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
      nextCursor: rows.length > limit ? items.at(-1)?.id : null,
    });
  }
}

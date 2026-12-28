import { Injectable, Inject } from '@nestjs/common';
import {
  auditListSchema,
  type AuditAction,
  type AuditList,
  type AuditListQuery,
} from '@coderog/contracts';
import { desc, lt } from 'drizzle-orm';
import { auditLogs } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';

export interface AuditEvent {
  action: AuditAction;
  actor?: { id: string; name: string } | undefined;
  target?: { id: string; name: string } | undefined;
  /** Shown to administrators. Never put passwords, codes or links here. */
  details?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(@Inject(TenantDb) private readonly db: TenantDb) {}

  /** Writes in the caller's transaction, so a change and its record succeed or fail together. */
  async record(tx: TenantTransaction, client: ClientInfo, event: AuditEvent): Promise<void> {
    await tx.insert(auditLogs).values({
      tenantId: currentTenant().id,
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

  async list({ cursor, limit }: AuditListQuery): Promise<AuditList> {
    const rows = await this.db.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(cursor ? lt(auditLogs.id, cursor) : undefined)
        .orderBy(desc(auditLogs.id))
        .limit(limit + 1),
    );
    const items = rows.slice(0, limit);
    return auditListSchema.parse({
      items: items.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
      nextCursor: rows.length > limit ? items.at(-1)?.id : null,
    });
  }
}

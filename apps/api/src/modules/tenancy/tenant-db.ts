import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DatabasePool } from '../../database/database.module.js';
import { countQuery, currentTenant } from './tenant-context.js';

export type TenantTransaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

/**
 * The only way for a module to reach tenant data.
 *
 * Each call is one transaction that first tells PostgreSQL which tenant it is
 * for. The setting ends with the transaction, so a pooled connection never
 * carries it to the next request. Keep the work short: no calls to outside
 * services inside it.
 */
@Injectable()
export class TenantDb {
  private readonly db: NodePgDatabase;
  private readonly active = new AsyncLocalStorage<{ tenantId: string; tx: TenantTransaction }>();

  constructor(@Inject(DatabasePool) { pool }: DatabasePool) {
    this.db = drizzle(pool, { logger: { logQuery: countQuery } });
  }

  async run<T>(work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    const tenantId = currentTenant().id;

    // A nested call joins the open transaction instead of taking a second connection.
    const open = this.active.getStore();
    if (open) {
      if (open.tenantId !== tenantId) {
        throw new Error('A transaction for one tenant cannot be used for another.');
      }
      return work(open.tx);
    }

    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
      return this.active.run({ tenantId, tx }, () => work(tx));
    });
  }
}

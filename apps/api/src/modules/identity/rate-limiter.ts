import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ProblemException } from '../../http/problem.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';

export interface Limit {
  /** What is counted, such as `login:account:nimal`. Stored as a hash. */
  key: string;
  max: number;
  minutes: number;
}

/**
 * Counts attempts and refuses when there are too many. Counts live in PostgreSQL, so they hold
 * across servers and restarts. Attempts are counted before the check and given back on success, so
 * parallel guesses cannot slip through. Commit this before the work that it protects.
 */
export async function countAttempts(
  tx: TenantTransaction,
  limits: Limit[],
  tenantId: string | null,
): Promise<() => void> {
  const table = tableFor(tenantId);
  const waits: number[] = [];
  for (const { key, max, minutes } of limits) {
    const { rows } = await tx.execute<{ hits: number; wait: number }>(sql`
      INSERT INTO ${table} AS r (${tenantId ? sql`tenant_id, ` : sql``}key, hits, expires_at)
      VALUES (${tenantId ? sql`${tenantId}, ` : sql``}${hashKey(key)}, 1,
              now() + make_interval(mins => ${minutes}))
      ON CONFLICT (${tenantId ? sql`tenant_id, ` : sql``}key) DO UPDATE SET
        hits = CASE WHEN r.expires_at < now() THEN 1 ELSE r.hits + 1 END,
        expires_at = CASE WHEN r.expires_at < now() THEN excluded.expires_at ELSE r.expires_at END
      RETURNING hits, ceil(extract(epoch FROM expires_at - now()))::int AS wait`);
    const row = rows[0];
    if (row && row.hits > max) waits.push(row.wait);
  }
  // Tidy up a few old rows. This comes last and skips locked rows, so it cannot deadlock.
  await tx.execute(sql`DELETE FROM ${table} WHERE ctid = ANY (ARRAY(
    SELECT ctid FROM ${table} WHERE expires_at < now() LIMIT 20 FOR UPDATE SKIP LOCKED))`);
  return () => {
    if (waits.length === 0) return;
    throw new ProblemException(429, 'too_many_attempts', 'Too many attempts. Try again later', {
      retryAfterSeconds: Math.max(1, ...waits),
    });
  };
}

/** Gives attempts back after a success, so normal use never reaches a limit. */
export async function giveAttemptsBack(
  tx: TenantTransaction,
  limits: Limit[],
  tenantId: string | null,
): Promise<void> {
  for (const { key } of limits) {
    await tx.execute(
      sql`UPDATE ${tableFor(tenantId)} SET hits = greatest(hits - 1, 0) WHERE key = ${hashKey(key)}`,
    );
  }
}

/** The limits of the current tenant. */
@Injectable()
export class RateLimiter {
  constructor(@Inject(TenantDb) private readonly db: TenantDb) {}

  async take(limits: Limit[]): Promise<void> {
    const check = await this.db.run((tx) => countAttempts(tx, limits, currentTenant().id));
    check();
  }

  async giveBack(limits: Limit[]): Promise<void> {
    await this.db.run((tx) => giveAttemptsBack(tx, limits, currentTenant().id));
  }
}

const tableFor = (tenantId: string | null) =>
  sql.identifier(tenantId ? 'rate_limits' : 'platform_rate_limits');
const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

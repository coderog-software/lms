import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ProblemException } from '../../http/problem.js';
import { currentTenant, TenantDb } from '../tenancy/index.js';

export interface Limit {
  /** What is counted, such as `login:account:nimal`. Stored as a hash. */
  key: string;
  max: number;
  minutes: number;
}

/**
 * Limits guessing. Counts live in PostgreSQL, so they hold across servers and restarts. Attempts
 * are counted before the check and given back on success, so parallel guesses cannot slip through.
 */
@Injectable()
export class RateLimiter {
  constructor(@Inject(TenantDb) private readonly db: TenantDb) {}

  async take(limits: Limit[]): Promise<void> {
    const waits = await this.db.run(async (tx) => {
      const over: number[] = [];
      for (const { key, max, minutes } of limits) {
        const { rows } = await tx.execute<{ hits: number; wait: number }>(sql`
          INSERT INTO rate_limits AS r (tenant_id, key, hits, expires_at)
          VALUES (${currentTenant().id}, ${hashKey(key)}, 1, now() + make_interval(mins => ${minutes}))
          ON CONFLICT (tenant_id, key) DO UPDATE SET
            hits = CASE WHEN r.expires_at < now() THEN 1 ELSE r.hits + 1 END,
            expires_at = CASE WHEN r.expires_at < now() THEN excluded.expires_at ELSE r.expires_at END
          RETURNING hits, ceil(extract(epoch FROM expires_at - now()))::int AS wait`);
        const row = rows[0];
        if (row && row.hits > max) over.push(row.wait);
      }
      // Tidy up a few old rows. This comes last and skips locked rows, so it cannot deadlock.
      await tx.execute(sql`DELETE FROM rate_limits WHERE ctid = ANY (ARRAY(
        SELECT ctid FROM rate_limits WHERE expires_at < now() LIMIT 20 FOR UPDATE SKIP LOCKED))`);
      return over;
    });
    if (waits.length > 0) {
      throw new ProblemException(429, 'too_many_attempts', 'Too many attempts. Try again later', {
        retryAfterSeconds: Math.max(1, ...waits),
      });
    }
  }

  /** Gives attempts back after a success, so normal use never reaches a limit. */
  async giveBack(limits: Limit[]): Promise<void> {
    await this.db.run(async (tx) => {
      for (const { key } of limits) {
        await tx.execute(
          sql`UPDATE rate_limits SET hits = greatest(hits - 1, 0) WHERE key = ${hashKey(key)}`,
        );
      }
    });
  }
}

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

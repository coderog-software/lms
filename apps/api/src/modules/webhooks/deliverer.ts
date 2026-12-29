import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { webhookDeliveries, webhooks } from '../../database/schema.js';
import { postOutside, PrivateAddressError } from '../../http/outbound.js';
import { open } from '../identity/index.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { signedHeaders } from './signature.js';

type DeliveryRow = typeof webhookDeliveries.$inferSelect;

const BATCH = 20;
const AT_ONCE = 5;
const LEASE = sql`now() + interval '2 minutes'`;
/** When to try again after each failure. The last one is about three days after the first. */
const RETRY_SECONDS = [5, 5 * 60, 30 * 60, ...[2, 5, 10, 14, 20, 24].map((hours) => hours * 3600)];
const GIVE_UP_AFTER = sql`now() - interval '3 days'`;
const KEEP = sql`now() - interval '30 days'`;

export const secretContext = (id: string) => `webhook:${currentTenant().id}:${id}`;

/** Sends what is waiting. At least once each: a receiver uses the id to notice a repetition. */
@Injectable()
export class Deliverer implements OnModuleInit {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
  ) {}

  onModuleInit(): void {
    this.worker.handle('webhooks.deliver', ({ webhookId }) => this.deliver(webhookId));
  }

  private async deliver(webhookId: string): Promise<void> {
    const claimed = await this.db.run((tx) => this.claim(tx, webhookId));
    if (!claimed) return;
    const { hook, batch } = claimed;
    const secret = open(hook.secret, this.config.APP_KEY, secretContext(hook.id)).toString();
    const waits = new Set<number>();
    let gone = false;
    let arrived = false;
    const queue = [...batch];
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let row = queue.shift(); row && !gone; row = queue.shift()) {
          const { ok, answer, status, retryAfter } = await this.send(hook.url, secret, row);
          if (ok) arrived = true;
          if (status === 410) gone = true;
          const planned = ok ? undefined : RETRY_SECONDS[row.attempts];
          const wait = planned && Math.max(planned, Math.min(retryAfter, 24 * 3600));
          if (wait) waits.add(wait);
          await this.db.run((tx) =>
            tx
              .update(webhookDeliveries)
              .set({
                attempts: row.attempts + 1,
                answer,
                status: ok ? 'sent' : wait ? 'queued' : 'failed',
                nextTryAt: new Date(Date.now() + (wait ?? 0) * 1000),
              })
              .where(eq(webhookDeliveries.id, row.id)),
          );
        }
      }),
    );
    await this.db.run((tx) => this.finish(tx, webhookId, { arrived, gone, tried: batch.length }));
    await this.db.run(async (tx) => {
      for (const wait of waits) {
        await this.jobs.add(
          tx,
          'webhooks.deliver',
          { webhookId },
          { canWait: true, delaySeconds: wait + 1 },
        );
      }
    });
  }

  /** One worker at a time. Another one that comes meanwhile leaves its work to this one. */
  private async claim(tx: TenantTransaction, webhookId: string) {
    const [hook] = await tx
      .update(webhooks)
      .set({ busyUntil: LEASE })
      .where(
        and(
          eq(webhooks.id, webhookId),
          eq(webhooks.enabled, true),
          or(isNull(webhooks.busyUntil), lt(webhooks.busyUntil, sql`now()`)),
        ),
      )
      .returning();
    if (!hook) return null;
    const batch = await tx
      .select()
      .from(webhookDeliveries)
      .where(due(webhookId))
      .orderBy(asc(webhookDeliveries.nextTryAt), asc(webhookDeliveries.id))
      .limit(BATCH);
    return { hook, batch };
  }

  private async finish(
    tx: TenantTransaction,
    webhookId: string,
    { arrived, gone, tried }: { arrived: boolean; gone: boolean; tried: number },
  ): Promise<void> {
    const failingSince = arrived
      ? null
      : tried > 0
        ? sql`coalesce(${webhooks.failingSince}, now())`
        : undefined;
    const [hook] = await tx
      .update(webhooks)
      .set({ busyUntil: null, ...(failingSince !== undefined && { failingSince }) })
      .where(eq(webhooks.id, webhookId))
      .returning({
        enabled: webhooks.enabled,
        tooLong: sql<boolean>`coalesce(${webhooks.failingSince} < ${GIVE_UP_AFTER}, false)`,
      });
    if (!hook) return;
    if (gone || hook.tooLong) {
      await tx
        .update(webhooks)
        .set({ enabled: false, stopReason: gone ? 'gone' : 'failing' })
        .where(eq(webhooks.id, webhookId));
      await tx
        .update(webhookDeliveries)
        .set({ status: 'failed' })
        .where(
          and(eq(webhookDeliveries.webhookId, webhookId), eq(webhookDeliveries.status, 'queued')),
        );
      return;
    }
    // More that is due, also what another worker left to this one.
    const [more] = await tx
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(due(webhookId))
      .limit(1);
    if (more && hook.enabled) {
      await this.jobs.add(tx, 'webhooks.deliver', { webhookId }, { canWait: true });
    }
    const old = tx
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.webhookId, webhookId), lt(webhookDeliveries.createdAt, KEEP)))
      .limit(500);
    await tx.delete(webhookDeliveries).where(inArray(webhookDeliveries.id, old));
  }

  private async send(url: string, secret: string, row: DeliveryRow) {
    // Built from the same values each time, so every attempt has the same content.
    const body = JSON.stringify({
      type: row.type,
      timestamp: row.createdAt.toISOString(),
      data: row.data,
    });
    try {
      const { status, headers } = await postOutside(
        url,
        signedHeaders(secret, row.id, new Date(), body),
        body,
        { allowPrivate: this.config.PRIVATE_WEBHOOKS },
      );
      const ok = status >= 200 && status < 300;
      return {
        ok,
        status,
        answer: String(status),
        retryAfter: Number(headers['retry-after']) || 0,
      };
    } catch (error) {
      return { ok: false, status: 0, answer: describe(error), retryAfter: 0 };
    }
  }
}

const due = (webhookId: string) =>
  and(
    eq(webhookDeliveries.webhookId, webhookId),
    eq(webhookDeliveries.status, 'queued'),
    lte(webhookDeliveries.nextTryAt, sql`now()`),
  );

/** A short word that the screen can explain. Nothing about our own network. */
function describe(error: unknown): string {
  if (error instanceof PrivateAddressError) return 'private';
  const { name, code = '' } = error as { name?: string; code?: string };
  if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'unknown_name';
  if (/CERT|TLS|SSL|ISSUER|ALTNAME/.test(code)) return 'certificate';
  return 'no_connection';
}

import { Inject, Injectable } from '@nestjs/common';
import {
  type CreatedWebhook,
  type DeliveryList,
  type DeliveryListQuery,
  MAX_WEBHOOKS,
  type NewWebhook,
  type Webhook,
  type WebhookList,
  type WebhookUpdate,
} from '@coderog/contracts';
import { and, count, desc, eq, lt } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { webhookDeliveries, webhooks } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { mayCall } from '../../http/outbound.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { seal } from '../identity/index.js';
import { JobQueue } from '../jobs/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { secretContext } from './deliverer.js';
import { newWebhookSecret } from './signature.js';

type WebhookRow = typeof webhooks.$inferSelect;
const actor = (auth: Auth) => ({ id: auth.userId, name: auth.displayName });

/** Addresses of other systems that hear what happens here. */
@Injectable()
export class WebhooksService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(): Promise<WebhookList> {
    const rows = await this.db.run((tx) => tx.select().from(webhooks).orderBy(desc(webhooks.id)));
    return { items: rows.map(toWebhook) };
  }

  async create(
    auth: Auth,
    { url, events }: NewWebhook,
    client: ClientInfo,
  ): Promise<CreatedWebhook> {
    this.checkUrl(url);
    const secret = newWebhookSecret();
    return this.db.run(async (tx) => {
      await this.plans.requireFeature(tx, 'integrations');
      const [total] = await tx.select({ hooks: count() }).from(webhooks);
      if (total!.hooks >= MAX_WEBHOOKS) {
        throw new ProblemException(409, 'too_many_webhooks', 'Delete an old webhook first');
      }
      const tenantId = currentTenant().id;
      // The secret is tied to the row, so the row has to be there first.
      const [row] = await tx
        .insert(webhooks)
        .values({ tenantId, url, events: [...new Set(events)], secret: Buffer.alloc(0) })
        .returning();
      await this.saveSecret(tx, row!.id, secret);
      await this.audit.record(tx, client, {
        action: 'webhook.created',
        actor: actor(auth),
        target: { id: row!.id, name: new URL(url).host },
        details: { events },
      });
      return { webhook: toWebhook(row!), secret };
    });
  }

  async update(
    auth: Auth,
    id: string,
    { url, events, enabled }: WebhookUpdate,
    client: ClientInfo,
  ): Promise<Webhook> {
    if (url !== undefined) this.checkUrl(url);
    return this.db.run(async (tx) => {
      if (enabled) await this.plans.requireFeature(tx, 'integrations');
      const [row] = await tx
        .update(webhooks)
        .set({
          ...(url !== undefined && { url }),
          ...(events && { events: [...new Set(events)] }),
          // Turned on or off by a person: what the system thought before does not matter any more.
          ...(enabled !== undefined && { enabled, stopReason: '', failingSince: null }),
          busyUntil: null,
        })
        .where(eq(webhooks.id, id))
        .returning();
      if (!row) throw notFound();
      if (enabled) await this.jobs.add(tx, 'webhooks.deliver', { webhookId: id });
      await this.audit.record(tx, client, {
        action: 'webhook.updated',
        actor: actor(auth),
        target: { id, name: new URL(row.url).host },
        details: {
          fields: Object.entries({ url, events, enabled }).flatMap(([name, value]) =>
            value === undefined ? [] : [name],
          ),
        },
      });
      return toWebhook(row);
    });
  }

  /** The old secret stops at once. */
  async newSecret(auth: Auth, id: string, client: ClientInfo): Promise<CreatedWebhook> {
    const secret = newWebhookSecret();
    return this.db.run(async (tx) => {
      const row = await this.saveSecret(tx, id, secret);
      if (!row) throw notFound();
      await this.audit.record(tx, client, {
        action: 'webhook.updated',
        actor: actor(auth),
        target: { id, name: new URL(row.url).host },
        details: { fields: ['secret'] },
      });
      return { webhook: toWebhook(row), secret };
    });
  }

  async delete(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const [row] = await tx.delete(webhooks).where(eq(webhooks.id, id)).returning();
      if (!row) throw notFound();
      await this.audit.record(tx, client, {
        action: 'webhook.deleted',
        actor: actor(auth),
        target: { id, name: new URL(row.url).host },
      });
    });
  }

  // --- What went out ------------------------------------------------------------------

  async deliveries(id: string, { cursor, limit }: DeliveryListQuery): Promise<DeliveryList> {
    const rows = await this.db.run(async (tx) => {
      await this.require(tx, id);
      return tx
        .select()
        .from(webhookDeliveries)
        .where(
          and(
            eq(webhookDeliveries.webhookId, id),
            cursor ? lt(webhookDeliveries.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(webhookDeliveries.id))
        .limit(limit + 1);
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => ({
        id: row.id,
        type: row.type,
        status: row.status,
        attempts: row.attempts,
        answer: row.answer,
        createdAt: row.createdAt.toISOString(),
        nextTryAt: row.status === 'queued' ? row.nextTryAt.toISOString() : null,
      })),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async test(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      await this.require(tx, id, true);
      await tx
        .insert(webhookDeliveries)
        .values({ tenantId: currentTenant().id, webhookId: id, type: 'test', data: {} });
      await this.jobs.add(tx, 'webhooks.deliver', { webhookId: id });
    });
  }

  async sendAgain(id: string, deliveryId: string): Promise<void> {
    await this.db.run(async (tx) => {
      await this.require(tx, id, true);
      const again = await tx
        .update(webhookDeliveries)
        .set({ status: 'queued', attempts: 0, nextTryAt: new Date() })
        .where(and(eq(webhookDeliveries.id, deliveryId), eq(webhookDeliveries.webhookId, id)))
        .returning({ id: webhookDeliveries.id });
      if (again.length === 0) throw notFound();
      await this.jobs.add(tx, 'webhooks.deliver', { webhookId: id });
    });
  }

  private async require(tx: TenantTransaction, id: string, enabled = false): Promise<void> {
    const [row] = await tx
      .select({ enabled: webhooks.enabled })
      .from(webhooks)
      .where(eq(webhooks.id, id));
    if (!row) throw notFound();
    if (enabled && !row.enabled) {
      throw new ProblemException(409, 'webhook_off', 'Turn this webhook on first');
    }
  }

  private async saveSecret(tx: TenantTransaction, id: string, secret: string) {
    const [row] = await tx
      .update(webhooks)
      .set({ secret: seal(Buffer.from(secret), this.config.APP_KEY, secretContext(id)) })
      .where(eq(webhooks.id, id))
      .returning();
    return row;
  }

  private checkUrl(url: string): void {
    if (!mayCall(new URL(url), this.config.PRIVATE_WEBHOOKS)) {
      throw new ProblemException(
        422,
        'address_not_public',
        'Use an address on the internet that starts with https://',
      );
    }
  }
}

const notFound = () =>
  new ProblemException(404, 'webhook_not_found', 'This webhook does not exist');

const toWebhook = (row: WebhookRow): Webhook => ({
  id: row.id,
  url: row.url,
  events: row.events,
  enabled: row.enabled,
  stopReason: row.stopReason,
  failingSince: row.failingSince?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { EventType } from '@coderog/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { integrations, webhookDeliveries, webhooks } from '../../database/schema.js';
import { JobQueue } from '../jobs/index.js';
import { currentTenant, type TenantTransaction } from '../tenancy/index.js';

/** Ids and short facts. Never names, contacts, marks or amounts: those stay behind the API. */
export type EventData = Record<string, string | null>;

/**
 * Tells other systems and plugins what happened. It writes in the caller's transaction, so nothing
 * is announced that did not happen, and nothing that happened is forgotten.
 */
@Injectable()
export class Events {
  /** Which plugins want to hear about what. Filled once, when the application starts. */
  private readonly listeners = new Map<string, ReadonlySet<string>>();

  constructor(@Inject(JobQueue) private readonly jobs: JobQueue) {}

  /** For the integrations module: this plugin wants these events, where it is turned on. */
  listen(pluginKey: string, types: readonly string[]): void {
    this.listeners.set(pluginKey, new Set(types));
  }

  async emit(tx: TenantTransaction, type: EventType, items: EventData[]): Promise<void> {
    if (items.length === 0) return;
    const wanted = await tx
      .select({ id: webhooks.id })
      .from(webhooks)
      .where(and(eq(webhooks.enabled, true), sql`${type} = ANY (${webhooks.events})`));
    for (const { id: webhookId } of wanted) {
      await tx
        .insert(webhookDeliveries)
        .values(items.map((data) => ({ tenantId: currentTenant().id, webhookId, type, data })));
      await this.jobs.add(tx, 'webhooks.deliver', { webhookId }, { canWait: true });
    }

    const plugins = [...this.listeners].filter(([, types]) => types.has(type)).map(([key]) => key);
    if (plugins.length === 0) return;
    const on = await tx
      .select({ key: integrations.key })
      .from(integrations)
      .where(and(eq(integrations.enabled, true), inArray(integrations.key, plugins)));
    for (const { key } of on) {
      for (const data of items) {
        await this.jobs.add(
          tx,
          'plugins.event',
          { key, id: randomUUID(), type, data },
          { canWait: true },
        );
      }
    }
  }
}

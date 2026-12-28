import { Inject, Injectable } from '@nestjs/common';
import type {
  Feature,
  Plan,
  PlanInput,
  PlanList,
  Subscription,
  subscriptionInputSchema,
} from '@coderog/contracts';
import { asc, desc, eq, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { planPayments, plans, tenants } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import { translateConflicts } from '../identity/index.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { PlatformAuth } from './platform-auth.js';
import { actor } from './platform-auth.service.js';
import { PlatformDb, type PlatformTransaction } from './platform-db.js';

const CONFLICTS = {
  plans_name_key: ['plan_exists', 'There is already a plan with this name'],
  tenants_plan_id_fkey: ['plan_in_use', 'Organizations use this plan'],
  platform_settings_default_plan_id_fkey: ['plan_in_use', 'New organizations get this plan'],
} satisfies Record<string, [string, string]>;

/** Plans, and which organization has which one until when. Renewals are written down by hand. */
@Injectable()
export class SubscriptionsService {
  constructor(
    @Inject(PlatformDb) private readonly db: PlatformDb,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  async list(): Promise<PlanList> {
    const rows = await this.db.run((tx) => this.query(tx).orderBy(asc(plans.price), asc(plans.id)));
    return { items: rows.map(toPlan) };
  }

  async create(auth: PlatformAuth, input: PlanInput, client: ClientInfo): Promise<Plan> {
    return translateConflicts(
      this.db.run(async (tx) => {
        const [row] = await tx.insert(plans).values(input).returning();
        await this.record(tx, auth, client, 'plan.created', row!);
        return this.read(tx, row!.id);
      }),
      CONFLICTS,
    );
  }

  /** Counts at once for every organization with this plan. What they already have stays. */
  async update(
    auth: PlatformAuth,
    id: string,
    input: PlanInput,
    client: ClientInfo,
  ): Promise<Plan> {
    return translateConflicts(
      this.db.run(async (tx) => {
        const [row] = await tx.update(plans).set(input).where(eq(plans.id, id)).returning();
        if (!row) throw planNotFound();
        await this.record(tx, auth, client, 'plan.updated', row);
        return this.read(tx, id);
      }),
      CONFLICTS,
    );
  }

  async delete(auth: PlatformAuth, id: string, client: ClientInfo): Promise<void> {
    await translateConflicts(
      this.db.run(async (tx) => {
        const [row] = await tx.delete(plans).where(eq(plans.id, id)).returning();
        if (!row) throw planNotFound();
        await this.record(tx, auth, client, 'plan.deleted', row);
      }),
      CONFLICTS,
    );
  }

  subscription(organizationId: string): Promise<Subscription> {
    return this.db.run((tx) => this.readSubscription(tx, organizationId));
  }

  async change(
    auth: PlatformAuth,
    organizationId: string,
    { planId, paidUntil, payment }: z.output<typeof subscriptionInputSchema>,
    client: ClientInfo,
  ): Promise<Subscription> {
    return this.db.run(async (tx) => {
      const [organization] = await tx
        .select()
        .from(tenants)
        .where(eq(tenants.id, organizationId))
        .for('update');
      if (!organization) throw organizationNotFound();
      const [plan] = planId ? await tx.select().from(plans).where(eq(plans.id, planId)) : [];
      if (planId && !plan) throw planNotFound();
      const until = plan ? paidUntil : null;
      await tx
        .update(tenants)
        .set({ planId, paidUntil: until, updatedAt: new Date() })
        .where(eq(tenants.id, organizationId));
      if (payment) {
        await tx.insert(planPayments).values({
          orgId: organizationId,
          planName: plan?.name ?? '',
          paidUntil: until,
          ...payment,
        });
      }
      await this.audit.record(tx, client, {
        action: 'subscription.changed',
        actor: actor(auth),
        target: { id: organizationId, name: organization.name },
        details: { plan: plan?.name ?? null, paidUntil: until, paid: payment?.amount ?? null },
      });
      return this.readSubscription(tx, organizationId);
    });
  }

  private query(tx: PlatformTransaction) {
    return tx
      .select({
        row: plans,
        organizations: sql<number>`(SELECT count(*)::int FROM ${tenants}
          WHERE ${tenants.planId} = ${plans}.id)`,
      })
      .from(plans);
  }

  private async read(tx: PlatformTransaction, id: string): Promise<Plan> {
    const [found] = await this.query(tx).where(eq(plans.id, id));
    return toPlan(found!);
  }

  private async readSubscription(tx: PlatformTransaction, id: string): Promise<Subscription> {
    const [found] = await tx
      .select({ organization: tenants, plan: plans })
      .from(tenants)
      .leftJoin(plans, eq(plans.id, tenants.planId))
      .where(eq(tenants.id, id));
    if (!found) throw organizationNotFound();
    const history = await tx
      .select()
      .from(planPayments)
      .where(eq(planPayments.orgId, id))
      .orderBy(desc(planPayments.id))
      .limit(50);
    const usage = await tx.execute<{ mb: number }>(
      sql`SELECT ceil(storage_bytes / 1048576.0)::int AS mb FROM tenant_usage(${id})`,
    );
    return {
      planId: found.organization.planId,
      planName: found.plan?.name ?? null,
      paidUntil: found.organization.paidUntil,
      maxPeople: found.plan?.maxPeople ?? null,
      maxStorageMb: found.plan?.maxStorageMb ?? null,
      storageMb: usage.rows[0]!.mb,
      payments: history.map((payment) => ({
        id: payment.id,
        planName: payment.planName,
        paidUntil: payment.paidUntil,
        amount: payment.amount,
        currency: payment.currency,
        reference: payment.reference,
        createdAt: payment.createdAt.toISOString(),
      })),
    };
  }

  private record(
    tx: PlatformTransaction,
    auth: PlatformAuth,
    client: ClientInfo,
    action: 'plan.created' | 'plan.updated' | 'plan.deleted',
    { id, name }: { id: string; name: string },
  ): Promise<void> {
    return this.audit.record(tx, client, { action, actor: actor(auth), target: { id, name } });
  }
}

const toPlan = ({
  row,
  organizations,
}: {
  row: typeof plans.$inferSelect;
  organizations: number;
}): Plan => ({ ...row, features: row.features as Feature[], organizations });

export const planNotFound = () =>
  new ProblemException(404, 'plan_not_found', 'This plan does not exist');
const organizationNotFound = () =>
  new ProblemException(404, 'organization_not_found', 'This organization does not exist');

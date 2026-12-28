import { Injectable } from '@nestjs/common';
import { type Feature, FEATURES, type PlanUsage } from '@coderog/contracts';
import { ne, sql } from 'drizzle-orm';
import { files, users } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import { currentTenant, type TenantTransaction } from '../tenancy/index.js';

export interface CurrentPlan {
  /** Null: no plan, so everything is allowed. */
  name: string | null;
  maxPeople: number | null;
  maxStorageMb: number | null;
  missingFeatures: Feature[];
  paidUntil: string | null;
  state: PlanUsage['state'];
  stopsOn: string | null;
}

/**
 * What the platform allows this organization. Limits stop new things only: whatever is already there
 * stays, and students can always go on.
 */
@Injectable()
export class PlanReader {
  async read(tx: TenantTransaction): Promise<CurrentPlan> {
    const { rows } = await tx.execute<{
      name: string | null;
      max_people: number | null;
      max_storage_mb: number | null;
      features: string[] | null;
      paid_until: string | null;
      state: CurrentPlan['state'];
      stops_on: string | null;
    }>(sql`SELECT name, max_people, max_storage_mb, features, paid_until::text,
        (paid_until + grace_days + 1)::text AS stops_on,
        CASE WHEN current_date > paid_until + grace_days THEN 'stopped'
             WHEN current_date > paid_until THEN 'late' ELSE 'active' END AS state
      FROM current_tenant_plan()`);
    const row = rows[0];
    if (!row?.name) return UNLIMITED;
    return {
      name: row.name,
      maxPeople: row.max_people,
      maxStorageMb: row.max_storage_mb,
      missingFeatures: FEATURES.filter((feature) => !row.features?.includes(feature)),
      paidUntil: row.paid_until,
      state: row.state,
      stopsOn: row.state === 'late' ? row.stops_on : null,
    };
  }

  async usage(tx: TenantTransaction): Promise<PlanUsage> {
    const [people] = await tx.select({ total: countPeople }).from(users).where(countsAsPerson);
    const [space] = await tx
      .select({ mb: sql<number>`ceil(coalesce(sum(${files.size}), 0) / 1048576.0)::int` })
      .from(files);
    return { ...(await this.read(tx)), people: people!.total, storageMb: space!.mb };
  }

  /** Before anything new is added. */
  async requireActive(tx: TenantTransaction): Promise<CurrentPlan> {
    const plan = await this.read(tx);
    if (plan.state === 'stopped') {
      throw new ProblemException(
        403,
        'plan_expired',
        'The plan of this organization has ended. Nothing new can be added',
      );
    }
    return plan;
  }

  async requireFeature(tx: TenantTransaction, feature: Feature): Promise<void> {
    const plan = await this.requireActive(tx);
    if (plan.missingFeatures.includes(feature)) {
      throw new ProblemException(
        403,
        'feature_not_in_plan',
        'The plan of this organization does not include this',
      );
    }
  }

  /** Call it in the transaction that adds the person. */
  async requireRoomForPerson(tx: TenantTransaction): Promise<void> {
    const { maxPeople } = await this.requireActive(tx);
    if (maxPeople === null) return;
    // New people of one organization wait here for each other, so together they cannot pass the limit.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${currentTenant().id}, 7))`);
    const [people] = await tx.select({ total: countPeople }).from(users).where(countsAsPerson);
    if (people!.total >= maxPeople) {
      throw new ProblemException(
        409,
        'people_limit',
        'The plan of this organization has no room for more people',
      );
    }
  }
}

const countPeople = sql<number>`count(*)::int`;
/** Accounts that are turned off are free. */
const countsAsPerson = ne(users.status, 'disabled');

const UNLIMITED: CurrentPlan = {
  name: null,
  maxPeople: null,
  maxStorageMb: null,
  missingFeatures: [],
  paidUntil: null,
  state: 'active',
  stopsOn: null,
};

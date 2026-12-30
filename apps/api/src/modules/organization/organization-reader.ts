import { Injectable } from '@nestjs/common';
import { asc, sql } from 'drizzle-orm';
import { orgUnits, tenantSettings } from '../../database/schema.js';
import type { TenantTransaction } from '../tenancy/index.js';

export interface OrgUnitSummary {
  id: string;
  parentId: string | null;
  name: string;
  kind: string;
}

/** What other modules may know about the organization. */
@Injectable()
export class OrganizationReader {
  units(tx: TenantTransaction): Promise<OrgUnitSummary[]> {
    return tx
      .select({
        id: orgUnits.id,
        parentId: orgUnits.parentId,
        name: orgUnits.name,
        kind: orgUnits.kind,
      })
      .from(orgUnits)
      .orderBy(asc(orgUnits.name), asc(orgUnits.id));
  }

  /** The same setting, for use inside another query. */
  readonly staffTwoFactorRequired = sql<boolean>`(SELECT ${tenantSettings.staffTwoFactorRequired}
    FROM ${tenantSettings})`;

  /** The date in the organization, for use inside another query. */
  readonly today = sql<string>`(SELECT (now() AT TIME ZONE ${tenantSettings.timeZone})::date
    FROM ${tenantSettings})`;

  async security(tx: TenantTransaction): Promise<{ staffTwoFactorRequired: boolean }> {
    const [row] = await tx
      .select({ staffTwoFactorRequired: tenantSettings.staffTwoFactorRequired })
      .from(tenantSettings);
    if (!row) throw new Error('This tenant has no settings row');
    return row;
  }

  /** The time zone of a place: its own, or that of the nearest place above it that has one. */
  async timeZone(tx: TenantTransaction, orgUnitId: string | null): Promise<string> {
    const [settings] = await tx.select({ timeZone: tenantSettings.timeZone }).from(tenantSettings);
    const units = await tx
      .select({ id: orgUnits.id, parentId: orgUnits.parentId, timeZone: orgUnits.timeZone })
      .from(orgUnits);
    let unit = units.find(({ id }) => id === orgUnitId);
    while (unit && !unit.timeZone) unit = units.find(({ id }) => id === unit?.parentId);
    return unit?.timeZone ?? settings?.timeZone ?? 'UTC';
  }

  async defaultLocale(tx: TenantTransaction): Promise<string> {
    const [row] = await tx.select({ locale: tenantSettings.defaultLocale }).from(tenantSettings);
    return row?.locale ?? 'en';
  }

  async updateSecurity(
    tx: TenantTransaction,
    value: { staffTwoFactorRequired: boolean },
  ): Promise<void> {
    await tx.update(tenantSettings).set({ ...value, updatedAt: new Date() });
  }
}

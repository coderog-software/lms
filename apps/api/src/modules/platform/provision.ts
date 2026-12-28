import type { Locale, TenantType } from '@coderog/contracts';
import { eq, sql } from 'drizzle-orm';
import {
  orgUnits,
  roleAssignments,
  tenants,
  tenantSettings,
  users,
} from '../../database/schema.js';
import type { PlatformTransaction } from './platform-db.js';

export interface NewTenant {
  slug: string;
  name: string;
  type: TenantType;
  defaultLocale: Locale;
  enabledLocales: Locale[];
  timeZone: string;
  currency: string;
  primaryColor?: string;
  cellId?: string;
  /** Defaults to one branch with the tenant's own name, which a solo tutor never sees. */
  units?: NewOrgUnit[];
  /** Without a password the owner still needs a one-time link. */
  owner?: { displayName: string; email: string; locale: Locale; passwordHash: string | null };
}

export interface NewOrgUnit {
  kind: 'country' | 'region' | 'branch';
  name: string;
  countryCode?: string;
  timeZone?: string;
  currency?: string;
  children?: NewOrgUnit[];
}

/** Creates a tenant with its settings, branches and owner. Returns null if the address is taken. */
export async function provisionTenant(
  tx: PlatformTransaction,
  input: NewTenant,
): Promise<{ tenantId: string; ownerId: string | null } | null> {
  const [tenant] = await tx
    .insert(tenants)
    .values({
      cellId: input.cellId ?? 'main',
      slug: input.slug,
      name: input.name,
      type: input.type,
    })
    .onConflictDoNothing({ target: tenants.slug })
    .returning({ id: tenants.id });
  if (!tenant) return null;
  const tenantId = tenant.id;

  // Row-level security applies to every role, so the tenant must be set here as well.
  await setTenant(tx, tenantId);
  await tx.insert(tenantSettings).values({
    tenantId,
    defaultLocale: input.defaultLocale,
    enabledLocales: [...new Set([input.defaultLocale, ...input.enabledLocales])],
    timeZone: input.timeZone,
    currency: input.currency,
    primaryColor: input.primaryColor ?? '#1d4ed8',
    staffTwoFactorRequired: false,
  });
  await addUnits(tx, tenantId, null, input.units ?? [{ kind: 'branch', name: input.name }]);

  let ownerId: string | null = null;
  if (input.owner) {
    const { passwordHash, ...person } = input.owner;
    const [owner] = await tx
      .insert(users)
      .values({ ...person, tenantId, passwordHash, status: passwordHash ? 'active' : 'invited' })
      .returning({ id: users.id });
    ownerId = owner!.id;
    await tx.insert(roleAssignments).values({ tenantId, userId: ownerId, preset: 'owner' });
  }
  return { tenantId, ownerId };
}

export async function setTenant(tx: PlatformTransaction, tenantId: string): Promise<void> {
  await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
}

async function addUnits(
  tx: PlatformTransaction,
  tenantId: string,
  parentId: string | null,
  units: NewOrgUnit[],
): Promise<void> {
  for (const { children, ...unit } of units) {
    const [created] = await tx
      .insert(orgUnits)
      .values({ ...unit, tenantId, parentId })
      .returning({ id: orgUnits.id });
    await addUnits(tx, tenantId, created!.id, children ?? []);
  }
}

export async function slugIsFree(tx: PlatformTransaction, slug: string): Promise<boolean> {
  const rows = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug));
  return rows.length === 0;
}

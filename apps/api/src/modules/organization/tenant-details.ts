import type { TenantType } from '@coderog/contracts';
import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '../tenancy/index.js';

/** The name and type as they are now. `currentTenant()` can be half a minute behind. */
export async function tenantDetails(
  tx: TenantTransaction,
): Promise<{ name: string; type: TenantType }> {
  const { rows } = await tx.execute<{ name: string; type: TenantType }>(
    sql`SELECT name, type FROM current_tenant_details()`,
  );
  const [details] = rows;
  if (!details) throw new Error('This tenant does not exist');
  return details;
}

/** When the organization will be deleted, or null. */
export async function plannedDeletion(tx: TenantTransaction): Promise<string | null> {
  const { rows } = await tx.execute<{ at: Date | string | null }>(
    sql`SELECT current_tenant_deletion() AS at`,
  );
  const at = rows[0]?.at;
  return at ? new Date(at).toISOString() : null;
}

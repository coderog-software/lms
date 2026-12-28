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

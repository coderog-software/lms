import { AsyncLocalStorage } from 'node:async_hooks';
import type { TenantType } from '@coderog/contracts';

export interface Tenant {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly type: TenantType;
  readonly status: 'active' | 'suspended';
  readonly cellId: string;
  /** The custom domain that it prefers. Null: the address under the platform's domain. */
  readonly host: string | null;
}

interface Scope {
  readonly tenant: Tenant;
  readonly stats: QueryStats;
}

export interface QueryStats {
  queries: number;
}

const storage = new AsyncLocalStorage<Scope>();

/** Runs work for one tenant. Requests use this automatically; jobs call it. */
export function runAsTenant<T>(
  tenant: Tenant,
  work: () => T,
  stats: QueryStats = { queries: 0 },
): T {
  return storage.run({ tenant, stats }, work);
}

/** The current tenant. Throws when there is none, so a mistake fails closed. */
export function currentTenant(): Tenant {
  const scope = storage.getStore();
  if (!scope) throw new Error('No tenant is set for this work. Wrap it in runAsTenant().');
  return scope.tenant;
}

export function countQuery(): void {
  const scope = storage.getStore();
  if (scope) scope.stats.queries += 1;
}

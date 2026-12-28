import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ProblemException } from '../../http/problem.js';
import { runAsTenant, type QueryStats, type Tenant } from './tenant-context.js';
import type { TenantResolver } from './tenant-resolver.js';

declare module 'fastify' {
  interface FastifyRequest {
    tenant: Tenant | null;
    queryStats: QueryStats | null;
  }
}

/** Server-to-server paths that belong to no tenant. */
const isTenantFree = (url: string) => /^\/(health|internal)\//.test(url);

/**
 * Attaches a tenant to every request before any controller runs. Unknown,
 * suspended and misplaced tenants stop here.
 */
export function registerTenantHooks(
  app: FastifyInstance,
  resolver: TenantResolver,
  cellId: string,
): void {
  app.decorateRequest('tenant', null);
  app.decorateRequest('queryStats', null);

  app.addHook('onRequest', async (request: FastifyRequest) => {
    if (isTenantFree(request.url)) return;
    const tenant = await resolver.resolve(request.headers.host);
    if (!tenant) throw new ProblemException(404, 'tenant_not_found', 'No site uses this address');
    if (tenant.status !== 'active') {
      throw new ProblemException(403, 'tenant_suspended', 'This site is not available');
    }
    if (tenant.cellId !== cellId) {
      throw new ProblemException(421, 'wrong_cell', 'This site is served from another location');
    }
    request.tenant = tenant;
    request.queryStats = { queries: 0 };
  });

  // Enter the tenant scope after the body is read: parsing it can lose async context.
  app.addHook('preValidation', (request, _reply, done) => {
    if (request.tenant && request.queryStats) {
      runAsTenant(request.tenant, done, request.queryStats);
    } else {
      done();
    }
  });
}

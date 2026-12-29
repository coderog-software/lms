import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ProblemException } from '../../http/problem.js';
import { requestPath } from '../../http/request-path.js';
import { runAsTenant, type QueryStats, type Tenant } from './tenant-context.js';
import type { TenantResolver } from './tenant-resolver.js';

declare module 'fastify' {
  interface FastifyRequest {
    tenant: Tenant | null;
    queryStats: QueryStats | null;
    /** The platform's own site, which belongs to no tenant. */
    isPlatform: boolean;
    /** Why a page has no site to show. */
    unavailable: 'tenant_not_found' | 'tenant_suspended' | null;
  }
}

/** Paths that are the same for everyone: checks, and the interface's own scripts and styles. */
const isTenantFree = (url: string) => /^\/(health|internal|assets)\//.test(url);
/** Money that was on its way is still counted when the site is closed. */
const isPaymentNotice = (url: string) => /^\/api\/v1\/payments\/notify\//.test(url);
const isPlatformApi = (url: string) => /^\/api\/v1\/platform(\/|$)/.test(url);

/**
 * Attaches a tenant to every request before any controller runs. Unknown,
 * suspended and misplaced tenants stop here. The platform's address reaches only the platform's API.
 */
export function registerTenantHooks(
  app: FastifyInstance,
  resolver: TenantResolver,
  cellId: string,
): void {
  app.decorateRequest('tenant', null);
  app.decorateRequest('queryStats', null);

  app.decorateRequest('isPlatform', false);
  app.decorateRequest('unavailable', null);

  app.addHook('onRequest', async (request: FastifyRequest) => {
    const url = requestPath(request);
    if (isTenantFree(url)) return;
    const { host } = request.headers;
    const notFound = () => new ProblemException(404, 'not_found', 'Not found');

    if (resolver.isPlatform(host)) {
      if (/^\/api\/v1(\/|$)/.test(url) && !isPlatformApi(url)) throw notFound();
      request.isPlatform = true;
      return;
    }
    const tenant = await resolver.resolve(host);
    const unavailable = !tenant
      ? 'tenant_not_found'
      : tenant.status === 'active' || isPaymentNotice(url)
        ? null
        : 'tenant_suspended';
    if (unavailable) {
      // People get a page that explains it. Everything else gets an error here.
      if (request.method === 'GET' && !/^\/api(\/|$)/.test(url)) {
        request.unavailable = unavailable;
        return;
      }
      throw unavailable === 'tenant_not_found'
        ? new ProblemException(404, unavailable, 'No site uses this address')
        : new ProblemException(403, unavailable, 'This site is not available');
    }
    if (tenant?.cellId !== cellId) {
      throw new ProblemException(421, 'wrong_cell', 'This site is served from another location');
    }
    if (isPlatformApi(url)) throw notFound();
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

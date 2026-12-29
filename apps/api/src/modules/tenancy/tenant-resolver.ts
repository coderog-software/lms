import { Inject, Injectable } from '@nestjs/common';
import { LRUCache } from 'lru-cache';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { DatabasePool } from '../../database/database.module.js';
import { normalizeHost } from './host.js';
import type { Tenant } from './tenant-context.js';

/** How long another server may keep serving a tenant after it is changed or suspended. */
const FOUND_TTL_MS = 30_000;
const MISSING_TTL_MS = 5_000;

@Injectable()
export class TenantResolver {
  private readonly cache = new LRUCache<string, { tenant: Tenant | null }>({ max: 10_000 });

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DatabasePool) private readonly database: DatabasePool,
  ) {}

  /** Whether this is the platform's own address, where organizations sign up. */
  isPlatform(hostHeader: string | undefined): boolean {
    const { TENANCY_MODE, BASE_DOMAIN } = this.config;
    return TENANCY_MODE === 'multi' && normalizeHost(hostHeader) === BASE_DOMAIN;
  }

  /** Call after changing a tenant. Other servers notice within half a minute. */
  forget(tenantId: string): void {
    for (const [host, { tenant }] of this.cache.entries()) {
      if (tenant?.id === tenantId) this.cache.delete(host);
    }
  }

  /** Call after creating one: its address may be remembered as unknown for a few seconds. */
  forgetHost(host: string): void {
    this.cache.delete(host);
  }

  /** Finds the tenant for a Host header, or null when the address is unknown. */
  async resolve(hostHeader: string | undefined): Promise<Tenant | null> {
    const { TENANCY_MODE, BASE_DOMAIN, SINGLE_TENANT_SLUG } = this.config;
    const host =
      TENANCY_MODE === 'single'
        ? `${SINGLE_TENANT_SLUG}.${BASE_DOMAIN}`
        : normalizeHost(hostHeader);
    if (!host) return null;

    const cached = this.cache.get(host);
    if (cached) return cached.tenant;

    const { rows } = await this.database.pool.query<Tenant>(
      `SELECT id, slug, name, type, status, cell_id AS "cellId", host FROM resolve_tenant($1, $2)`,
      [host, BASE_DOMAIN],
    );
    const tenant = rows[0] ?? null;
    this.cache.set(host, { tenant }, { ttl: tenant ? FOUND_TTL_MS : MISSING_TTL_MS });
    return tenant;
  }

  /** Whether the web server may request an HTTPS certificate for this name. */
  async mayIssueCertificate(domain: string): Promise<boolean> {
    const host = normalizeHost(domain);
    if (!host) return false;
    if (this.config.TENANCY_MODE === 'single') return host === this.config.BASE_DOMAIN;
    if (this.isPlatform(host)) return true;
    const tenant = await this.resolve(host);
    return tenant?.status === 'active' && tenant.cellId === this.config.CELL_ID;
  }
}

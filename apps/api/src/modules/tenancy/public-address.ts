import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { normalizeHost } from './host.js';
import { currentTenant } from './tenant-context.js';

type AddressConfig = Pick<AppConfig, 'TENANCY_MODE' | 'PUBLIC_URL' | 'BASE_DOMAIN'>;

/** A link to a tenant's site. `host` is one of its verified addresses, or null for the default. */
export function siteUrl(
  config: AddressConfig,
  slug: string,
  host: string | null,
  path: string,
): string {
  const url = new URL(path, config.PUBLIC_URL);
  if (config.TENANCY_MODE === 'multi') url.hostname = host ?? `${slug}.${config.BASE_DOMAIN}`;
  return url.href;
}

/** Builds links to the current tenant's site. */
@Injectable()
export class PublicAddress {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /**
   * The address a person is using, if a link may be built from it. In single mode any host name
   * reaches the site, so a sender could choose it and receive someone's reset link. Only
   * PUBLIC_URL is used there.
   */
  trustedHost(hostHeader: string | undefined): string | null {
    return this.config.TENANCY_MODE === 'multi' ? normalizeHost(hostHeader) : null;
  }

  url(path: string, trustedHost: string | null): string {
    const { slug, host } = currentTenant();
    return siteUrl(this.config, slug, trustedHost ?? host, path);
  }
}

import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { tenantDomains } from '../database/schema.js';
import { type NewTenant as Provisioned, provisionTenant } from '../modules/platform/index.js';

export type NewTenant = Provisioned & {
  /** Marked as verified, so check who owns it first. */
  domain?: string | undefined;
};

/** Creates a tenant with its settings and branches. Returns false if it exists and that is allowed. */
export async function createTenant(
  client: pg.Client,
  { domain, ...input }: NewTenant,
  allowExisting = false,
): Promise<boolean> {
  return drizzle(client).transaction(async (tx) => {
    const created = await provisionTenant(tx, input);
    if (!created) {
      if (!allowExisting) throw new Error(`A tenant called ${input.slug} already exists`);
      return false;
    }
    if (domain) {
      await tx
        .insert(tenantDomains)
        .values({ hostname: domain, tenantId: created.tenantId, verifiedAt: new Date() });
    }
    return true;
  });
}

export const DEMO_TENANTS: NewTenant[] = [
  {
    slug: 'nimali',
    name: 'Nimali Maths Classes',
    type: 'individual_tutor',
    defaultLocale: 'en',
    enabledLocales: ['en', 'si', 'ta'],
    timeZone: 'Asia/Colombo',
    currency: 'LKR',
    primaryColor: '#0f766e',
  },
  {
    slug: 'brightpath',
    name: 'BrightPath International',
    type: 'international_network',
    defaultLocale: 'en',
    enabledLocales: ['en', 'ar', 'si'],
    timeZone: 'Asia/Colombo',
    currency: 'LKR',
    primaryColor: '#7c3aed',
    units: [
      {
        kind: 'country',
        name: 'Sri Lanka',
        countryCode: 'LK',
        children: [
          { kind: 'branch', name: 'Colombo' },
          { kind: 'branch', name: 'Kandy' },
        ],
      },
      {
        kind: 'country',
        name: 'Australia',
        countryCode: 'AU',
        currency: 'AUD',
        children: [{ kind: 'branch', name: 'Melbourne', timeZone: 'Australia/Melbourne' }],
      },
      {
        kind: 'country',
        name: 'United Kingdom',
        countryCode: 'GB',
        currency: 'GBP',
        timeZone: 'Europe/London',
        children: [{ kind: 'branch', name: 'London' }],
      },
    ],
  },
];

export async function seedDemo(client: pg.Client): Promise<void> {
  for (const tenant of DEMO_TENANTS) await createTenant(client, tenant, true);
}

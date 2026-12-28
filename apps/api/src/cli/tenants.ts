import type { Locale, TenantType } from '@coderog/contracts';
import type pg from 'pg';

export interface NewTenant {
  slug: string;
  name: string;
  type: TenantType;
  defaultLocale: Locale;
  enabledLocales: Locale[];
  timeZone: string;
  currency: string;
  primaryColor: string;
  domain?: string | undefined;
  /** Defaults to one branch with the tenant's own name, which a solo tutor never sees. */
  units?: OrgUnit[];
}

interface OrgUnit {
  kind: 'country' | 'region' | 'branch';
  name: string;
  countryCode?: string;
  timeZone?: string;
  currency?: string;
  children?: OrgUnit[];
}

/** Creates a tenant with its settings and branches. Returns false if it exists and that is allowed. */
export async function createTenant(
  client: pg.Client,
  input: NewTenant,
  allowExisting = false,
): Promise<boolean> {
  await client.query('BEGIN');
  try {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO tenants (cell_id, slug, name, type) VALUES ('main', $1, $2, $3)
       ON CONFLICT (slug) DO NOTHING RETURNING id`,
      [input.slug, input.name, input.type],
    );
    const tenantId = rows[0]?.id;
    if (!tenantId) {
      if (!allowExisting) throw new Error(`A tenant called ${input.slug} already exists`);
      await client.query('ROLLBACK');
      return false;
    }

    // Row-level security applies to the owner too, so the tenant must be set here as well.
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    await client.query(
      `INSERT INTO tenant_settings
         (tenant_id, default_locale, enabled_locales, time_zone, currency, primary_color)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        tenantId,
        input.defaultLocale,
        [...new Set([input.defaultLocale, ...input.enabledLocales])],
        input.timeZone,
        input.currency,
        input.primaryColor,
      ],
    );
    if (input.domain) {
      await client.query(
        'INSERT INTO tenant_domains (hostname, tenant_id, verified_at) VALUES ($1, $2, now())',
        [input.domain, tenantId],
      );
    }
    await addUnits(client, tenantId, null, input.units ?? [{ kind: 'branch', name: input.name }]);
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function addUnits(
  client: pg.Client,
  tenantId: string,
  parentId: string | null,
  units: OrgUnit[],
): Promise<void> {
  for (const unit of units) {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO org_units (tenant_id, parent_id, kind, name, country_code, time_zone, currency)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        tenantId,
        parentId,
        unit.kind,
        unit.name,
        unit.countryCode ?? null,
        unit.timeZone ?? null,
        unit.currency ?? null,
      ],
    );
    await addUnits(client, tenantId, rows[0]?.id ?? null, unit.children ?? []);
  }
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

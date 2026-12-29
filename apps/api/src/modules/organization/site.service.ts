import { Inject, Injectable } from '@nestjs/common';
import { siteSchema, type Branch, type Site } from '@coderog/contracts';
import { asc } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { orgUnits, tenantSettings } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import { Mailer } from '../mail/index.js';
import { TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { tenantDetails } from './tenant-details.js';

@Injectable()
export class SiteService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async getSite(): Promise<Site> {
    const [{ name, type }, settings] = await this.db.run(async (tx) => [
      await tenantDetails(tx),
      await this.settings(tx),
    ]);
    return siteSchema.parse({
      name,
      type,
      branding: { primaryColor: settings.primaryColor, logoUrl: settings.logoUrl },
      defaultLocale: settings.defaultLocale,
      enabledLocales: settings.enabledLocales,
      timeZone: settings.timeZone,
      currency: settings.currency,
      emailEnabled: this.mailer.enabled,
      ownDomains: this.config.TENANCY_MODE === 'multi',
    });
  }

  async listBranches(): Promise<Branch[]> {
    return this.db.run((tx) => this.branches(tx));
  }

  async getBranch(id: string): Promise<Branch> {
    const [branch] = await this.db.run((tx) => this.branches(tx, id));
    if (!branch) throw new ProblemException(404, 'branch_not_found', 'This branch does not exist');
    return branch;
  }

  private async settings(tx: TenantTransaction) {
    // Row-level security leaves only the current tenant's row visible.
    const [settings] = await tx.select().from(tenantSettings).limit(1);
    if (!settings) throw new Error('This tenant has no settings row');
    return settings;
  }

  /** Branches with time zone, currency and country inherited from the nearest parent that sets them. */
  private async branches(tx: TenantTransaction, id?: string): Promise<Branch[]> {
    const settings = await this.settings(tx);
    const units = await tx.select().from(orgUnits).orderBy(asc(orgUnits.name), asc(orgUnits.id));
    const byId = new Map(units.map((unit) => [unit.id, unit]));

    const inherited = (unitId: string, key: 'timeZone' | 'currency' | 'countryCode') => {
      const seen = new Set<string>();
      let unit = byId.get(unitId);
      while (unit && !seen.has(unit.id)) {
        if (unit[key]) return unit[key];
        seen.add(unit.id);
        unit = unit.parentId ? byId.get(unit.parentId) : undefined;
      }
      return null;
    };

    return units
      .filter((unit) => unit.kind === 'branch' && (id === undefined || unit.id === id))
      .map((unit) => ({
        id: unit.id,
        name: unit.name,
        countryCode: inherited(unit.id, 'countryCode'),
        timeZone: inherited(unit.id, 'timeZone') ?? settings.timeZone,
        currency: inherited(unit.id, 'currency') ?? settings.currency,
      }));
  }
}

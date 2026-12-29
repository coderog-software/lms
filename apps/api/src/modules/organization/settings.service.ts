import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  LOGO_MAX_BYTES,
  type OrganizationSettings,
  type OrgUnit,
  type OrgUnitInput,
  type OrgUnitList,
  type Overview,
} from '@coderog/contracts';
import { asc, count, eq, sql } from 'drizzle-orm';
import { courses, orgUnits, tenantLogos, tenantSettings, users } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import {
  currentTenant,
  TenantDb,
  TenantResolver,
  type TenantTransaction,
} from '../tenancy/index.js';
import { detectImageType } from './image-type.js';
import { plannedDeletion, tenantDetails } from './tenant-details.js';

/** What owners and administrators change about their organization. */
@Injectable()
export class SettingsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(TenantResolver) private readonly resolver: TenantResolver,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  get(): Promise<OrganizationSettings> {
    return this.db.run((tx) => this.read(tx));
  }

  async update(
    auth: Auth,
    input: OrganizationSettings,
    client: ClientInfo,
  ): Promise<OrganizationSettings> {
    const { name, type, ...settings } = input;
    const result = await this.db.run(async (tx) => {
      await tx.select().from(tenantSettings).for('update');
      const before = await this.read(tx);
      await tx.execute(sql`SELECT update_current_tenant(${name}, ${type})`);
      await tx.update(tenantSettings).set({
        ...settings,
        enabledLocales: [...new Set(settings.enabledLocales)],
        updatedAt: new Date(),
      });
      const after = await this.read(tx);
      const fields = (Object.keys(after) as (keyof OrganizationSettings)[]).filter(
        (key) => String(after[key]) !== String(before[key]),
      );
      if (fields.length > 0) {
        await this.audit.record(tx, client, {
          action: 'organization.updated',
          actor: actor(auth),
          details: { fields },
        });
      }
      return after;
    });
    this.resolver.forget(currentTenant().id);
    return result;
  }

  async overview(): Promise<Overview> {
    return this.db.run(async (tx) => {
      const people = await tx
        .select({ status: users.status, total: count() })
        .from(users)
        .groupBy(users.status);
      const [branches] = await tx
        .select({ total: count() })
        .from(orgUnits)
        .where(eq(orgUnits.kind, 'branch'));
      const [opened] = await tx.select({ total: count() }).from(courses);
      const [settings] = await tx.select({ logoUrl: tenantSettings.logoUrl }).from(tenantSettings);
      const total = (status: string) => people.find((row) => row.status === status)?.total ?? 0;
      return {
        activePeople: total('active'),
        invitedPeople: total('invited'),
        branches: branches?.total ?? 0,
        courses: opened?.total ?? 0,
        hasLogo: Boolean(settings?.logoUrl),
        deletionAt: await plannedDeletion(tx),
      };
    });
  }

  // --- Logo -------------------------------------------------------------------

  async logo(): Promise<{ mimeType: string; content: Buffer }> {
    const [logo] = await this.db.run((tx) => tx.select().from(tenantLogos));
    if (!logo) throw new ProblemException(404, 'logo_not_found', 'This site has no logo');
    return logo;
  }

  async setLogo(auth: Auth, content: unknown, client: ClientInfo): Promise<void> {
    // The type comes from the file itself. A name or header can say anything.
    const mimeType = Buffer.isBuffer(content) ? detectImageType(content) : null;
    if (!mimeType || !Buffer.isBuffer(content) || content.length > LOGO_MAX_BYTES) {
      throw new ProblemException(422, 'invalid_logo', 'Use a PNG, JPEG or WebP file up to 256 KB');
    }
    // The hash makes each logo a new address, so browsers can keep it for good.
    const version = createHash('sha256').update(content).digest('hex').slice(0, 16);
    await this.db.run(async (tx) => {
      await tx
        .insert(tenantLogos)
        .values({ tenantId: currentTenant().id, mimeType, content })
        .onConflictDoUpdate({
          target: tenantLogos.tenantId,
          set: { mimeType, content, updatedAt: new Date() },
        });
      await this.changeLogoUrl(tx, `/api/v1/site/logo?v=${version}`);
      await this.recordLogo(tx, auth, client);
    });
  }

  async removeLogo(auth: Auth, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      await tx.delete(tenantLogos);
      await this.changeLogoUrl(tx, null);
      await this.recordLogo(tx, auth, client);
    });
  }

  // --- Countries, regions and branches ------------------------------------------

  async units(): Promise<OrgUnitList> {
    const rows = await this.db.run((tx) =>
      tx.select().from(orgUnits).orderBy(asc(orgUnits.name), asc(orgUnits.id)),
    );
    return { items: rows.map(toUnit) };
  }

  async createUnit(auth: Auth, input: OrgUnitInput, client: ClientInfo): Promise<OrgUnit> {
    return this.db.run(async (tx) => {
      const units = await this.lockUnits(tx);
      checkPlace(units, input, null);
      const [row] = await tx
        .insert(orgUnits)
        .values({ ...input, tenantId: currentTenant().id })
        .returning();
      await this.audit.record(tx, client, {
        action: 'branch.created',
        actor: actor(auth),
        target: { id: row!.id, name: row!.name },
      });
      return toUnit(row!);
    });
  }

  async updateUnit(
    auth: Auth,
    id: string,
    input: OrgUnitInput,
    client: ClientInfo,
  ): Promise<OrgUnit> {
    return this.db.run(async (tx) => {
      const units = await this.lockUnits(tx);
      const before = find(units, id);
      checkPlace(units, input, id);
      if (before.kind === 'branch' && input.kind !== 'branch') keepOneBranch(units, id);
      const [row] = await tx
        .update(orgUnits)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(orgUnits.id, id))
        .returning();
      await this.audit.record(tx, client, {
        action: 'branch.updated',
        actor: actor(auth),
        target: { id, name: row!.name },
        // Moving a branch changes who may manage its people.
        details: { moved: before.parentId !== input.parentId },
      });
      return toUnit(row!);
    });
  }

  async deleteUnit(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const units = await this.lockUnits(tx);
      const unit = find(units, id);
      if (units.some((other) => other.parentId === id)) {
        throw new ProblemException(
          409,
          'org_unit_not_empty',
          'Move or delete the places below first',
        );
      }
      if (unit.kind === 'branch') keepOneBranch(units, id);
      try {
        // A savepoint, so the refusal below does not depend on a broken transaction.
        await tx.transaction((inner) => inner.delete(orgUnits).where(eq(orgUnits.id, id)));
      } catch (error) {
        const cause = (error as { cause?: { code?: string } }).cause;
        // 23503: something, such as a person's role, still points at it.
        if (cause?.code !== '23503') throw error;
        throw new ProblemException(409, 'org_unit_in_use', 'People or courses still belong there');
      }
      await this.audit.record(tx, client, {
        action: 'branch.deleted',
        actor: actor(auth),
        target: { id, name: unit.name },
      });
    });
  }

  /** Two moves at once could tie the tree into a loop, so changes to it wait for each other. */
  private async lockUnits(tx: TenantTransaction): Promise<OrgUnit[]> {
    await tx.select({ id: tenantSettings.tenantId }).from(tenantSettings).for('update');
    return (await tx.select().from(orgUnits)).map(toUnit);
  }

  private async read(tx: TenantTransaction): Promise<OrganizationSettings> {
    const [settings] = await tx.select().from(tenantSettings);
    const { name, type } = await tenantDetails(tx);
    return {
      name,
      type,
      primaryColor: settings!.primaryColor,
      defaultLocale: settings!.defaultLocale as OrganizationSettings['defaultLocale'],
      enabledLocales: settings!.enabledLocales as OrganizationSettings['enabledLocales'],
      timeZone: settings!.timeZone,
      currency: settings!.currency,
    };
  }

  private async changeLogoUrl(tx: TenantTransaction, logoUrl: string | null): Promise<void> {
    await tx.update(tenantSettings).set({ logoUrl, updatedAt: new Date() });
  }

  private recordLogo(tx: TenantTransaction, auth: Auth, client: ClientInfo): Promise<void> {
    return this.audit.record(tx, client, {
      action: 'organization.logo_changed',
      actor: actor(auth),
    });
  }
}

const actor = (auth: Auth) => ({ id: auth.userId, name: auth.displayName });

const toUnit = (row: typeof orgUnits.$inferSelect): OrgUnit => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  parentId: row.parentId,
  countryCode: row.countryCode,
  timeZone: row.timeZone,
  currency: row.currency,
});

function find(units: OrgUnit[], id: string): OrgUnit {
  const unit = units.find((item) => item.id === id);
  if (!unit) throw new ProblemException(404, 'org_unit_not_found', 'This branch does not exist');
  return unit;
}

const LEVEL = { country: 0, region: 1, branch: 2 } as const;

/** Countries are at the top, and nothing goes below a branch or below itself. */
function checkPlace(units: OrgUnit[], input: OrgUnitInput, id: string | null): void {
  const wrongPlace = () =>
    new ProblemException(422, 'org_unit_wrong_place', 'This cannot go there');
  if (id && units.some((unit) => unit.parentId === id && !fits(input.kind, unit.kind))) {
    throw wrongPlace();
  }
  if (input.parentId === null) return;
  const parent = units.find((unit) => unit.id === input.parentId);
  if (!parent) throw new ProblemException(422, 'org_unit_not_found', 'This branch does not exist');
  if (!fits(parent.kind, input.kind)) throw wrongPlace();
  for (let unit: OrgUnit | undefined = parent; unit;) {
    if (unit.id === id) throw wrongPlace();
    const { parentId }: OrgUnit = unit;
    unit = units.find((item) => item.id === parentId);
  }
}

/** Regions may contain regions. Otherwise each level only holds lower ones. */
const fits = (parent: OrgUnit['kind'], child: OrgUnit['kind']) =>
  LEVEL[parent] < LEVEL[child] || (parent === 'region' && child === 'region');

function keepOneBranch(units: OrgUnit[], id: string): void {
  if (!units.some((unit) => unit.kind === 'branch' && unit.id !== id)) {
    throw new ProblemException(409, 'last_branch', 'An organization needs at least one branch');
  }
}

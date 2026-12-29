import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type AccessLink,
  DELETION_DAYS,
  type NewOrganization,
  type Organization,
  type OrganizationDeletion,
  type OrganizationDetail,
  type OrganizationList,
  type OrganizationListQuery,
  type OrganizationStatusChange,
  type PlatformOverview,
} from '@coderog/contracts';
import { and, asc, count, desc, eq, gt, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { platformSettings, tenantDomains, tenants, userTokens } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import { hashToken, newToken } from '../identity/index.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { Mailer } from '../mail/index.js';
import { siteUrl, TenantResolver } from '../tenancy/index.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { PlatformAuth } from './platform-auth.js';
import { actor } from './platform-auth.service.js';
import { PlatformDb, type PlatformTransaction } from './platform-db.js';
import { provisionTenant } from './provision.js';

/** Who does the work that nobody asked for at that moment. */
const WORKER: ClientInfo = { ipAddress: '', userAgent: '', requestId: '', host: undefined };
const INVITATION_MS = 72 * 3_600_000;

export const slugTaken = () =>
  new ProblemException(409, 'slug_taken', 'Another organization uses this address');

@Injectable()
export class OrganizationsService implements OnModuleInit {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PlatformDb) private readonly db: PlatformDb,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(TenantResolver) private readonly resolver: TenantResolver,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(Worker) private readonly worker: Worker,
  ) {}

  onModuleInit(): void {
    this.worker.handle('organization.delete', ({ tenantId }) => this.deleteDue(tenantId));
  }

  async overview(): Promise<PlatformOverview> {
    return this.db.run(async (tx) => {
      const byStatus = await tx
        .select({ status: tenants.status, total: count() })
        .from(tenants)
        .groupBy(tenants.status);
      const [recent] = await tx
        .select({ total: count() })
        .from(tenants)
        .where(gt(tenants.createdAt, sql`now() - interval '30 days'`));
      const total = (status: string) => byStatus.find((row) => row.status === status)?.total ?? 0;
      return {
        active: total('active'),
        suspended: total('suspended'),
        newThisMonth: recent?.total ?? 0,
      };
    });
  }

  async list(query: OrganizationListQuery): Promise<OrganizationList> {
    const pattern = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await this.db.run((tx) =>
      tx
        .select()
        .from(tenants)
        .where(
          and(
            query.search
              ? or(
                  ilike(tenants.name, pattern),
                  ilike(tenants.slug, pattern),
                  inArray(
                    tenants.id,
                    tx
                      .select({ id: tenantDomains.tenantId })
                      .from(tenantDomains)
                      .where(ilike(tenantDomains.hostname, pattern)),
                  ),
                )
              : undefined,
            query.status ? eq(tenants.status, query.status) : undefined,
            query.cursor ? lt(tenants.id, query.cursor) : undefined,
          ),
        )
        .orderBy(desc(tenants.id))
        .limit(query.limit + 1),
    );
    const page = rows.slice(0, query.limit);
    return {
      items: page.map((row) => this.toOrganization(row)),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  get(id: string): Promise<OrganizationDetail> {
    return this.db.run((tx) => this.read(tx, id));
  }

  /** Opens an organization and invites its owner by email, or returns a link to hand over. */
  async create(
    auth: PlatformAuth,
    input: NewOrganization,
    client: ClientInfo,
  ): Promise<{ organization: OrganizationDetail; accessLink: AccessLink | null }> {
    const token = newToken();
    const result = await this.db.run(async (tx) => {
      const { tenantId, ownerId } = await this.open(tx, input, null);
      let accessLink: AccessLink | null = null;
      if (this.mailer.enabled) {
        await this.jobs.add(tx, 'mail.access_link', {
          userId: ownerId,
          host: null,
          reason: 'invitation',
        });
      } else {
        const expiresAt = new Date(Date.now() + INVITATION_MS);
        await tx.insert(userTokens).values({
          tenantId,
          userId: ownerId,
          purpose: 'set_password',
          tokenHash: hashToken(token),
          expiresAt,
        });
        accessLink = {
          url: siteUrl(this.config, input.slug, null, `/set-password#${token}`),
          expiresAt: expiresAt.toISOString(),
        };
      }
      await this.audit.record(tx, client, {
        action: 'organization.created',
        actor: actor(auth),
        target: { id: tenantId, name: input.name },
      });
      return { organization: await this.read(tx, tenantId), accessLink };
    });
    return result;
  }

  /** The shared part of creating an organization and signing up. */
  async open(
    tx: PlatformTransaction,
    input: NewOrganization,
    passwordHash: string | null,
  ): Promise<{ tenantId: string; ownerId: string }> {
    const created = await provisionTenant(tx, {
      slug: input.slug,
      name: input.name,
      type: input.type,
      defaultLocale: input.locale,
      enabledLocales: [input.locale],
      timeZone: input.timeZone,
      currency: input.currency,
      cellId: this.config.CELL_ID,
      owner: {
        displayName: input.ownerName,
        email: input.ownerEmail,
        locale: input.locale,
        passwordHash,
      },
    });
    if (!created?.ownerId) throw slugTaken();
    const [settings] = await tx.select().from(platformSettings);
    if (settings?.defaultPlanId) {
      await tx
        .update(tenants)
        .set({
          planId: settings.defaultPlanId,
          paidUntil: sql`current_date + ${settings.trialDays}::int`,
        })
        .where(eq(tenants.id, created.tenantId));
    }
    this.resolver.forgetHost(`${input.slug}.${this.config.BASE_DOMAIN}`);
    return { tenantId: created.tenantId, ownerId: created.ownerId };
  }

  /** Suspending closes the site for everyone and pauses its background work. Nothing is deleted. */
  async changeStatus(
    auth: PlatformAuth,
    id: string,
    { status, note }: OrganizationStatusChange,
    client: ClientInfo,
  ): Promise<OrganizationDetail> {
    const changed = await this.db.run(async (tx) => {
      const [before] = await tx.select().from(tenants).where(eq(tenants.id, id)).for('update');
      if (!before) throw notFound();
      await tx
        .update(tenants)
        .set({ status, statusNote: note, updatedAt: new Date() })
        .where(eq(tenants.id, id));
      if (before.status !== status) {
        await this.audit.record(tx, client, {
          action: status === 'suspended' ? 'organization.suspended' : 'organization.reopened',
          actor: actor(auth),
          target: { id, name: before.name },
          details: { note },
        });
      }
      return this.read(tx, id);
    });
    this.resolver.forget(id);
    return changed;
  }

  /** Everything is deleted after the waiting time, unless somebody cancels it. */
  async planDeletion(
    auth: PlatformAuth,
    id: string,
    { name }: OrganizationDeletion,
    client: ClientInfo,
  ): Promise<OrganizationDetail> {
    return this.db.run(async (tx) => {
      const [before] = await tx.select().from(tenants).where(eq(tenants.id, id)).for('update');
      if (!before) throw notFound();
      if (before.name !== name) {
        throw new ProblemException(422, 'wrong_name', 'This is not the name of the organization');
      }
      if (before.status !== 'suspended') {
        throw new ProblemException(409, 'not_suspended', 'Suspend the organization first');
      }
      if (!before.deleteAt) {
        await tx
          .update(tenants)
          .set({ deleteAt: sql`now() + ${DELETION_DAYS} * interval '1 day'` })
          .where(eq(tenants.id, id));
        await this.audit.record(tx, client, {
          action: 'organization.deletion_planned',
          actor: actor(auth),
          target: { id, name: before.name },
        });
      }
      return this.read(tx, id);
    });
  }

  async cancelDeletion(
    auth: PlatformAuth,
    id: string,
    client: ClientInfo,
  ): Promise<OrganizationDetail> {
    return this.db.run(async (tx) => {
      const [before] = await tx.select().from(tenants).where(eq(tenants.id, id)).for('update');
      if (!before) throw notFound();
      if (before.deleteAt) {
        await tx.update(tenants).set({ deleteAt: null }).where(eq(tenants.id, id));
        await this.audit.record(tx, client, {
          action: 'organization.deletion_cancelled',
          actor: actor(auth),
          target: { id, name: before.name },
        });
      }
      return this.read(tx, id);
    });
  }

  /** Does nothing when it was cancelled at the last moment. The database checks the time itself. */
  private async deleteDue(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      const { rows } = await tx.execute<{ name: string; slug: string }>(
        sql`SELECT name, slug FROM delete_due_tenant(${id})`,
      );
      if (!rows[0]) return;
      await this.audit.record(tx, WORKER, {
        action: 'organization.deleted',
        target: { id, name: rows[0].name },
        details: { slug: rows[0].slug },
      });
    });
    this.resolver.forget(id);
  }

  private async read(tx: PlatformTransaction, id: string): Promise<OrganizationDetail> {
    const [row] = await tx.select().from(tenants).where(eq(tenants.id, id));
    if (!row) throw notFound();
    const domains = await tx
      .select()
      .from(tenantDomains)
      .where(eq(tenantDomains.tenantId, id))
      .orderBy(asc(tenantDomains.hostname));
    const usage = await tx.execute<{
      activePeople: number;
      invitedPeople: number;
      branches: number;
      lastLoginAt: Date | string | null;
    }>(sql`SELECT active_people AS "activePeople", invited_people AS "invitedPeople", branches,
                  last_login_at AS "lastLoginAt" FROM tenant_usage(${id})`);
    const totals = usage.rows[0]!;
    return {
      ...this.toOrganization(row),
      statusNote: row.statusNote,
      deletionAt: row.deleteAt?.toISOString() ?? null,
      domains: domains.map(({ hostname, verifiedAt }) => ({
        hostname,
        verified: verifiedAt !== null,
      })),
      usage: {
        ...totals,
        lastLoginAt: totals.lastLoginAt ? new Date(totals.lastLoginAt).toISOString() : null,
      },
    };
  }

  private toOrganization(row: typeof tenants.$inferSelect): Organization {
    const { id, slug, name, type, status, createdAt } = row;
    return {
      id,
      slug,
      name,
      type,
      status,
      url: siteUrl(this.config, slug, null, '/'),
      createdAt: createdAt.toISOString(),
    };
  }
}

const notFound = () =>
  new ProblemException(404, 'organization_not_found', 'This organization does not exist');

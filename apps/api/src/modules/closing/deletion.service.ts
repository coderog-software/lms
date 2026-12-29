import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { type Closing, DELETION_DAYS, type DeletionRequest, type Locale } from '@coderog/contracts';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { roleAssignments, tenantSettings, users } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { AccountService } from '../identity/index.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { Mailer } from '../mail/index.js';
import { OrganizationReader, plannedDeletion } from '../organization/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import { deletionMessage } from './messages.js';

const REMINDER_DAYS = 3;

/** Lets the owner delete the organization. The platform module does it when the time has come. */
@Injectable()
export class DeletionService implements OnModuleInit {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AccountService) private readonly account: AccountService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
  ) {}

  onModuleInit(): void {
    this.worker.handle('organization.deletion_mail', ({ at }) => this.tellOwners(at));
  }

  get(): Promise<Closing> {
    return this.db.run((tx) => this.read(tx));
  }

  async plan(auth: Auth, input: DeletionRequest, client: ClientInfo): Promise<Closing> {
    if (this.config.TENANCY_MODE === 'single') {
      throw new ProblemException(409, 'only_organization', 'This server has only one organization');
    }
    await this.account.confirmPassword(auth, input.password);
    return this.db.run(async (tx) => {
      const [current] = (
        await tx.execute<{ name: string }>(sql`SELECT name FROM current_tenant_details()`)
      ).rows;
      if (current?.name !== input.name) {
        throw new ProblemException(422, 'wrong_name', 'This is not the name of the organization');
      }
      const before = await plannedDeletion(tx);
      if (before) return this.read(tx);
      await tx.execute(sql`SELECT plan_current_tenant_deletion(${DELETION_DAYS})`);
      const at = (await plannedDeletion(tx))!;
      await this.audit.record(tx, client, {
        action: 'organization.deletion_planned',
        actor: { id: auth.userId, name: auth.displayName },
        details: { at },
      });
      if (this.mailer.enabled) {
        await this.jobs.add(tx, 'organization.deletion_mail', { at });
        const delaySeconds = (DELETION_DAYS - REMINDER_DAYS) * 86_400;
        await this.jobs.add(tx, 'organization.deletion_mail', { at }, { delaySeconds });
      }
      return this.read(tx);
    });
  }

  async cancel(auth: Auth, client: ClientInfo): Promise<Closing> {
    return this.db.run(async (tx) => {
      if (await plannedDeletion(tx)) {
        await tx.execute(sql`SELECT cancel_current_tenant_deletion()`);
        await this.audit.record(tx, client, {
          action: 'organization.deletion_cancelled',
          actor: { id: auth.userId, name: auth.displayName },
        });
      }
      return this.read(tx);
    });
  }

  private async read(tx: TenantTransaction): Promise<Closing> {
    return {
      canDelete: this.config.TENANCY_MODE === 'multi',
      deletionAt: await plannedDeletion(tx),
    };
  }

  /** At once, and again some days before. Nothing goes out when it was cancelled in the meantime. */
  private async tellOwners(at: string): Promise<void> {
    const { people, timeZone, locale } = await this.db.run(async (tx) => {
      const [settings] = await tx.select().from(tenantSettings);
      const owners = tx
        .select({ id: roleAssignments.userId })
        .from(roleAssignments)
        .where(eq(roleAssignments.preset, 'owner'));
      return {
        people:
          (await plannedDeletion(tx)) === at
            ? await tx
                .select({ name: users.displayName, email: users.email, locale: users.locale })
                .from(users)
                .where(
                  and(
                    inArray(users.id, owners),
                    eq(users.status, 'active'),
                    isNotNull(users.email),
                  ),
                )
            : [],
        timeZone: settings!.timeZone,
        locale: await this.organization.defaultLocale(tx),
      };
    });
    const { name: organization } = currentTenant();
    for (const person of people) {
      await this.mailer.send({
        to: person.email!,
        fromName: organization,
        ...deletionMessage((person.locale ?? locale) as Locale, {
          name: person.name,
          organization,
          at: new Date(at),
          timeZone,
          url: this.address.url('/settings', null),
        }),
      });
    }
  }
}

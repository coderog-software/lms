import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { AccessLink } from '@coderog/contracts';
import { and, eq, lt } from 'drizzle-orm';
import { users, userTokens } from '../../database/schema.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { Mailer } from '../mail/index.js';
import { OrganizationReader } from '../organization/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import { accessLinkMessage } from './messages.js';
import { hashToken, newToken } from './tokens.js';

type Reason = 'invitation' | 'reset';
const HOURS: Record<Reason, number> = { invitation: 72, reset: 1 };

/** One-time links for choosing a password, for invitations and forgotten passwords. */
@Injectable()
export class AccessLinksService implements OnModuleInit {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
  ) {}

  onModuleInit(): void {
    this.worker.handle('mail.access_link', (job) => this.deliver(job.userId, job.host, job.reason));
  }

  async create(
    tx: TenantTransaction,
    userId: string,
    host: string | null,
    reason: Reason,
  ): Promise<AccessLink> {
    const token = newToken();
    const expiresAt = new Date(Date.now() + HOURS[reason] * 3_600_000);
    await tx
      .delete(userTokens)
      .where(and(eq(userTokens.userId, userId), lt(userTokens.expiresAt, new Date())));
    await tx.insert(userTokens).values({
      tenantId: currentTenant().id,
      userId,
      purpose: 'set_password',
      tokenHash: hashToken(token),
      expiresAt,
    });
    // After #, so the token never reaches server logs or other sites.
    return {
      url: this.address.url(`/set-password#${token}`, host),
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** Queues the email. The link itself is made by the worker, so no secret waits in the queue. */
  async send(
    tx: TenantTransaction,
    userId: string,
    host: string | null,
    reason: Reason,
  ): Promise<void> {
    await this.jobs.add(tx, 'mail.access_link', { userId, host, reason });
  }

  private async deliver(userId: string, host: string | null, reason: Reason): Promise<void> {
    const mail = await this.db.run(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, userId));
      if (!user?.email || user.status === 'disabled') return null;
      const { url } = await this.create(tx, userId, host, reason);
      const locale = user.locale ?? (await this.organization.defaultLocale(tx));
      return { to: user.email, name: user.displayName, url, locale };
    });
    if (!mail) return;
    const organization = currentTenant().name;
    await this.mailer.send({
      to: mail.to,
      fromName: organization,
      ...accessLinkMessage(mail.locale, reason, { ...mail, organization, hours: HOURS[reason] }),
    });
  }
}

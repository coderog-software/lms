import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type {
  NewOrganization,
  PlatformSettings,
  PlatformSettingsView,
  PlatformSite,
  SignupConfirm,
  SignupResult,
} from '@coderog/contracts';
import { and, eq, gt, lt } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { plans, platformSettings, platformSignups } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import { hashPassword, hashToken, isWeakPassword, newToken } from '../identity/index.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { Mailer } from '../mail/index.js';
import { siteUrl } from '../tenancy/index.js';
import { signupMessage } from './messages.js';
import { OrganizationsService, slugTaken } from './organizations.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { PlatformAuth } from './platform-auth.js';
import { actor, PlatformAuthService } from './platform-auth.service.js';
import { PlatformDb, type PlatformTransaction } from './platform-db.js';
import { slugIsFree } from './provision.js';
import { planNotFound } from './subscriptions.service.js';

const LINK_HOURS = 24;

/** Lets people open their own organization, once they have confirmed their email address. */
@Injectable()
export class SignupService implements OnModuleInit {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PlatformDb) private readonly db: PlatformDb,
    @Inject(PlatformAuthService) private readonly auth: PlatformAuthService,
    @Inject(OrganizationsService) private readonly organizations: OrganizationsService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
  ) {}

  onModuleInit(): void {
    this.worker.handle('mail.signup', ({ signupId }) => this.deliver(signupId));
  }

  async site(): Promise<PlatformSite> {
    const { signupOpen } = await this.settings();
    return {
      name: this.config.PLATFORM_NAME,
      baseDomain: this.config.BASE_DOMAIN,
      signupOpen: signupOpen && this.mailer.enabled,
    };
  }

  async settings(): Promise<PlatformSettingsView> {
    return { ...(await this.db.run(readSettings)), emailEnabled: this.mailer.enabled };
  }

  async updateSettings(
    auth: PlatformAuth,
    input: PlatformSettings,
    client: ClientInfo,
  ): Promise<PlatformSettingsView> {
    await this.db.run(async (tx) => {
      if (input.defaultPlanId) {
        const [plan] = await tx.select().from(plans).where(eq(plans.id, input.defaultPlanId));
        if (!plan) throw planNotFound();
      }
      await tx.update(platformSettings).set({ ...input, updatedAt: new Date() });
      await this.audit.record(tx, client, {
        action: 'settings.updated',
        actor: actor(auth),
        details: { ...input },
      });
    });
    return { ...input, emailEnabled: this.mailer.enabled };
  }

  /** Remembers the request and emails a link. Nothing is created until the link is used. */
  async request(input: NewOrganization, client: ClientInfo): Promise<void> {
    await this.ensureOpen();
    await this.auth.take([
      { key: `signup:email:${input.ownerEmail}`, max: 5, minutes: 60 },
      { key: `signup:address:${client.ipAddress}`, max: 20, minutes: 60 },
    ]);
    await this.db.run(async (tx) => {
      if (!(await slugIsFree(tx, input.slug))) throw slugTaken();
      await tx.delete(platformSignups).where(lt(platformSignups.expiresAt, new Date()));
      const [row] = await tx
        .insert(platformSignups)
        .values({ request: input, expiresAt: new Date(Date.now() + LINK_HOURS * 3_600_000) })
        .returning({ id: platformSignups.id });
      await this.jobs.addForPlatform(tx, 'mail.signup', { signupId: row!.id });
    });
  }

  /** Uses the emailed link: opens the organization with the person as its owner. */
  async confirm(
    { token, password, slug }: SignupConfirm,
    client: ClientInfo,
  ): Promise<SignupResult> {
    await this.ensureOpen();
    const link = and(
      eq(platformSignups.tokenHash, hashToken(token)),
      gt(platformSignups.expiresAt, new Date()),
    );
    const expired = () =>
      new ProblemException(410, 'link_expired', 'This link was already used or has expired');
    const [found] = await this.db.run((tx) => tx.select().from(platformSignups).where(link));
    if (!found) throw expired();
    const { ownerEmail, ownerName, name } = found.request;
    if (isWeakPassword(password, [ownerEmail, ownerName, name])) {
      throw new ProblemException(422, 'weak_password', 'This password is too easy to guess');
    }
    const passwordHash = await hashPassword(password);

    return this.db.run(async (tx) => {
      // If the address was taken meanwhile, this is undone and the link still works.
      const used = await tx
        .delete(platformSignups)
        .where(link)
        .returning({ id: platformSignups.id });
      if (used.length === 0) throw expired();
      const input = { ...found.request, slug: slug ?? found.request.slug };
      const { tenantId } = await this.organizations.open(tx, input, passwordHash);
      await this.audit.record(tx, client, {
        action: 'organization.signed_up',
        target: { id: tenantId, name },
      });
      return { url: siteUrl(this.config, input.slug, null, '/login') };
    });
  }

  private async ensureOpen(): Promise<void> {
    if (!(await this.site()).signupOpen) {
      throw new ProblemException(403, 'signup_closed', 'New organizations cannot sign up here');
    }
  }

  private async deliver(signupId: string): Promise<void> {
    const token = newToken();
    const [row] = await this.db.run((tx) =>
      tx
        .update(platformSignups)
        .set({ tokenHash: hashToken(token) })
        .where(and(eq(platformSignups.id, signupId), gt(platformSignups.expiresAt, new Date())))
        .returning({ request: platformSignups.request }),
    );
    if (!row) return;
    const { ownerEmail, ownerName, locale } = row.request;
    await this.mailer.send({
      to: ownerEmail,
      fromName: this.config.PLATFORM_NAME,
      ...signupMessage(locale, {
        name: ownerName,
        platform: this.config.PLATFORM_NAME,
        organization: row.request.name,
        // After #, so the token never reaches server logs.
        url: new URL(`/confirm#${token}`, this.config.PUBLIC_URL).href,
        hours: LINK_HOURS,
      }),
    });
  }
}

async function readSettings(tx: PlatformTransaction): Promise<PlatformSettings> {
  const [row] = await tx.select().from(platformSettings);
  const { signupOpen, defaultPlanId, trialDays, graceDays } = row!;
  return { signupOpen, defaultPlanId, trialDays, graceDays };
}

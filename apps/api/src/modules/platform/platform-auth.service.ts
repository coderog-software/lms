import { Inject, Injectable } from '@nestjs/common';
import type {
  AccessLink,
  LoginInput,
  RecoveryCodes,
  TwoFactorLoginInput,
  TwoFactorSetup,
} from '@coderog/contracts';
import { and, eq, gt, isNull, lt, ne, or } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import {
  platformAdmins,
  platformRecoveryCodes,
  platformSessions,
  platformTokens,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import {
  base32,
  countAttempts,
  giveAttemptsBack,
  hashPassword,
  hashToken,
  isWeakPassword,
  type Limit,
  matchTotp,
  newRecoveryCodes,
  newToken,
  newTotpSecret,
  normalizeRecoveryCode,
  open,
  seal,
  totpUri,
  verifyPassword,
} from '../identity/index.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { PlatformAuth } from './platform-auth.js';
import { PlatformDb, type PlatformTransaction } from './platform-db.js';

type AdminRow = typeof platformAdmins.$inferSelect;
export type PlatformLoginOutcome =
  { status: 'signed_in'; token: string } | { status: 'two_factor_required'; challenge: string };

const HOUR_MS = 3_600_000;
/** Shorter than for tenants: these accounts can suspend whole organizations. */
const SESSION_MAX_AGE_MS = 12 * HOUR_MS;
const IDLE_LIMIT_MS = 2 * HOUR_MS;
const TOUCH_INTERVAL_MS = 5 * 60_000;
const CHALLENGE_MS = 5 * 60_000;
const LINK_MS = 24 * HOUR_MS;

const invalidLogin = () =>
  new ProblemException(401, 'invalid_login', 'The name or password is not correct');

/** Signing in for platform administrators. Two-factor login is always required. */
@Injectable()
export class PlatformAuthService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PlatformDb) private readonly db: PlatformDb,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  async take(limits: Limit[]): Promise<void> {
    const check = await this.db.run((tx) => countAttempts(tx, limits, null));
    check();
  }

  giveBack(limits: Limit[]): Promise<void> {
    return this.db.run((tx) => giveAttemptsBack(tx, limits, null));
  }

  async login(input: LoginInput, client: ClientInfo): Promise<PlatformLoginOutcome> {
    const limits: Limit[] = [
      { key: `login:pair:${input.identifier}|${client.ipAddress}`, max: 5, minutes: 15 },
      { key: `login:account:${input.identifier}`, max: 30, minutes: 15 },
      { key: `login:address:${client.ipAddress}`, max: 30, minutes: 15 },
    ];
    await this.take(limits);
    const [admin] = await this.db.run((tx) =>
      tx.select().from(platformAdmins).where(eq(platformAdmins.email, input.identifier)),
    );
    const correct = await verifyPassword(input.password, admin?.passwordHash ?? null);
    if (!admin || !correct || admin.status !== 'active') {
      await this.recordFailure(admin, client, 'password');
      throw invalidLogin();
    }
    await this.giveBack(limits);

    if (!admin.totpEnabledAt) {
      // This session can do nothing but set two-factor login up.
      return {
        status: 'signed_in',
        token: await this.db.run((tx) => this.signIn(tx, admin, client)),
      };
    }
    const challenge = newToken();
    await this.db.run((tx) =>
      this.addToken(tx, admin.id, 'login_challenge', challenge, CHALLENGE_MS),
    );
    return { status: 'two_factor_required', challenge };
  }

  async finishTwoFactor(input: TwoFactorLoginInput, client: ClientInfo): Promise<string> {
    const challenge = this.validToken('login_challenge', input.challenge);
    const admin = await this.adminFor(challenge);
    if (!admin) {
      throw new ProblemException(
        401,
        'challenge_expired',
        'Sign in again: this step took too long',
      );
    }
    const limits = [twoFactorLimit(admin.id)];
    await this.take(limits);
    const token = await this.db.run(async (tx) => {
      const kind = await this.useCode(tx, admin, input.code);
      if (!kind) return null;
      // Deleting it proves that no parallel request used the same challenge.
      const used = await tx
        .delete(platformTokens)
        .where(challenge)
        .returning({ id: platformTokens.id });
      if (used.length === 0) return null;
      if (kind === 'recovery') {
        await this.audit.record(tx, client, {
          action: 'two_factor.recovery_code_used',
          actor: { id: admin.id, name: admin.displayName },
        });
      }
      return this.signIn(tx, admin, client);
    });
    if (!token) {
      await this.recordFailure(admin, client, 'two_factor');
      throw new ProblemException(401, 'invalid_code', 'The code is not correct');
    }
    await this.giveBack(limits);
    return token;
  }

  /** Finds the administrator behind a cookie. */
  async authenticate(token: string): Promise<PlatformAuth | null> {
    return this.db.run(async (tx) => {
      const now = new Date();
      const [row] = await tx
        .select({ session: platformSessions, admin: platformAdmins })
        .from(platformSessions)
        .innerJoin(platformAdmins, eq(platformAdmins.id, platformSessions.adminId))
        .where(
          and(
            eq(platformSessions.tokenHash, hashToken(token)),
            gt(platformSessions.expiresAt, now),
            gt(platformSessions.lastSeenAt, new Date(now.getTime() - IDLE_LIMIT_MS)),
            eq(platformAdmins.status, 'active'),
          ),
        );
      if (!row) return null;
      const { session, admin } = row;
      if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
        await tx
          .update(platformSessions)
          .set({ lastSeenAt: now })
          .where(eq(platformSessions.id, session.id));
      }
      return {
        adminId: admin.id,
        displayName: admin.displayName,
        email: admin.email,
        role: admin.role,
        sessionId: session.id,
        twoFactorEnabled: admin.totpEnabledAt !== null,
      };
    });
  }

  async logout(auth: PlatformAuth, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      await tx.delete(platformSessions).where(eq(platformSessions.id, auth.sessionId));
      await this.audit.record(tx, client, { action: 'logout', actor: actor(auth) });
    });
  }

  /** A one-time link for choosing a password. */
  async createLink(tx: PlatformTransaction, adminId: string): Promise<AccessLink> {
    const token = newToken();
    const expiresAt = await this.addToken(tx, adminId, 'set_password', token, LINK_MS);
    return {
      url: new URL(`/set-password#${token}`, this.config.PUBLIC_URL).href,
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** Uses a one-time link. Signs the account out everywhere. */
  async setPassword(token: string, password: string, client: ClientInfo): Promise<void> {
    const link = this.validToken('set_password', token);
    const expired = () =>
      new ProblemException(410, 'link_expired', 'This link was already used or has expired');
    const admin = await this.adminFor(link);
    if (!admin) throw expired();
    const passwordHash = await this.newPasswordHash(password, admin);
    await this.db.run(async (tx) => {
      const used = await tx.delete(platformTokens).where(link).returning({ id: platformTokens.id });
      if (used.length === 0) throw expired();
      const changed = await tx
        .update(platformAdmins)
        .set({ passwordHash, status: 'active', updatedAt: new Date() })
        .where(and(eq(platformAdmins.id, admin.id), ne(platformAdmins.status, 'disabled')))
        .returning({ id: platformAdmins.id });
      if (changed.length === 0) throw expired();
      await this.signOutEverywhere(tx, admin.id);
      await this.audit.record(tx, client, {
        action: 'password.changed',
        actor: { id: admin.id, name: admin.displayName },
        details: { via: 'link' },
      });
    });
  }

  async changePassword(
    auth: PlatformAuth,
    current: string,
    next: string,
    client: ClientInfo,
  ): Promise<void> {
    const admin = await this.confirmPassword(auth, current);
    const passwordHash = await this.newPasswordHash(next, admin);
    await this.db.run(async (tx) => {
      await tx
        .update(platformAdmins)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(platformAdmins.id, admin.id));
      await this.signOutEverywhere(tx, admin.id, auth.sessionId);
      await this.audit.record(tx, client, { action: 'password.changed', actor: actor(auth) });
    });
  }

  async setUpTwoFactor(auth: PlatformAuth, password: string): Promise<TwoFactorSetup> {
    const admin = await this.confirmPassword(auth, password);
    const secret = newTotpSecret();
    await this.db.run(async (tx) => {
      const updated = await tx
        .update(platformAdmins)
        .set({ totpSecret: seal(secret, this.config.APP_KEY, admin.id), totpLastStep: 0 })
        .where(and(eq(platformAdmins.id, admin.id), isNull(platformAdmins.totpEnabledAt)))
        .returning({ id: platformAdmins.id });
      if (updated.length === 0) throw alreadyEnabled();
    });
    return {
      secret: base32(secret),
      uri: totpUri(secret, `${this.config.PLATFORM_NAME} (platform)`, admin.email),
    };
  }

  async enableTwoFactor(
    auth: PlatformAuth,
    code: string,
    client: ClientInfo,
  ): Promise<RecoveryCodes> {
    const limits = [twoFactorLimit(auth.adminId)];
    await this.take(limits);
    const codes = newRecoveryCodes();
    await this.db.run(async (tx) => {
      const [admin] = await tx
        .select()
        .from(platformAdmins)
        .where(eq(platformAdmins.id, auth.adminId))
        .for('update');
      if (admin?.totpEnabledAt) throw alreadyEnabled();
      if (!admin?.totpSecret) {
        throw new ProblemException(409, 'two_factor_not_started', 'Start the setup first');
      }
      const step = matchTotp(open(admin.totpSecret, this.config.APP_KEY, admin.id), code);
      if (step === null) throw new ProblemException(422, 'invalid_code', 'The code is not correct');
      await tx
        .update(platformAdmins)
        .set({ totpEnabledAt: new Date(), totpLastStep: step })
        .where(eq(platformAdmins.id, admin.id));
      await tx.delete(platformRecoveryCodes).where(eq(platformRecoveryCodes.adminId, admin.id));
      await tx.insert(platformRecoveryCodes).values(
        codes.map((value) => ({
          adminId: admin.id,
          codeHash: hashToken(normalizeRecoveryCode(value)),
        })),
      );
      await this.signOutEverywhere(tx, admin.id, auth.sessionId);
      await this.audit.record(tx, client, { action: 'two_factor.enabled', actor: actor(auth) });
    });
    await this.giveBack(limits);
    return { recoveryCodes: codes };
  }

  /** Ends sessions, and any link or half-finished sign-in. */
  async signOutEverywhere(
    tx: PlatformTransaction,
    adminId: string,
    except?: string,
  ): Promise<void> {
    await tx
      .delete(platformSessions)
      .where(
        and(
          eq(platformSessions.adminId, adminId),
          except ? ne(platformSessions.id, except) : undefined,
        ),
      );
    await tx.delete(platformTokens).where(eq(platformTokens.adminId, adminId));
  }

  private async signIn(
    tx: PlatformTransaction,
    admin: AdminRow,
    client: ClientInfo,
  ): Promise<string> {
    // Locks the row and checks again: the account may have just been changed.
    const active = await tx
      .update(platformAdmins)
      .set({ lastLoginAt: new Date() })
      .where(
        and(
          eq(platformAdmins.id, admin.id),
          eq(platformAdmins.status, 'active'),
          eq(platformAdmins.passwordHash, admin.passwordHash ?? ''),
        ),
      )
      .returning({ id: platformAdmins.id, totpEnabledAt: platformAdmins.totpEnabledAt });
    if (!active[0] || Boolean(active[0].totpEnabledAt) !== Boolean(admin.totpEnabledAt)) {
      throw invalidLogin();
    }
    await tx
      .delete(platformSessions)
      .where(
        or(
          lt(platformSessions.expiresAt, new Date()),
          lt(platformSessions.lastSeenAt, new Date(Date.now() - IDLE_LIMIT_MS)),
        ),
      );
    const token = newToken();
    await tx.insert(platformSessions).values({
      adminId: admin.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE_MS),
    });
    await this.audit.record(tx, client, {
      action: 'login.succeeded',
      actor: { id: admin.id, name: admin.displayName },
    });
    return token;
  }

  /** Checks an app code or a recovery code, and uses it up. */
  private async useCode(
    tx: PlatformTransaction,
    admin: AdminRow,
    code: string,
  ): Promise<'app' | 'recovery' | null> {
    if (!admin.totpSecret) return null;
    if (/^\d{6}$/.test(code)) {
      const step = matchTotp(open(admin.totpSecret, this.config.APP_KEY, admin.id), code);
      if (step === null) return null;
      const accepted = await tx
        .update(platformAdmins)
        .set({ totpLastStep: step })
        .where(and(eq(platformAdmins.id, admin.id), lt(platformAdmins.totpLastStep, step)))
        .returning({ id: platformAdmins.id });
      return accepted.length > 0 ? 'app' : null;
    }
    const used = await tx
      .delete(platformRecoveryCodes)
      .where(
        and(
          eq(platformRecoveryCodes.adminId, admin.id),
          eq(platformRecoveryCodes.codeHash, hashToken(normalizeRecoveryCode(code))),
        ),
      )
      .returning({ id: platformRecoveryCodes.adminId });
    return used.length > 0 ? 'recovery' : null;
  }

  private async confirmPassword(auth: PlatformAuth, password: string): Promise<AdminRow> {
    const limits: Limit[] = [{ key: `password:${auth.adminId}`, max: 10, minutes: 15 }];
    await this.take(limits);
    const [admin] = await this.db.run((tx) =>
      tx.select().from(platformAdmins).where(eq(platformAdmins.id, auth.adminId)),
    );
    if (!admin || !(await verifyPassword(password, admin.passwordHash))) {
      throw new ProblemException(422, 'wrong_password', 'The current password is not correct');
    }
    await this.giveBack(limits);
    return admin;
  }

  private newPasswordHash(password: string, admin: AdminRow): Promise<string> {
    if (isWeakPassword(password, [admin.email, admin.displayName])) {
      throw new ProblemException(422, 'weak_password', 'This password is too easy to guess');
    }
    return hashPassword(password);
  }

  private async addToken(
    tx: PlatformTransaction,
    adminId: string,
    purpose: 'set_password' | 'login_challenge',
    token: string,
    lifetimeMs: number,
  ): Promise<Date> {
    await tx.delete(platformTokens).where(lt(platformTokens.expiresAt, new Date()));
    const expiresAt = new Date(Date.now() + lifetimeMs);
    await tx
      .insert(platformTokens)
      .values({ adminId, purpose, tokenHash: hashToken(token), expiresAt });
    return expiresAt;
  }

  private validToken(purpose: 'set_password' | 'login_challenge', token: string) {
    return and(
      eq(platformTokens.tokenHash, hashToken(token)),
      eq(platformTokens.purpose, purpose),
      gt(platformTokens.expiresAt, new Date()),
    );
  }

  private async adminFor(token: ReturnType<typeof and>): Promise<AdminRow | undefined> {
    const [row] = await this.db.run((tx) =>
      tx
        .select({ admin: platformAdmins })
        .from(platformTokens)
        .innerJoin(platformAdmins, eq(platformAdmins.id, platformTokens.adminId))
        .where(and(token, ne(platformAdmins.status, 'disabled'))),
    );
    return row?.admin;
  }

  private async recordFailure(
    admin: AdminRow | undefined,
    client: ClientInfo,
    step: 'password' | 'two_factor',
  ): Promise<void> {
    await this.db.run((tx) =>
      this.audit.record(tx, client, {
        action: 'login.failed',
        target: admin && { id: admin.id, name: admin.displayName },
        details: { step },
      }),
    );
  }
}

const twoFactorLimit = (adminId: string): Limit => ({
  key: `two-factor:${adminId}`,
  max: 10,
  minutes: 15,
});

export const actor = (auth: PlatformAuth) => ({ id: auth.adminId, name: auth.displayName });

const alreadyEnabled = () =>
  new ProblemException(409, 'two_factor_already_enabled', 'Two-factor login is already on');

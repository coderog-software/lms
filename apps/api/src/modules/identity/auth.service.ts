import { Inject, Injectable } from '@nestjs/common';
import type { LoginInput, TwoFactorLoginInput } from '@coderog/contracts';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { recoveryCodes, users, userTokens } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { Mailer } from '../mail/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import { AccessLinksService } from './access-links.service.js';
import { hashPassword, isWeakPassword, verifyPassword } from './passwords.js';
import type { UserRow } from './people.js';
import { type Limit, RateLimiter } from './rate-limiter.js';
import { open } from './secret-box.js';
import { SessionsService } from './sessions.service.js';
import { hashToken, newToken } from './tokens.js';
import { matchTotp, normalizeRecoveryCode } from './totp.js';

export type LoginOutcome =
  { status: 'signed_in'; token: string } | { status: 'two_factor_required'; challenge: string };

const CHALLENGE_MS = 5 * 60_000;

/** The same answer for a wrong name, a wrong password and a disabled account. */
const invalidLogin = () =>
  new ProblemException(401, 'invalid_login', 'The name or password is not correct');
const invalidCode = () => new ProblemException(401, 'invalid_code', 'The code is not correct');

export const twoFactorLimit = (userId: string): Limit => ({
  key: `two-factor:${userId}`,
  max: 10,
  minutes: 15,
});
export const passwordLimit = (userId: string): Limit => ({
  key: `password:${userId}`,
  max: 10,
  minutes: 15,
});

@Injectable()
export class AuthService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(AccessLinksService) private readonly links: AccessLinksService,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Mailer) private readonly mailer: Mailer,
  ) {}

  async login({ identifier, password }: LoginInput, client: ClientInfo): Promise<LoginOutcome> {
    const limits: Limit[] = [
      // From one address: a person guessing. A stranger elsewhere cannot lock the owner out.
      { key: `login:pair:${identifier}|${client.ipAddress}`, max: 10, minutes: 15 },
      { key: `login:account:${identifier}`, max: 50, minutes: 15 },
      // High, because a whole classroom can share one address.
      { key: `login:address:${client.ipAddress}`, max: 100, minutes: 15 },
    ];
    await this.limiter.take(limits);

    const column = identifier.includes('@') ? users.email : users.username;
    const [user] = await this.db.run((tx) => tx.select().from(users).where(eq(column, identifier)));
    const correct = await verifyPassword(password, user?.passwordHash ?? null);
    if (!user || !correct || user.status !== 'active') {
      await this.recordFailure(user, client, 'password');
      throw invalidLogin();
    }
    await this.limiter.giveBack(limits);

    if (user.totpEnabledAt) {
      const challenge = newToken();
      await this.db.run(async (tx) => {
        await tx
          .delete(userTokens)
          .where(and(eq(userTokens.userId, user.id), lt(userTokens.expiresAt, new Date())));
        await tx.insert(userTokens).values({
          tenantId: currentTenant().id,
          userId: user.id,
          purpose: 'login_challenge',
          tokenHash: hashToken(challenge),
          expiresAt: new Date(Date.now() + CHALLENGE_MS),
        });
      });
      return { status: 'two_factor_required', challenge };
    }
    const token = await this.db.run((tx) => this.signIn(tx, user, client));
    return { status: 'signed_in', token };
  }

  async finishTwoFactor(input: TwoFactorLoginInput, client: ClientInfo): Promise<LoginOutcome> {
    const challenge = and(
      eq(userTokens.tokenHash, hashToken(input.challenge)),
      eq(userTokens.purpose, 'login_challenge'),
      gt(userTokens.expiresAt, new Date()),
    );
    const [row] = await this.db.run((tx) =>
      tx
        .select({ user: users })
        .from(userTokens)
        .innerJoin(users, eq(users.id, userTokens.userId))
        .where(challenge),
    );
    if (!row) {
      throw new ProblemException(
        401,
        'challenge_expired',
        'Sign in again: this step took too long',
      );
    }
    const { user } = row;
    const limits = [twoFactorLimit(user.id)];
    await this.limiter.take(limits);

    const token = await this.db.run(async (tx) => {
      const usedRecoveryCode = await this.checkSecondFactor(tx, user, input.code);
      if (usedRecoveryCode === null) return null;
      // Deleting it proves that no parallel request used the same challenge.
      const used = await tx.delete(userTokens).where(challenge).returning({ id: userTokens.id });
      if (used.length === 0) return null;
      if (usedRecoveryCode) {
        await this.audit.record(tx, client, {
          action: 'two_factor.recovery_code_used',
          actor: { id: user.id, name: user.displayName },
        });
      }
      return this.signIn(tx, user, client);
    });
    if (!token) {
      await this.recordFailure(user, client, 'two_factor');
      throw invalidCode();
    }
    await this.limiter.giveBack(limits);
    return { status: 'signed_in', token };
  }

  async logout(auth: Auth, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      await this.sessions.end(tx, auth.userId, auth.sessionId);
      await this.audit.record(tx, client, {
        action: 'logout',
        actor: { id: auth.userId, name: auth.displayName },
      });
    });
  }

  /** Answers the same whether or not the address has an account. */
  async requestReset(email: string, client: ClientInfo): Promise<void> {
    if (!this.mailer.enabled) {
      throw new ProblemException(409, 'email_disabled', 'This site cannot send email');
    }
    await this.limiter.take([
      { key: `reset:account:${email}`, max: 5, minutes: 60 },
      { key: `reset:address:${client.ipAddress}`, max: 50, minutes: 60 },
    ]);
    await this.db.run(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.email, email));
      if (!user || user.status === 'disabled') return;
      await this.links.send(tx, user.id, this.address.trustedHost(client.host), 'reset');
      await this.audit.record(tx, client, {
        action: 'password.reset_requested',
        target: { id: user.id, name: user.displayName },
      });
    });
  }

  /** Uses a one-time link. Signs the account out everywhere. */
  async setPassword(token: string, password: string, client: ClientInfo): Promise<void> {
    const link = and(
      eq(userTokens.tokenHash, hashToken(token)),
      eq(userTokens.purpose, 'set_password'),
      gt(userTokens.expiresAt, new Date()),
    );
    const expired = () =>
      new ProblemException(410, 'link_expired', 'This link was already used or has expired');

    const [row] = await this.db.run((tx) =>
      tx
        .select({ user: users })
        .from(userTokens)
        .innerJoin(users, eq(users.id, userTokens.userId))
        .where(link),
    );
    if (!row || row.user.status === 'disabled') throw expired();
    const { user } = row;
    const passwordHash = await this.newPasswordHash(password, user);

    await this.db.run(async (tx) => {
      const used = await tx.delete(userTokens).where(link).returning({ id: userTokens.id });
      if (used.length === 0) throw expired();
      const changed = await tx
        .update(users)
        .set({ passwordHash, status: 'active', updatedAt: new Date() })
        .where(and(eq(users.id, user.id), sql`${users.status} <> 'disabled'`))
        .returning({ id: users.id });
      if (changed.length === 0) throw expired();
      await tx.delete(userTokens).where(eq(userTokens.userId, user.id));
      await this.sessions.endAll(tx, user.id);
      await this.audit.record(tx, client, {
        action: 'password.changed',
        actor: { id: user.id, name: user.displayName },
        details: { via: 'link' },
      });
    });
  }

  async newPasswordHash(password: string, user: UserRow): Promise<string> {
    if (isWeakPassword(password, [user.email, user.username, user.displayName])) {
      throw new ProblemException(422, 'weak_password', 'This password is too easy to guess');
    }
    return hashPassword(password);
  }

  /** Checks an app code or a recovery code, and uses it up. Null means it is wrong. */
  private async checkSecondFactor(
    tx: TenantTransaction,
    user: UserRow,
    code: string,
  ): Promise<boolean | null> {
    if (!user.totpSecret) return null;
    if (/^\d{6}$/.test(code)) {
      const step = matchTotp(open(user.totpSecret, this.config.APP_KEY, user.id), code);
      if (step === null) return null;
      const accepted = await tx
        .update(users)
        .set({ totpLastStep: step })
        .where(and(eq(users.id, user.id), lt(users.totpLastStep, step)))
        .returning({ id: users.id });
      return accepted.length > 0 ? false : null;
    }
    const used = await tx
      .delete(recoveryCodes)
      .where(
        and(
          eq(recoveryCodes.userId, user.id),
          eq(recoveryCodes.codeHash, hashToken(normalizeRecoveryCode(code))),
        ),
      )
      .returning({ userId: recoveryCodes.userId });
    return used.length > 0 ? true : null;
  }

  private async signIn(tx: TenantTransaction, user: UserRow, client: ClientInfo): Promise<string> {
    // Locks the row and checks again: the account may have just been disabled.
    const active = await tx
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(
        and(
          eq(users.id, user.id),
          eq(users.status, 'active'),
          eq(users.passwordHash, user.passwordHash ?? ''),
        ),
      )
      .returning({ id: users.id });
    if (active.length === 0) throw invalidLogin();
    const token = await this.sessions.start(tx, user.id, client);
    await this.audit.record(tx, client, {
      action: 'login.succeeded',
      actor: { id: user.id, name: user.displayName },
    });
    return token;
  }

  private async recordFailure(
    user: UserRow | undefined,
    client: ClientInfo,
    step: 'password' | 'two_factor',
  ): Promise<void> {
    await this.db.run((tx) =>
      this.audit.record(tx, client, {
        action: 'login.failed',
        // The typed name is not stored: people sometimes type their password there.
        target: user && { id: user.id, name: user.displayName },
        details: { step },
      }),
    );
  }
}

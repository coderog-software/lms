import { Inject, Injectable } from '@nestjs/common';
import { isStaff, type RecoveryCodes, type TwoFactorSetup } from '@coderog/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { recoveryCodes, users, userTokens } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { OrganizationReader } from '../organization/index.js';
import { currentTenant, TenantDb } from '../tenancy/index.js';
import { AuthService, passwordLimit, twoFactorLimit } from './auth.service.js';
import { verifyPassword } from './passwords.js';
import { type UserRow } from './people.js';
import { RateLimiter } from './rate-limiter.js';
import { open, seal } from './secret-box.js';
import { SessionsService } from './sessions.service.js';
import { hashToken } from './tokens.js';
import {
  base32,
  matchTotp,
  newRecoveryCodes,
  newTotpSecret,
  normalizeRecoveryCode,
  totpUri,
} from './totp.js';

/** What people do with their own account. */
@Injectable()
export class AccountService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  /** Signs out every other device. */
  async changePassword(
    auth: Auth,
    current: string,
    next: string,
    client: ClientInfo,
  ): Promise<void> {
    const user = await this.confirmPassword(auth, current);
    const passwordHash = await this.auth.newPasswordHash(next, user);
    await this.db.run(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(users.id, user.id));
      await tx.delete(userTokens).where(eq(userTokens.userId, user.id));
      await this.sessions.endAll(tx, user.id, auth.sessionId);
      await this.audit.record(tx, client, { action: 'password.changed', actor: actor(auth) });
    });
  }

  async revokeSession(auth: Auth, sessionId: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      if (!(await this.sessions.end(tx, auth.userId, sessionId))) {
        throw new ProblemException(404, 'session_not_found', 'This device is not signed in');
      }
      await this.audit.record(tx, client, { action: 'session.revoked', actor: actor(auth) });
    });
  }

  /** Stores a new secret that takes effect once enableTwoFactor() has seen a correct code. */
  async setUpTwoFactor(auth: Auth, password: string): Promise<TwoFactorSetup> {
    const user = await this.confirmPassword(auth, password);
    const secret = newTotpSecret();
    await this.db.run(async (tx) => {
      const updated = await tx
        .update(users)
        .set({ totpSecret: seal(secret, this.config.APP_KEY, user.id), totpLastStep: 0 })
        .where(and(eq(users.id, user.id), isNull(users.totpEnabledAt)))
        .returning({ id: users.id });
      if (updated.length === 0) throw alreadyEnabled();
    });
    const account = user.email ?? user.username ?? user.displayName;
    return { secret: base32(secret), uri: totpUri(secret, currentTenant().name, account) };
  }

  async enableTwoFactor(auth: Auth, code: string, client: ClientInfo): Promise<RecoveryCodes> {
    const limits = [twoFactorLimit(auth.userId)];
    await this.limiter.take(limits);
    const codes = newRecoveryCodes();
    await this.db.run(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, auth.userId)).for('update');
      if (user?.totpEnabledAt) throw alreadyEnabled();
      if (!user?.totpSecret) {
        throw new ProblemException(409, 'two_factor_not_started', 'Start the setup first');
      }
      const step = matchTotp(open(user.totpSecret, this.config.APP_KEY, user.id), code);
      if (step === null) throw new ProblemException(422, 'invalid_code', 'The code is not correct');
      await tx
        .update(users)
        .set({ totpEnabledAt: new Date(), totpLastStep: step })
        .where(eq(users.id, user.id));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id));
      await tx.insert(recoveryCodes).values(
        codes.map((value) => ({
          tenantId: currentTenant().id,
          userId: user.id,
          codeHash: hashToken(normalizeRecoveryCode(value)),
        })),
      );
      await this.sessions.endAll(tx, user.id, auth.sessionId);
      await this.audit.record(tx, client, { action: 'two_factor.enabled', actor: actor(auth) });
    });
    await this.limiter.giveBack(limits);
    return { recoveryCodes: codes };
  }

  async disableTwoFactor(auth: Auth, password: string, client: ClientInfo): Promise<void> {
    await this.confirmPassword(auth, password);
    await this.db.run(async (tx) => {
      const { staffTwoFactorRequired } = await this.organization.security(tx);
      if (staffTwoFactorRequired && isStaff(auth.info.assignments)) {
        throw new ProblemException(
          409,
          'two_factor_required_by_organization',
          'Your organization requires two-factor login',
        );
      }
      await tx
        .update(users)
        .set({ totpSecret: null, totpEnabledAt: null })
        .where(eq(users.id, auth.userId));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, auth.userId));
      await this.audit.record(tx, client, { action: 'two_factor.disabled', actor: actor(auth) });
    });
  }

  /** Someone at an unlocked computer must not be able to take the account over. */
  private async confirmPassword(auth: Auth, password: string): Promise<UserRow> {
    const limits = [passwordLimit(auth.userId)];
    await this.limiter.take(limits);
    const [user] = await this.db.run((tx) =>
      tx.select().from(users).where(eq(users.id, auth.userId)),
    );
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new ProblemException(422, 'wrong_password', 'The current password is not correct');
    }
    await this.limiter.giveBack(limits);
    return user;
  }
}

const actor = (auth: Auth) => ({ id: auth.userId, name: auth.displayName });

const alreadyEnabled = () =>
  new ProblemException(409, 'two_factor_already_enabled', 'Two-factor login is already on');

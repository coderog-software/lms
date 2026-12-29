import { Inject, Injectable } from '@nestjs/common';
import { isStaff, type DeviceList } from '@coderog/contracts';
import { and, desc, eq, gt, lt, ne, or } from 'drizzle-orm';
import { sessions, users } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import type { Access, Auth } from '../access/index.js';
import { OrganizationReader } from '../organization/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { type AssignedRole, People, toAssignment } from './people.js';
import { hashToken, newToken } from './tokens.js';

const DAY_MS = 86_400_000;
export const SESSION_MAX_AGE_MS = 30 * DAY_MS;
const IDLE_LIMIT_MS = 7 * DAY_MS;
/** Avoids a database write on every request. */
const TOUCH_INTERVAL_MS = 5 * 60_000;

@Injectable()
export class SessionsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(People) private readonly people: People,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
  ) {}

  /** Starts a session and returns the secret for the cookie. */
  async start(tx: TenantTransaction, userId: string, client: ClientInfo): Promise<string> {
    const idleSince = new Date(Date.now() - IDLE_LIMIT_MS);
    await tx
      .delete(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          or(lt(sessions.expiresAt, new Date()), lt(sessions.lastSeenAt, idleSince)),
        ),
      );
    const token = newToken();
    await tx.insert(sessions).values({
      tenantId: currentTenant().id,
      userId,
      tokenHash: hashToken(token),
      ipAddress: client.ipAddress,
      userAgent: client.userAgent,
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE_MS),
    });
    return token;
  }

  /** Finds the person behind a cookie, with their permissions as they are right now. */
  async authenticate(token: string): Promise<Auth | null> {
    return this.db.run(async (tx) => {
      const now = new Date();
      const [row] = await tx
        .select({
          session: sessions,
          user: users,
          staffTwoFactorRequired: this.organization.staffTwoFactorRequired,
        })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(
          and(
            eq(sessions.tokenHash, hashToken(token)),
            gt(sessions.expiresAt, now),
            gt(sessions.lastSeenAt, new Date(now.getTime() - IDLE_LIMIT_MS)),
            eq(users.status, 'active'),
          ),
        );
      if (!row) return null;
      const { session, user, staffTwoFactorRequired } = row;

      if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
        await tx.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, session.id));
      }
      const { access, assignments } = await this.people.access(tx, user.id);
      return toAuth(user, access, assignments, staffTwoFactorRequired, session.id, null);
    });
  }

  async list(auth: Auth): Promise<DeviceList> {
    const rows = await this.db.run((tx) =>
      tx
        .select()
        .from(sessions)
        .where(
          and(
            eq(sessions.userId, auth.userId),
            gt(sessions.expiresAt, new Date()),
            gt(sessions.lastSeenAt, new Date(Date.now() - IDLE_LIMIT_MS)),
          ),
        )
        .orderBy(desc(sessions.lastSeenAt)),
    );
    return {
      items: rows.map((row) => ({
        id: row.id,
        current: row.id === auth.sessionId,
        userAgent: row.userAgent,
        ipAddress: row.ipAddress,
        createdAt: row.createdAt.toISOString(),
        lastSeenAt: row.lastSeenAt.toISOString(),
      })),
    };
  }

  /** Ends one of the person's own sessions. Returns false when it is not theirs. */
  async end(tx: TenantTransaction, userId: string, sessionId: string): Promise<boolean> {
    const ended = await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), eq(sessions.id, sessionId)))
      .returning({ id: sessions.id });
    return ended.length > 0;
  }

  async endAll(tx: TenantTransaction, userId: string, except?: string): Promise<void> {
    await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), except ? ne(sessions.id, except) : undefined));
  }
}

/** The person of this request, as the rest of the system sees them. */
export function toAuth(
  user: typeof users.$inferSelect,
  access: Access,
  assignments: AssignedRole[],
  staffTwoFactorRequired: boolean,
  sessionId: string,
  apiKey: Auth['apiKey'],
): Auth {
  const twoFactorEnabled = user.totpEnabledAt !== null;
  return {
    userId: user.id,
    displayName: user.displayName,
    sessionId,
    apiKey,
    access,
    info: {
      user: {
        id: user.id,
        displayName: user.displayName,
        email: user.email,
        username: user.username,
        twoFactorEnabled,
      },
      permissions: access.held(),
      assignments: assignments.map(toAssignment),
      twoFactorSetupRequired: staffTwoFactorRequired && !twoFactorEnabled && isStaff(assignments),
    },
  };
}

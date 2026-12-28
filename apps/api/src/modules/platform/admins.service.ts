import { Inject, Injectable } from '@nestjs/common';
import type {
  AccessLink,
  NewPlatformAdmin,
  PlatformAdmin,
  PlatformAdminList,
  PlatformAdminUpdate,
} from '@coderog/contracts';
import { and, asc, eq, sql } from 'drizzle-orm';
import { platformAdmins, platformRecoveryCodes } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import { translateConflicts } from '../identity/index.js';
import { PlatformAuditService } from './platform-audit.service.js';
import type { PlatformAuth } from './platform-auth.js';
import { actor, PlatformAuthService } from './platform-auth.service.js';
import { PlatformDb, type PlatformTransaction } from './platform-db.js';

type AdminRow = typeof platformAdmins.$inferSelect;

/** Platform administrators, managed by super admins only. */
@Injectable()
export class AdminsService {
  constructor(
    @Inject(PlatformDb) private readonly db: PlatformDb,
    @Inject(PlatformAuthService) private readonly auth: PlatformAuthService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  async list(): Promise<PlatformAdminList> {
    const rows = await this.db.run((tx) =>
      tx
        .select()
        .from(platformAdmins)
        .orderBy(asc(platformAdmins.displayName), asc(platformAdmins.id)),
    );
    return { items: rows.map(toAdmin) };
  }

  async create(
    auth: PlatformAuth,
    input: NewPlatformAdmin,
    client: ClientInfo,
  ): Promise<{ admin: PlatformAdmin; accessLink: AccessLink }> {
    return translateConflicts(
      this.db.run(async (tx) => {
        const [row] = await tx.insert(platformAdmins).values(input).returning();
        await this.audit.record(tx, client, {
          action: 'admin.created',
          actor: actor(auth),
          target: { id: row!.id, name: row!.displayName },
          details: { role: input.role },
        });
        return { admin: toAdmin(row!), accessLink: await this.auth.createLink(tx, row!.id) };
      }),
      { platform_admins_email_key: ['email_taken', 'Another account uses this email address'] },
    );
  }

  async update(
    auth: PlatformAuth,
    id: string,
    { role, disabled }: PlatformAdminUpdate,
    client: ClientInfo,
  ): Promise<PlatformAdmin> {
    return this.db.run(async (tx) => {
      const row = await this.other(tx, auth, id);
      const status =
        disabled === undefined
          ? row.status
          : disabled
            ? 'disabled'
            : row.status !== 'disabled'
              ? row.status
              : row.passwordHash
                ? 'active'
                : 'invited';
      const [updated] = await tx
        .update(platformAdmins)
        .set({ role: role ?? row.role, status, updatedAt: new Date() })
        .where(eq(platformAdmins.id, id))
        .returning();
      if (status === 'disabled') await this.auth.signOutEverywhere(tx, id);
      await this.audit.record(tx, client, {
        action: 'admin.updated',
        actor: actor(auth),
        target: { id, name: row.displayName },
        details: { role: updated!.role, status },
      });
      return toAdmin(updated!);
    });
  }

  async createAccessLink(auth: PlatformAuth, id: string, client: ClientInfo): Promise<AccessLink> {
    return this.db.run(async (tx) => {
      const row = await this.other(tx, auth, id);
      if (row.status === 'disabled') {
        throw new ProblemException(409, 'user_disabled', 'Turn this account on first');
      }
      await this.audit.record(tx, client, {
        action: 'admin.access_link_created',
        actor: actor(auth),
        target: { id, name: row.displayName },
      });
      return this.auth.createLink(tx, id);
    });
  }

  async resetTwoFactor(auth: PlatformAuth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const row = await this.other(tx, auth, id);
      await tx
        .update(platformAdmins)
        .set({ totpSecret: null, totpEnabledAt: null })
        .where(eq(platformAdmins.id, id));
      await tx.delete(platformRecoveryCodes).where(eq(platformRecoveryCodes.adminId, id));
      await this.auth.signOutEverywhere(tx, id);
      await this.audit.record(tx, client, {
        action: 'admin.two_factor_reset',
        actor: actor(auth),
        target: { id, name: row.displayName },
      });
    });
  }

  /**
   * Super admins cannot change themselves, so one always remains. The lock and the second look stop
   * two of them from removing each other at the same moment.
   */
  private async other(tx: PlatformTransaction, auth: PlatformAuth, id: string): Promise<AdminRow> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(727003)`);
    const [self] = await tx
      .select({ id: platformAdmins.id })
      .from(platformAdmins)
      .where(
        and(
          eq(platformAdmins.id, auth.adminId),
          eq(platformAdmins.role, 'super_admin'),
          eq(platformAdmins.status, 'active'),
        ),
      );
    if (!self || id === auth.adminId) {
      throw new ProblemException(403, 'forbidden', 'You do not have permission to do this');
    }
    const [row] = await tx
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.id, id))
      .for('update');
    if (!row)
      throw new ProblemException(404, 'admin_not_found', 'This administrator does not exist');
    return row;
  }
}

const toAdmin = (row: AdminRow): PlatformAdmin => ({
  id: row.id,
  displayName: row.displayName,
  email: row.email,
  role: row.role,
  status: row.status,
  twoFactorEnabled: row.totpEnabledAt !== null,
  lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
});

import { Inject, Injectable } from '@nestjs/common';
import {
  PRESET_ROLE_KEYS,
  type CustomRole,
  type Permission,
  type RoleInput,
  type RoleList,
  type SecuritySettings,
} from '@coderog/contracts';
import { asc, count, eq } from 'drizzle-orm';
import { roleAssignments, roles } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import { type Auth, presetPermissions } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { OrganizationReader } from '../organization/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { translateConflicts } from './database-errors.js';
import { forbidden } from './delegation.js';

const CONFLICTS = {
  roles_name_idx: ['role_name_taken', 'Another role has this name'],
  role_assignments_tenant_id_role_id_fkey: ['role_in_use', 'People still have this role'],
} satisfies Record<string, [string, string]>;

@Injectable()
export class RolesService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(): Promise<RoleList> {
    const custom = await this.db.run((tx) => this.custom(tx));
    return {
      presets: PRESET_ROLE_KEYS.map((key) => ({ key, permissions: [...presetPermissions(key)] })),
      custom,
    };
  }

  async create(auth: Auth, input: RoleInput, client: ClientInfo): Promise<CustomRole> {
    checkHolds(auth, input.permissions);
    return translateConflicts(
      this.db.run(async (tx) => {
        const [row] = await tx
          .insert(roles)
          .values({ tenantId: currentTenant().id, ...input })
          .returning();
        await this.audit.record(tx, client, {
          action: 'role.created',
          actor: actor(auth),
          target: { id: row!.id, name: row!.name },
          details: { permissions: input.permissions },
        });
        return this.one(tx, row!.id);
      }),
      CONFLICTS,
    );
  }

  /** Affects everyone who has the role, so both the old and the new permissions must be held. */
  async update(auth: Auth, id: string, input: RoleInput, client: ClientInfo): Promise<CustomRole> {
    checkHolds(auth, input.permissions);
    return translateConflicts(
      this.db.run(async (tx) => {
        const before = await this.locked(tx, id);
        checkHolds(auth, before.permissions as Permission[]);
        await tx
          .update(roles)
          .set({ ...input, updatedAt: new Date() })
          .where(eq(roles.id, id));
        await this.audit.record(tx, client, {
          action: 'role.updated',
          actor: actor(auth),
          target: { id, name: input.name },
          details: {
            added: input.permissions.filter((item) => !before.permissions.includes(item)),
            removed: before.permissions.filter(
              (item) => !input.permissions.includes(item as Permission),
            ),
          },
        });
        return this.one(tx, id);
      }),
      CONFLICTS,
    );
  }

  async delete(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await translateConflicts(
      this.db.run(async (tx) => {
        const role = await this.locked(tx, id);
        checkHolds(auth, role.permissions as Permission[]);
        await tx.delete(roles).where(eq(roles.id, id));
        await this.audit.record(tx, client, {
          action: 'role.deleted',
          actor: actor(auth),
          target: { id, name: role.name },
        });
      }),
      CONFLICTS,
    );
  }

  security(): Promise<SecuritySettings> {
    return this.db.run((tx) => this.organization.security(tx));
  }

  async updateSecurity(
    auth: Auth,
    input: SecuritySettings,
    client: ClientInfo,
  ): Promise<SecuritySettings> {
    return this.db.run(async (tx) => {
      await this.organization.updateSecurity(tx, input);
      await this.audit.record(tx, client, {
        action: 'security.updated',
        actor: actor(auth),
        details: { ...input },
      });
      return input;
    });
  }

  private async locked(tx: TenantTransaction, id: string) {
    const [role] = await tx.select().from(roles).where(eq(roles.id, id)).for('update');
    if (!role) throw new ProblemException(404, 'role_not_found', 'This role does not exist');
    return role;
  }

  private async one(tx: TenantTransaction, id: string): Promise<CustomRole> {
    return (await this.custom(tx)).find((role) => role.id === id)!;
  }

  private async custom(tx: TenantTransaction): Promise<CustomRole[]> {
    const rows = await tx
      .select({ role: roles, memberCount: count(roleAssignments.id) })
      .from(roles)
      .leftJoin(roleAssignments, eq(roleAssignments.roleId, roles.id))
      .groupBy(roles.id)
      .orderBy(asc(roles.name));
    return rows.map(({ role, memberCount }) => ({
      id: role.id,
      name: role.name,
      description: role.description,
      permissions: role.permissions as Permission[],
      memberCount,
    }));
  }
}

function checkHolds(auth: Auth, permissions: readonly Permission[]): void {
  if (!auth.access.hasEverywhere('roles.manage')) throw forbidden();
  // Ownership only comes with the owner role, so there is one place to look for owners.
  if (permissions.includes('organization.own')) throw forbidden();
  if (!permissions.every((permission) => auth.access.hasEverywhere(permission))) throw forbidden();
}

const actor = (auth: Auth) => ({ id: auth.userId, name: auth.displayName });

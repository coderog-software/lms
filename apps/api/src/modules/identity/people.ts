import { Inject, Injectable } from '@nestjs/common';
import {
  PRESET_ROLES,
  type Assignment,
  type Permission,
  type PresetRoleKey,
} from '@coderog/contracts';
import { asc, eq, inArray } from 'drizzle-orm';
import { roleAssignments, roles, type users } from '../../database/schema.js';
import { Access, presetPermissions } from '../access/index.js';
import { OrganizationReader, type OrgUnitSummary } from '../organization/index.js';
import type { TenantTransaction } from '../tenancy/index.js';

export type UserRow = typeof users.$inferSelect;

export interface AssignedRole extends Assignment {
  permissions: readonly Permission[];
}

export interface PersonAccess {
  assignments: AssignedRole[];
  access: Access;
}

/** Works out what people may do from their role assignments. */
@Injectable()
export class People {
  constructor(@Inject(OrganizationReader) private readonly organization: OrganizationReader) {}

  async access(tx: TenantTransaction, userId: string): Promise<PersonAccess> {
    const all = await this.accessOf(tx, [userId]);
    return all.get(userId) ?? { assignments: [], access: Access.from([], []) };
  }

  async accessOf(tx: TenantTransaction, userIds: string[]): Promise<Map<string, PersonAccess>> {
    if (userIds.length === 0) return new Map();
    const units = await this.organization.units(tx);
    const names = new Map(units.map((unit) => [unit.id, unit.name]));
    const rows = await tx
      .select({ assignment: roleAssignments, roleName: roles.name, permissions: roles.permissions })
      .from(roleAssignments)
      .leftJoin(roles, eq(roles.id, roleAssignments.roleId))
      .where(inArray(roleAssignments.userId, userIds))
      .orderBy(asc(roleAssignments.id));

    const grouped = new Map<string, AssignedRole[]>(userIds.map((id) => [id, []]));
    for (const { assignment, roleName, permissions } of rows) {
      const { id, preset, roleId, orgUnitId } = assignment;
      grouped.get(assignment.userId)?.push({
        id,
        preset: preset as PresetRoleKey | null,
        roleId,
        roleName,
        orgUnitId,
        orgUnitName: orgUnitId ? (names.get(orgUnitId) ?? null) : null,
        permissions: preset ? presetPermissions(preset) : ((permissions ?? []) as Permission[]),
      });
    }
    return new Map(
      [...grouped].map(([id, assignments]) => [
        id,
        { assignments, access: Access.from(assignments, units) },
      ]),
    );
  }

  units(tx: TenantTransaction): Promise<OrgUnitSummary[]> {
    return this.organization.units(tx);
  }
}

/** Custom roles count as staff: they exist to give someone extra permissions. */
export const isStaff = (assignments: readonly Assignment[]): boolean =>
  assignments.some(({ preset }) => preset === null || PRESET_ROLES[preset].staff);

export const toAssignment = (role: AssignedRole): Assignment => ({
  id: role.id,
  preset: role.preset,
  roleId: role.roleId,
  roleName: role.roleName,
  orgUnitId: role.orgUnitId,
  orgUnitName: role.orgUnitName,
});

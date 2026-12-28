import { Inject, Injectable } from '@nestjs/common';
import { type Assignment, type Permission, type PresetRoleKey } from '@coderog/contracts';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { orgUnits, roleAssignments, roles, type users } from '../../database/schema.js';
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
    const rows = await tx
      .select({
        assignment: roleAssignments,
        roleName: roles.name,
        permissions: roles.permissions,
        unit: { id: orgUnits.id, parentId: orgUnits.parentId, name: orgUnits.name },
        hasUnitsBelow: sql<boolean>`EXISTS (SELECT 1 FROM ${orgUnits} below
          WHERE below.parent_id = ${roleAssignments.orgUnitId})`,
      })
      .from(roleAssignments)
      .leftJoin(roles, eq(roles.id, roleAssignments.roleId))
      .leftJoin(orgUnits, eq(orgUnits.id, roleAssignments.orgUnitId))
      .where(inArray(roleAssignments.userId, userIds))
      .orderBy(asc(roleAssignments.id));

    // This runs for every request. Most people belong to a branch with nothing below it, and then
    // the tree is not needed.
    const units = rows.some(({ hasUnitsBelow }) => hasUnitsBelow)
      ? await this.organization.units(tx)
      : rows.flatMap(({ unit }) => (unit ? [unit] : []));

    const grouped = new Map<string, AssignedRole[]>(userIds.map((id) => [id, []]));
    for (const { assignment, roleName, permissions, unit } of rows) {
      const { id, preset, roleId, orgUnitId } = assignment;
      grouped.get(assignment.userId)?.push({
        id,
        preset: preset as PresetRoleKey | null,
        roleId,
        roleName,
        orgUnitId,
        orgUnitName: unit?.name ?? null,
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

export const toAssignment = (role: AssignedRole): Assignment => ({
  id: role.id,
  preset: role.preset,
  roleId: role.roleId,
  roleName: role.roleName,
  orgUnitId: role.orgUnitId,
  orgUnitName: role.orgUnitName,
});

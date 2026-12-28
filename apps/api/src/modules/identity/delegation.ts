import {
  presetRole,
  type Assignment,
  type NewAssignment,
  type Permission,
} from '@coderog/contracts';
import { ProblemException } from '../../http/problem.js';
import { Access, type Auth, contains, type OrgUnitNode } from '../access/index.js';
import type { PersonAccess } from './people.js';

/**
 * The rules that stop people from gaining power through other accounts: nobody can give a
 * permission they don't have, and nobody can change an account that can do more than their own.
 */

export const forbidden = () =>
  new ProblemException(403, 'forbidden', 'You do not have permission to do this');

export function canSee(auth: Auth, target: PersonAccess): boolean {
  const reach = auth.access.where('users.read');
  if (reach === 'all') return true;
  return target.assignments.some(({ orgUnitId }) => orgUnitId !== null && reach.has(orgUnitId));
}

/** Changing an account can mean taking it over, so all of it must be within reach. */
export function canManage(auth: Auth, targetId: string, target: PersonAccess): boolean {
  const reach = auth.access.where('users.manage');
  return (
    targetId !== auth.userId &&
    canSee(auth, target) &&
    (reach === 'all' ||
      (target.assignments.length > 0 && contains(reach, target.access.presence))) &&
    auth.access.covers(target.access)
  );
}

export function canGive(
  auth: Auth,
  role: { permissions: readonly Permission[] },
  orgUnitId: string | null,
  units: readonly OrgUnitNode[],
): boolean {
  const given = Access.from([{ permissions: role.permissions, orgUnitId }], units);
  return contains(auth.access.where('roles.assign'), given.presence) && auth.access.covers(given);
}

export function checkScope(assignment: NewAssignment, units: readonly OrgUnitNode[]): void {
  const { role, orgUnitId } = assignment;
  if (orgUnitId !== null && !units.some((unit) => unit.id === orgUnitId)) {
    throw new ProblemException(422, 'org_unit_not_found', 'This branch does not exist');
  }
  if ('preset' in role && orgUnitId !== null && presetRole(role.preset).scope === 'tenant') {
    throw new ProblemException(
      422,
      'role_needs_whole_organization',
      'This role applies to the whole organization',
    );
  }
}

export const isOwner = (assignments: readonly Assignment[]): boolean =>
  assignments.some(({ preset }) => preset === 'owner');

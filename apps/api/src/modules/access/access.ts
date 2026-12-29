import {
  PERMISSIONS,
  presetRole,
  TENANT_WIDE_PERMISSIONS,
  type Permission,
  type PresetRoleKey,
} from '@coderog/contracts';

export interface Grant {
  permissions: readonly Permission[];
  orgUnitId: string | null;
}

export interface OrgUnitNode {
  id: string;
  parentId: string | null;
}

/** The whole organization, or these units (already including everything below them). */
export type Reach = 'all' | ReadonlySet<string>;

const NOWHERE: Reach = new Set();

/**
 * What a person may do, and where. Built once for each request from their role
 * assignments, so a changed role takes effect immediately.
 */
export class Access {
  private constructor(
    private readonly reach: ReadonlyMap<Permission, Reach>,
    /** Everywhere the person's roles apply, including roles without permissions. */
    readonly presence: Reach,
  ) {}

  static from(grants: readonly Grant[], units: readonly OrgUnitNode[]): Access {
    const children = new Map<string | null, string[]>();
    for (const unit of units) {
      children.set(unit.parentId, [...(children.get(unit.parentId) ?? []), unit.id]);
    }
    const subtree = (root: string): Set<string> => {
      const found = new Set<string>();
      const queue = [root];
      for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
        if (found.has(id)) continue;
        found.add(id);
        queue.push(...(children.get(id) ?? []));
      }
      return found;
    };
    const join = (a: Reach, b: Reach): Reach =>
      a === 'all' || b === 'all' ? 'all' : new Set([...a, ...b]);

    const reach = new Map<Permission, Reach>();
    let presence: Reach = NOWHERE;
    for (const grant of grants) {
      const where: Reach = grant.orgUnitId === null ? 'all' : subtree(grant.orgUnitId);
      presence = join(presence, where);
      for (const permission of grant.permissions) {
        if (where !== 'all' && TENANT_WIDE_PERMISSIONS.includes(permission)) continue;
        reach.set(permission, join(reach.get(permission) ?? NOWHERE, where));
      }
    }
    return new Access(reach, presence);
  }

  /** Where the person holds a permission. */
  where(permission: Permission): Reach {
    return this.reach.get(permission) ?? NOWHERE;
  }

  /** Holds the permission somewhere. The service must still limit the work to `where()`. */
  hasAnywhere(permission: Permission): boolean {
    return this.reach.has(permission);
  }

  hasEverywhere(permission: Permission): boolean {
    return this.where(permission) === 'all';
  }

  /** Everything `other` can do, this person can do in the same places. */
  covers(other: Access): boolean {
    return PERMISSIONS.every((permission) =>
      contains(this.where(permission), other.where(permission)),
    );
  }

  /** The same person with only some of the permissions, in the same places. */
  limitedTo(permissions: readonly Permission[]): Access {
    const reach = new Map([...this.reach].filter(([name]) => permissions.includes(name)));
    return new Access(reach, this.presence);
  }

  held(): Permission[] {
    return PERMISSIONS.filter((permission) => this.reach.has(permission));
  }
}

/** Whether every place in `inner` is also in `outer`. */
export function contains(outer: Reach, inner: Reach): boolean {
  if (outer === 'all') return true;
  if (inner === 'all') return false;
  return [...inner].every((id) => outer.has(id));
}

export const presetPermissions = (key: string): readonly Permission[] =>
  presetRole(key as PresetRoleKey).permissions;

/**
 * Everything a role can allow. Code checks these, never role names. Later modules add
 * their own, together with the preset roles that should have them.
 */
export const PERMISSIONS = [
  'organization.own',
  'organization.manage',
  'branches.manage',
  'security.manage',
  'users.read',
  'users.manage',
  'roles.read',
  'roles.assign',
  'roles.manage',
  'audit.read',
  'courses.create',
  'courses.manage',
  'enrollments.manage',
  'announcements.publish',
  'finance.read',
  'finance.manage',
  'finance.settings',
  'reports.read',
  'reports.manage',
  'messages.manage',
  'integrations.manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** These only make sense for the whole organization, so a branch role does not give them. */
export const TENANT_WIDE_PERMISSIONS: readonly Permission[] = [
  'organization.own',
  'organization.manage',
  'branches.manage',
  'security.manage',
  'roles.manage',
  'audit.read',
  'finance.settings',
  'messages.manage',
  'integrations.manage',
];

/** A key for another system never gets these: with them it could give itself more rights. */
export const NEVER_FOR_API_KEYS: readonly Permission[] = [
  'organization.own',
  'security.manage',
  'roles.manage',
  'integrations.manage',
];

interface PresetRole {
  permissions: readonly Permission[];
  /** `tenant`: always the whole organization. `any`: may be limited to a branch. */
  scope: 'tenant' | 'any';
  /** Staff can be made to use two-factor login. */
  staff: boolean;
}

const everythingButOwnership = PERMISSIONS.filter((p) => p !== 'organization.own');

/** Roles that come with CodeROG. They cannot be edited, but they can be copied. */
export const PRESET_ROLES = {
  owner: { permissions: PERMISSIONS, scope: 'tenant', staff: true },
  admin: { permissions: everythingButOwnership, scope: 'tenant', staff: true },
  branch_manager: {
    permissions: [
      'users.read',
      'users.manage',
      'roles.read',
      'roles.assign',
      'courses.create',
      'courses.manage',
      'enrollments.manage',
      'announcements.publish',
      'finance.read',
      'finance.manage',
      'reports.read',
      'reports.manage',
    ],
    scope: 'any',
    staff: true,
  },
  academic_coordinator: {
    permissions: [
      'users.read',
      'roles.read',
      'courses.create',
      'courses.manage',
      'enrollments.manage',
      'announcements.publish',
      'reports.read',
      'reports.manage',
    ],
    scope: 'any',
    staff: true,
  },
  /** Teachers also run the courses they are named on, whatever their permissions are. */
  teacher: { permissions: ['courses.create'], scope: 'any', staff: true },
  assistant_teacher: { permissions: [], scope: 'any', staff: true },
  accountant: {
    permissions: ['users.read', 'finance.read', 'finance.manage', 'finance.settings'],
    scope: 'any',
    staff: true,
  },
  support_staff: {
    permissions: ['users.read', 'users.manage', 'roles.read', 'roles.assign', 'enrollments.manage'],
    scope: 'any',
    staff: true,
  },
  student: { permissions: [], scope: 'any', staff: false },
  parent: { permissions: [], scope: 'any', staff: false },
} as const satisfies Record<string, PresetRole>;

export type PresetRoleKey = keyof typeof PRESET_ROLES;
export const PRESET_ROLE_KEYS = Object.keys(PRESET_ROLES) as PresetRoleKey[];

export const presetRole = (key: PresetRoleKey): PresetRole => PRESET_ROLES[key];

/** Custom roles count as staff: they exist to give someone extra permissions. */
export const isStaff = (assignments: readonly { preset: PresetRoleKey | null }[]): boolean =>
  assignments.some(({ preset }) => preset === null || PRESET_ROLES[preset].staff);

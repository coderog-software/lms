import { z } from 'zod';
import { PASSWORD_MIN_LENGTH } from './limits.js';
import { PERMISSIONS, PRESET_ROLE_KEYS, type PresetRoleKey } from './permissions.js';
import { localeSchema } from './site.js';

export const permissionSchema = z.enum(PERMISSIONS);
export const presetRoleKeySchema = z.enum(PRESET_ROLE_KEYS as [PresetRoleKey, ...PresetRoleKey[]]);

const displayNameSchema = z.string().trim().min(1).max(200);
const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
/** Also fits a student number. It cannot contain @, so it never looks like an email address. */
const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N}._/-]{1,63}$/u);
export const newPasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(128);
export const tokenSchema = z.string().min(20).max(200);

// --- Signing in -------------------------------------------------------------

export const loginSchema = z.object({
  /** Email address, username or student number. */
  identifier: z.string().trim().toLowerCase().min(1).max(254),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const twoFactorLoginSchema = z.object({
  challenge: tokenSchema,
  /** Six digits from the app, or a recovery code. */
  code: z.string().trim().min(6).max(20),
});
export type TwoFactorLoginInput = z.infer<typeof twoFactorLoginSchema>;

export const loginResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('signed_in') }),
  z.object({ status: z.literal('two_factor_required'), challenge: z.string() }),
]);
export type LoginResult = z.infer<typeof loginResultSchema>;

export const passwordResetRequestSchema = z.object({ email: emailSchema });
export const passwordSetSchema = z.object({ token: tokenSchema, password: newPasswordSchema });
export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: newPasswordSchema,
});

// --- Roles ------------------------------------------------------------------

export const roleRefSchema = z.union([
  z.object({ preset: presetRoleKeySchema }).strict(),
  z.object({ roleId: z.uuid() }).strict(),
]);
export type RoleRef = z.infer<typeof roleRefSchema>;

export const newAssignmentSchema = z.object({
  role: roleRefSchema,
  /** A country, region or branch. Null means the whole organization. */
  orgUnitId: z.uuid().nullable(),
});
export type NewAssignment = z.infer<typeof newAssignmentSchema>;

export const assignmentSchema = z.object({
  id: z.uuid(),
  preset: presetRoleKeySchema.nullable(),
  roleId: z.uuid().nullable(),
  /** Name of a custom role. Preset names are translated by the interface. */
  roleName: z.string().nullable(),
  orgUnitId: z.uuid().nullable(),
  orgUnitName: z.string().nullable(),
});
export type Assignment = z.infer<typeof assignmentSchema>;

export const roleInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''),
  permissions: z
    .array(permissionSchema)
    .max(200)
    .transform((list) => [...new Set(list)].sort()),
});
export type RoleInput = z.infer<typeof roleInputSchema>;

export const customRoleSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  permissions: z.array(permissionSchema),
  memberCount: z.number().int(),
});
export type CustomRole = z.infer<typeof customRoleSchema>;

export const roleListSchema = z.object({
  presets: z.array(z.object({ key: presetRoleKeySchema, permissions: z.array(permissionSchema) })),
  custom: z.array(customRoleSchema),
});
export type RoleList = z.infer<typeof roleListSchema>;

/** The roles and places that the signed-in person may give to others. */
export const assignableSchema = z.object({
  wholeOrganization: z.boolean(),
  orgUnits: z.array(z.object({ id: z.uuid(), name: z.string(), kind: z.string() })),
  presets: z.array(presetRoleKeySchema),
  custom: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type Assignable = z.infer<typeof assignableSchema>;

// --- The signed-in person ----------------------------------------------------

export const sessionInfoSchema = z.object({
  user: z.object({
    id: z.uuid(),
    displayName: z.string(),
    email: z.string().nullable(),
    username: z.string().nullable(),
    twoFactorEnabled: z.boolean(),
  }),
  /** Permissions held anywhere, for deciding what to show. The server checks each action. */
  permissions: z.array(permissionSchema),
  assignments: z.array(assignmentSchema),
  /** True until a staff member finishes the two-factor setup that the organization requires. */
  twoFactorSetupRequired: z.boolean(),
});
export type SessionInfo = z.infer<typeof sessionInfoSchema>;

export const deviceSchema = z.object({
  id: z.uuid(),
  current: z.boolean(),
  userAgent: z.string(),
  ipAddress: z.string(),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
});
export const deviceListSchema = z.object({ items: z.array(deviceSchema) });
export type DeviceList = z.infer<typeof deviceListSchema>;

export const twoFactorSetupSchema = z.object({ secret: z.string(), uri: z.string() });
export type TwoFactorSetup = z.infer<typeof twoFactorSetupSchema>;
export const passwordConfirmSchema = z.object({ password: z.string().min(1).max(128) });
export const twoFactorCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});
export const recoveryCodesSchema = z.object({ recoveryCodes: z.array(z.string()) });
export type RecoveryCodes = z.infer<typeof recoveryCodesSchema>;

export const securitySettingsSchema = z.object({ staffTwoFactorRequired: z.boolean() });
export type SecuritySettings = z.infer<typeof securitySettingsSchema>;

// --- People -----------------------------------------------------------------

export const userStatusSchema = z.enum(['invited', 'active', 'disabled']);
export type UserStatus = z.infer<typeof userStatusSchema>;

export const newUserSchema = z
  .object({
    displayName: displayNameSchema,
    email: emailSchema.nullable().default(null),
    username: usernameSchema.nullable().default(null),
    locale: localeSchema.nullable().default(null),
    assignments: z.array(newAssignmentSchema).min(1).max(20),
  })
  .refine((user) => user.email || user.username, {
    path: ['email'],
    message: 'Give an email address or a username',
  });
export type NewUser = z.infer<typeof newUserSchema>;

export const userUpdateSchema = z.object({
  displayName: displayNameSchema.optional(),
  email: emailSchema.nullable().optional(),
  username: usernameSchema.nullable().optional(),
  disabled: z.boolean().optional(),
});
export type UserUpdate = z.infer<typeof userUpdateSchema>;

export const userSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  email: z.string().nullable(),
  username: z.string().nullable(),
  status: userStatusSchema,
  twoFactorEnabled: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
  assignments: z.array(assignmentSchema),
  /** Whether the signed-in person may change this account. */
  canManage: z.boolean(),
});
export type User = z.infer<typeof userSchema>;

export const userListQuerySchema = z.object({
  search: z.string().trim().max(100).default(''),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;
export const userListSchema = z.object({
  items: z.array(userSchema),
  nextCursor: z.uuid().nullable(),
});
export type UserList = z.infer<typeof userListSchema>;

/** A one-time link for choosing a password, to hand over when email is not possible. */
export const accessLinkSchema = z.object({ url: z.url(), expiresAt: z.iso.datetime() });
export type AccessLink = z.infer<typeof accessLinkSchema>;

// --- Activity log -----------------------------------------------------------

export const auditListQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;

export const AUDIT_ACTIONS = [
  'login.succeeded',
  'login.failed',
  'logout',
  'password.reset_requested',
  'password.changed',
  'two_factor.enabled',
  'two_factor.disabled',
  'two_factor.recovery_code_used',
  'session.revoked',
  'user.created',
  'user.updated',
  'user.disabled',
  'user.enabled',
  'user.access_link_created',
  'user.two_factor_reset',
  'role.created',
  'role.updated',
  'role.deleted',
  'role.assigned',
  'role.unassigned',
  'security.updated',
  'organization.updated',
  'organization.logo_changed',
  'organization.deletion_planned',
  'organization.deletion_cancelled',
  'branch.created',
  'branch.updated',
  'branch.deleted',
  'user.profile_updated',
  'guardian.added',
  'guardian.removed',
  'course.created',
  'course.updated',
  'course.deleted',
  'course.teacher_added',
  'course.teacher_removed',
  'enrollment.added',
  'enrollment.removed',
  'class.created',
  'class.updated',
  'class.deleted',
  'class.teacher_added',
  'class.teacher_removed',
  'class.student_added',
  'class.student_removed',
  'session.added',
  'session.cancelled',
  'session.restored',
  'session.moved',
  'session.deleted',
  'announcement.published',
  'announcement.deleted',
  'file.infected',
  'assessment.created',
  'assessment.updated',
  'assessment.deleted',
  'assessment.exception',
  'submission.marked',
  'submission.extended',
  'fee.created',
  'fee.updated',
  'coupon.created',
  'coupon.updated',
  'scholarship.given',
  'scholarship.ended',
  'extension.given',
  'extension.ended',
  'invoice.created',
  'invoice.credited',
  'invoice.voided',
  'payment.recorded',
  'payment.approved',
  'payment.rejected',
  'payment.refunded',
  'payment.allocated',
  'card.added',
  'card.removed',
  'finance.settings_updated',
  'finance.gateway_updated',
  'messages.settings_updated',
  'messages.channel_updated',
  'messages.template_updated',
  'user.contact_updated',
  'term.created',
  'term.updated',
  'term.deleted',
  'term.published',
  'term.withdrawn',
  'reports.settings_updated',
  'certificate.issued',
  'certificate.revoked',
  'data.exported',
  'api_key.created',
  'api_key.deleted',
  'webhook.created',
  'webhook.updated',
  'webhook.deleted',
  'integration.updated',
  'integration.connected',
  'integration.disconnected',
  'domain.added',
  'domain.verified',
  'domain.removed',
  'domain.preferred',
] as const;
export const auditActionSchema = z.enum(AUDIT_ACTIONS);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const auditEntrySchema = z.object({
  id: z.uuid(),
  action: auditActionSchema,
  actorName: z.string().nullable(),
  targetName: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
  ipAddress: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export const auditListSchema = z.object({
  items: z.array(auditEntrySchema),
  nextCursor: z.uuid().nullable(),
});
export type AuditList = z.infer<typeof auditListSchema>;

/** `accessLink` is null when the invitation goes out by email. */
export const newUserResultSchema = z.object({
  user: userSchema,
  accessLink: accessLinkSchema.nullable(),
});
export type NewUserResult = z.infer<typeof newUserResultSchema>;

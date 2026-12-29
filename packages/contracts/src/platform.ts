import { z } from 'zod';
import { newPasswordSchema, tokenSchema, userStatusSchema, accessLinkSchema } from './accounts.js';
import { RESERVED_SLUGS } from './limits.js';
import { organizationNameSchema } from './organization.js';
import { currencySchema, localeSchema, tenantTypeSchema, timeZoneSchema } from './site.js';

const personNameSchema = z.string().trim().min(1).max(200);
const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** The first part of an organization's address, such as `sunrise` in sunrise.example.com. */
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/)
  .refine((slug) => !RESERVED_SLUGS.includes(slug));

export const newOrganizationSchema = z.object({
  name: organizationNameSchema,
  slug: slugSchema,
  type: tenantTypeSchema,
  locale: localeSchema,
  timeZone: timeZoneSchema,
  currency: currencySchema,
  ownerName: personNameSchema,
  ownerEmail: emailSchema,
});
export type NewOrganization = z.infer<typeof newOrganizationSchema>;

export const signupConfirmSchema = z.object({
  token: tokenSchema,
  password: newPasswordSchema,
  /** Another address, when someone else took the first choice in the meantime. */
  slug: slugSchema.optional(),
});
export type SignupConfirm = z.infer<typeof signupConfirmSchema>;
export const signupResultSchema = z.object({ url: z.url() });
export type SignupResult = z.infer<typeof signupResultSchema>;

export const platformRoleSchema = z.enum(['super_admin', 'platform_admin']);
export type PlatformRole = z.infer<typeof platformRoleSchema>;

export const platformSessionSchema = z.object({
  user: z.object({
    id: z.uuid(),
    displayName: z.string(),
    email: z.string(),
    twoFactorEnabled: z.boolean(),
  }),
  role: platformRoleSchema,
  /** Always required here. True until it is set up. */
  twoFactorSetupRequired: z.boolean(),
});
export type PlatformSession = z.infer<typeof platformSessionSchema>;

export const organizationStatusSchema = z.enum(['active', 'suspended']);
export type OrganizationStatus = z.infer<typeof organizationStatusSchema>;

export const organizationSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  type: tenantTypeSchema,
  status: organizationStatusSchema,
  url: z.url(),
  createdAt: z.iso.datetime(),
});
export type Organization = z.infer<typeof organizationSchema>;

export const organizationListQuerySchema = z.object({
  search: z.string().trim().max(100).default(''),
  status: organizationStatusSchema.optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type OrganizationListQuery = z.infer<typeof organizationListQuerySchema>;
export const organizationListSchema = z.object({
  items: z.array(organizationSchema),
  nextCursor: z.uuid().nullable(),
});
export type OrganizationList = z.infer<typeof organizationListSchema>;

export const organizationDetailSchema = organizationSchema.extend({
  statusNote: z.string(),
  /** When everything will be deleted, if somebody asked for that. */
  deletionAt: z.iso.datetime().nullable(),
  domains: z.array(z.object({ hostname: z.string(), verified: z.boolean() })),
  /** Totals only. The platform never sees the people behind them. */
  usage: z.object({
    activePeople: z.number().int(),
    invitedPeople: z.number().int(),
    branches: z.number().int(),
    lastLoginAt: z.iso.datetime().nullable(),
  }),
});
export type OrganizationDetail = z.infer<typeof organizationDetailSchema>;

/** `accessLink` is null when the owner's invitation goes out by email. */
export const newOrganizationResultSchema = z.object({
  organization: organizationDetailSchema,
  accessLink: accessLinkSchema.nullable(),
});
export type NewOrganizationResult = z.infer<typeof newOrganizationResultSchema>;

export const organizationStatusChangeSchema = z.object({
  status: organizationStatusSchema,
  note: z.string().trim().max(500).default(''),
});
export type OrganizationStatusChange = z.infer<typeof organizationStatusChangeSchema>;

/** The name of the organization, typed again. */
export const organizationDeletionSchema = z.object({ name: z.string().trim().max(200) });
export type OrganizationDeletion = z.infer<typeof organizationDeletionSchema>;

export const platformOverviewSchema = z.object({
  active: z.number().int(),
  suspended: z.number().int(),
  newThisMonth: z.number().int(),
});
export type PlatformOverview = z.infer<typeof platformOverviewSchema>;

export const newPlatformAdminSchema = z.object({
  displayName: personNameSchema,
  email: emailSchema,
  role: platformRoleSchema,
});
export type NewPlatformAdmin = z.infer<typeof newPlatformAdminSchema>;
export const platformAdminUpdateSchema = z.object({
  role: platformRoleSchema.optional(),
  disabled: z.boolean().optional(),
});
export type PlatformAdminUpdate = z.infer<typeof platformAdminUpdateSchema>;
export const platformAdminSchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  email: z.string(),
  role: platformRoleSchema,
  status: userStatusSchema,
  twoFactorEnabled: z.boolean(),
  lastLoginAt: z.iso.datetime().nullable(),
});
export type PlatformAdmin = z.infer<typeof platformAdminSchema>;
export const platformAdminListSchema = z.object({ items: z.array(platformAdminSchema) });
export type PlatformAdminList = z.infer<typeof platformAdminListSchema>;
export const newPlatformAdminResultSchema = z.object({
  admin: platformAdminSchema,
  accessLink: accessLinkSchema,
});
export type NewPlatformAdminResult = z.infer<typeof newPlatformAdminResultSchema>;

export const platformSettingsSchema = z.object({
  signupOpen: z.boolean(),
  /** What a new organization starts with. Null: everything, without limits. */
  defaultPlanId: z.uuid().nullable(),
  /** How long a new organization can use that plan before it has to pay. */
  trialDays: z.number().int().min(0).max(730),
  /** How long an organization can go on after its last paid day. */
  graceDays: z.number().int().min(0).max(365),
});
export type PlatformSettings = z.infer<typeof platformSettingsSchema>;
/** Sign-up also needs email, to confirm each address. */
export const platformSettingsViewSchema = platformSettingsSchema.extend({
  emailEnabled: z.boolean(),
});
export type PlatformSettingsView = z.infer<typeof platformSettingsViewSchema>;

export const PLATFORM_AUDIT_ACTIONS = [
  'login.succeeded',
  'login.failed',
  'logout',
  'password.changed',
  'two_factor.enabled',
  'two_factor.recovery_code_used',
  'organization.created',
  'organization.signed_up',
  'organization.suspended',
  'organization.reopened',
  'organization.deletion_planned',
  'organization.deletion_cancelled',
  'organization.deleted',
  'admin.created',
  'admin.updated',
  'admin.access_link_created',
  'admin.two_factor_reset',
  'settings.updated',
  'plan.created',
  'plan.updated',
  'plan.deleted',
  'subscription.changed',
] as const;
export const platformAuditActionSchema = z.enum(PLATFORM_AUDIT_ACTIONS);
export type PlatformAuditAction = z.infer<typeof platformAuditActionSchema>;
export const platformAuditListSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      action: platformAuditActionSchema,
      actorName: z.string().nullable(),
      targetName: z.string().nullable(),
      details: z.record(z.string(), z.unknown()),
      ipAddress: z.string().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
  nextCursor: z.uuid().nullable(),
});
export type PlatformAuditList = z.infer<typeof platformAuditListSchema>;

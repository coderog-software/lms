import type { NewOrganization, TenantType } from '@coderog/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  customType,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Tenant-owned tables, for typed queries. The SQL files in /migrations are the
 * source of truth for constraints and row-level security.
 */
export const tenantSettings = pgTable('tenant_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  defaultLocale: text('default_locale').notNull(),
  enabledLocales: text('enabled_locales').array().notNull(),
  timeZone: text('time_zone').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  primaryColor: text('primary_color').notNull(),
  logoUrl: text('logo_url'),
  staffTwoFactorRequired: boolean('staff_two_factor_required').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const orgUnits = pgTable('org_units', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  parentId: uuid('parent_id'),
  kind: text('kind', { enum: ['country', 'region', 'branch'] }).notNull(),
  name: text('name').notNull(),
  countryCode: char('country_code', { length: 2 }),
  timeZone: text('time_zone'),
  currency: char('currency', { length: 3 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable('users', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  displayName: text('display_name').notNull(),
  email: text('email'),
  username: text('username'),
  locale: text('locale'),
  status: text('status', { enum: ['invited', 'active', 'disabled'] })
    .notNull()
    .default('invited'),
  passwordHash: text('password_hash'),
  totpSecret: bytea('totp_secret'),
  totpEnabledAt: instant('totp_enabled_at'),
  totpLastStep: bigint('totp_last_step', { mode: 'number' }).notNull().default(0),
  lastLoginAt: instant('last_login_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  ipAddress: text('ip_address').notNull(),
  userAgent: text('user_agent').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  lastSeenAt: instant('last_seen_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
});

export const userTokens = pgTable('user_tokens', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  purpose: text('purpose', { enum: ['set_password', 'login_challenge'] }).notNull(),
  tokenHash: bytea('token_hash').notNull(),
  expiresAt: instant('expires_at').notNull(),
});

export const recoveryCodes = pgTable('recovery_codes', {
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  codeHash: bytea('code_hash').notNull(),
});

export const roles = pgTable('roles', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  permissions: text('permissions').array().notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const roleAssignments = pgTable('role_assignments', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  preset: text('preset'),
  roleId: uuid('role_id'),
  orgUnitId: uuid('org_unit_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const rateLimits = pgTable('rate_limits', {
  tenantId: uuid('tenant_id').notNull(),
  key: text('key').notNull(),
  hits: integer('hits').notNull(),
  expiresAt: instant('expires_at').notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  action: text('action').notNull(),
  actorId: uuid('actor_id'),
  actorName: text('actor_name'),
  targetId: uuid('target_id'),
  targetName: text('target_name'),
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
  ipAddress: text('ip_address'),
  requestId: text('request_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const tenantLogos = pgTable('tenant_logos', {
  tenantId: uuid('tenant_id').primaryKey(),
  mimeType: text('mime_type').notNull(),
  content: bytea('content').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** Platform tables. Only the platform module can reach them, through its own database role. */
export const tenants = pgTable('tenants', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  cellId: text('cell_id').notNull(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  type: text('type').$type<TenantType>().notNull(),
  status: text('status', { enum: ['active', 'suspended'] })
    .notNull()
    .default('active'),
  statusNote: text('status_note').notNull().default(''),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const tenantDomains = pgTable('tenant_domains', {
  hostname: text('hostname').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  verifiedAt: instant('verified_at'),
});

export const platformSettings = pgTable('platform_settings', {
  signupOpen: boolean('signup_open').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const platformAdmins = pgTable('platform_admins', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  displayName: text('display_name').notNull(),
  email: text('email').notNull(),
  role: text('role', { enum: ['super_admin', 'platform_admin'] }).notNull(),
  status: text('status', { enum: ['invited', 'active', 'disabled'] })
    .notNull()
    .default('invited'),
  passwordHash: text('password_hash'),
  totpSecret: bytea('totp_secret'),
  totpEnabledAt: instant('totp_enabled_at'),
  totpLastStep: bigint('totp_last_step', { mode: 'number' }).notNull().default(0),
  lastLoginAt: instant('last_login_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const platformSessions = pgTable('platform_sessions', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  adminId: uuid('admin_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  lastSeenAt: instant('last_seen_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
});

export const platformTokens = pgTable('platform_tokens', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  adminId: uuid('admin_id').notNull(),
  purpose: text('purpose', { enum: ['set_password', 'login_challenge'] }).notNull(),
  tokenHash: bytea('token_hash').notNull(),
  expiresAt: instant('expires_at').notNull(),
});

export const platformRecoveryCodes = pgTable('platform_recovery_codes', {
  adminId: uuid('admin_id').notNull(),
  codeHash: bytea('code_hash').notNull(),
});

export const platformSignups = pgTable('platform_signups', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  request: jsonb('request').$type<NewOrganization>().notNull(),
  tokenHash: bytea('token_hash'),
  expiresAt: instant('expires_at').notNull(),
});

export const platformAuditLogs = pgTable('platform_audit_logs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  action: text('action').notNull(),
  actorId: uuid('actor_id'),
  actorName: text('actor_name'),
  targetId: uuid('target_id'),
  targetName: text('target_name'),
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
  ipAddress: text('ip_address'),
  requestId: text('request_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

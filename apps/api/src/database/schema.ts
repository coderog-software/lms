import { char, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const orgUnits = pgTable('org_units', {
  id: uuid('id').primaryKey(),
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

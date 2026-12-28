import { z } from 'zod';
import {
  currencySchema,
  hexColorSchema,
  localeSchema,
  tenantTypeSchema,
  timeZoneSchema,
} from './site.js';

export const organizationNameSchema = z.string().trim().min(1).max(200);

export const organizationSettingsSchema = z
  .object({
    name: organizationNameSchema,
    type: tenantTypeSchema,
    primaryColor: hexColorSchema,
    defaultLocale: localeSchema,
    enabledLocales: z.array(localeSchema).min(1),
    timeZone: timeZoneSchema,
    currency: currencySchema,
  })
  .refine((settings) => settings.enabledLocales.includes(settings.defaultLocale), {
    path: ['enabledLocales'],
    message: 'The main language must be one of the languages',
  });
export type OrganizationSettings = z.infer<typeof organizationSettingsSchema>;

export const orgUnitKindSchema = z.enum(['country', 'region', 'branch']);
export type OrgUnitKind = z.infer<typeof orgUnitKindSchema>;

/** Empty values are inherited from the unit above, and finally from the organization. */
export const orgUnitInputSchema = z.object({
  kind: orgUnitKindSchema,
  name: organizationNameSchema,
  parentId: z.uuid().nullable().default(null),
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .default(null),
  timeZone: timeZoneSchema.nullable().default(null),
  currency: currencySchema.nullable().default(null),
});
export type OrgUnitInput = z.infer<typeof orgUnitInputSchema>;

export const orgUnitSchema = z.object({
  id: z.uuid(),
  kind: orgUnitKindSchema,
  name: z.string(),
  parentId: z.uuid().nullable(),
  countryCode: z.string().nullable(),
  timeZone: z.string().nullable(),
  currency: z.string().nullable(),
});
export type OrgUnit = z.infer<typeof orgUnitSchema>;
export const orgUnitListSchema = z.object({ items: z.array(orgUnitSchema) });
export type OrgUnitList = z.infer<typeof orgUnitListSchema>;

/** For the start page of the people who run the organization. */
export const overviewSchema = z.object({
  activePeople: z.number().int(),
  invitedPeople: z.number().int(),
  branches: z.number().int(),
  courses: z.number().int(),
  hasLogo: z.boolean(),
});
export type Overview = z.infer<typeof overviewSchema>;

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
  /** When everything will be deleted, if somebody asked for that. */
  deletionAt: z.iso.datetime().nullable(),
});
export type Overview = z.infer<typeof overviewSchema>;

// --- Taking the data out, and deleting the organization -------------------------------------

/** How long an organization stays after somebody asked to delete it. */
export const DELETION_DAYS = 30;

export const closingSchema = z.object({
  /** False on a server for one organization. Its operator removes the whole server instead. */
  canDelete: z.boolean(),
  deletionAt: z.iso.datetime().nullable(),
});
export type Closing = z.infer<typeof closingSchema>;

export const passwordConfirmationSchema = z.object({ password: z.string().min(1).max(200) });
export type PasswordConfirmation = z.infer<typeof passwordConfirmationSchema>;

/** `url` starts the download. It works for a few minutes, and only for the same person. */
export const dataExportLinkSchema = z.object({ url: z.string() });
export type DataExportLink = z.infer<typeof dataExportLinkSchema>;

export const dataExportKeySchema = z.object({ key: z.string().max(500) });
export type DataExportKey = z.infer<typeof dataExportKeySchema>;

export const deletionRequestSchema = passwordConfirmationSchema.extend({
  /** The name of the organization, typed again. */
  name: z.string().trim().max(200),
});
export type DeletionRequest = z.infer<typeof deletionRequestSchema>;

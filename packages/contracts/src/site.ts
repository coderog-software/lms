import { z } from 'zod';
import { LOCALES, type Locale } from './locales.js';

export const localeSchema = z.enum(Object.keys(LOCALES) as [Locale, ...Locale[]]);

export const tenantTypeSchema = z.enum([
  'individual_tutor',
  'tuition_center',
  'institute',
  'enterprise',
  'international_network',
]);
export type TenantType = z.infer<typeof tenantTypeSchema>;

export const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a colour such as #1d4ed8');

export const timeZoneSchema = z.string().refine((zone) => {
  // A fixed offset such as +05:30 ignores clock changes, and PostgreSQL reads its sign the other way.
  if (!/^[A-Za-z]/.test(zone)) return false;
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: zone }));
  } catch {
    return false;
  }
}, 'Use a time zone such as Asia/Colombo');
export const currencySchema = z
  .string()
  .refine((code) => Intl.supportedValuesOf('currency').includes(code), 'Use a code such as LKR');

/** Public details of a tenant's site: safe to show to visitors who are not signed in. */
export const siteSchema = z.object({
  name: z.string(),
  type: tenantTypeSchema,
  branding: z.object({
    primaryColor: hexColorSchema,
    logoUrl: z.string().nullable(),
  }),
  defaultLocale: localeSchema,
  enabledLocales: z.array(localeSchema).min(1),
  timeZone: z.string(),
  currency: z.string().length(3),
  /** Whether the server can send email, such as password reset links. */
  emailEnabled: z.boolean(),
  /** Whether the organization can add web addresses of its own. */
  ownDomains: z.boolean(),
});
export type Site = z.infer<typeof siteSchema>;

export const branchSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  countryCode: z.string().length(2).nullable(),
  timeZone: z.string(),
  currency: z.string().length(3),
});
export type Branch = z.infer<typeof branchSchema>;

export const branchListSchema = z.object({ items: z.array(branchSchema) });
export type BranchList = z.infer<typeof branchListSchema>;

/** Error body used by every endpoint (RFC 9457). */
export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  requestId: z.string(),
  /** Names of the values that need fixing. */
  fields: z.array(z.string()).optional(),
  retryAfterSeconds: z.number().int().optional(),
});
export type Problem = z.infer<typeof problemSchema>;

/** Public details of the platform's own site, where organizations sign up. */
export const platformSiteSchema = z.object({
  name: z.string(),
  baseDomain: z.string(),
  signupOpen: z.boolean(),
});
export type PlatformSite = z.infer<typeof platformSiteSchema>;

/** What the server places in every page, so it can draw the first screen without a request. */
export type Bootstrap = { locale: Locale } & (
  | { kind: 'site'; site: Site }
  | { kind: 'platform'; platform: PlatformSite }
  | { kind: 'unavailable'; reason: 'tenant_not_found' | 'tenant_suspended' }
);

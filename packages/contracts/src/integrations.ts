import { z } from 'zod';
import { EVENT_TYPES } from './limits.js';
import { NEVER_FOR_API_KEYS, PERMISSIONS } from './permissions.js';

// --- API keys ---------------------------------------------------------------------

const keyPermissionSchema = z
  .enum(PERMISSIONS)
  .refine((permission) => !NEVER_FOR_API_KEYS.includes(permission), 'Not possible for a key');

export const newApiKeySchema = z.object({
  name: z.string().trim().min(1).max(100),
  /** Never more than I may do myself. */
  permissions: z.array(keyPermissionSchema).min(1).max(PERMISSIONS.length),
  /** It can look at things, but not change them. */
  readOnly: z.boolean().default(false),
  /** Null: until someone deletes it. */
  expiresInDays: z.number().int().min(1).max(3650).nullable().default(365),
});
export type NewApiKey = z.infer<typeof newApiKeySchema>;

export const apiKeySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The first letters, to recognize it. */
  prefix: z.string(),
  permissions: z.array(z.enum(PERMISSIONS)),
  readOnly: z.boolean(),
  /** It acts for this person, and stops when their account is turned off. */
  personName: z.string(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  lastUsedAt: z.iso.datetime().nullable(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;
export const apiKeyListSchema = z.object({ items: z.array(apiKeySchema) });
export type ApiKeyList = z.infer<typeof apiKeyListSchema>;
/** The key itself is only in this one answer. */
export const createdApiKeySchema = z.object({ key: apiKeySchema, token: z.string() });
export type CreatedApiKey = z.infer<typeof createdApiKeySchema>;

// --- Webhooks ---------------------------------------------------------------------

export const eventTypeSchema = z.enum(EVENT_TYPES);
const eventsSchema = z.array(eventTypeSchema).min(1).max(EVENT_TYPES.length);
const webhookUrlSchema = z
  .string()
  .trim()
  .max(1000)
  .pipe(z.url({ protocol: /^https?$/ }));

export const newWebhookSchema = z.object({ url: webhookUrlSchema, events: eventsSchema });
export type NewWebhook = z.infer<typeof newWebhookSchema>;
export const webhookUpdateSchema = z.object({
  url: webhookUrlSchema.optional(),
  events: eventsSchema.optional(),
  enabled: z.boolean().optional(),
});
export type WebhookUpdate = z.infer<typeof webhookUpdateSchema>;

export const webhookSchema = z.object({
  id: z.uuid(),
  url: z.string(),
  events: z.array(z.string()),
  enabled: z.boolean(),
  /** Why the system turned it off by itself. */
  stopReason: z.string(),
  failingSince: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type Webhook = z.infer<typeof webhookSchema>;
export const webhookListSchema = z.object({ items: z.array(webhookSchema) });
export type WebhookList = z.infer<typeof webhookListSchema>;
/** The secret that signs the messages is only in this one answer. */
export const createdWebhookSchema = z.object({ webhook: webhookSchema, secret: z.string() });
export type CreatedWebhook = z.infer<typeof createdWebhookSchema>;

export const deliveryListQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type DeliveryListQuery = z.infer<typeof deliveryListQuerySchema>;
export const webhookDeliverySchema = z.object({
  id: z.uuid(),
  type: z.string(),
  status: z.enum(['queued', 'sent', 'failed']),
  attempts: z.number().int(),
  answer: z.string(),
  createdAt: z.iso.datetime(),
  nextTryAt: z.iso.datetime().nullable(),
});
export type WebhookDelivery = z.infer<typeof webhookDeliverySchema>;
export const deliveryListSchema = z.object({
  items: z.array(webhookDeliverySchema),
  nextCursor: z.uuid().nullable(),
});
export type DeliveryList = z.infer<typeof deliveryListSchema>;

// --- Zoom, Google Meet and plugins ------------------------------------------------

/** By language. `en` is always there. */
export const localTextSchema = z.record(z.string(), z.string());
export type LocalTexts = z.infer<typeof localTextSchema>;

export const integrationFieldSchema = z.object({
  key: z.string(),
  label: localTextSchema,
  hint: localTextSchema,
  type: z.enum(['text', 'secret', 'toggle', 'choice']),
  required: z.boolean(),
  options: z.array(z.object({ value: z.string(), label: localTextSchema })),
});
export type IntegrationField = z.infer<typeof integrationFieldSchema>;

export const integrationSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: localTextSchema,
  /** What it can do here. */
  provides: z.array(z.enum(['meetings', 'payments', 'sms', 'questions', 'events'])),
  /** Which data of the organization leaves this server. The organization agrees to it. */
  dataNotice: localTextSchema,
  /** Where to read how to set it up. */
  helpUrl: z.string().nullable(),
  /** It came with a plugin of the server's operator. */
  plugin: z.boolean(),
  fields: z.array(integrationFieldSchema),
  enabled: z.boolean(),
  /** Without the secrets. */
  settings: z.record(z.string(), z.union([z.string(), z.boolean()])),
  /** The secrets that are saved already. */
  savedSecrets: z.array(z.string()),
  /** Someone has to sign in at the service once. Null: not needed. */
  connection: z
    .object({
      connected: z.boolean(),
      account: z.string(),
      /** The other service asks for this address. */
      redirectUrl: z.string(),
    })
    .nullable(),
});
export type Integration = z.infer<typeof integrationSchema>;
export const integrationListSchema = z.object({ items: z.array(integrationSchema) });
export type IntegrationList = z.infer<typeof integrationListSchema>;

export const integrationInputSchema = z.object({
  enabled: z.boolean(),
  /** An empty secret keeps the one that is saved. */
  settings: z.record(z.string().max(60), z.union([z.string().trim().max(4000), z.boolean()])),
});
export type IntegrationInput = z.infer<typeof integrationInputSchema>;
export const connectStartSchema = z.object({ url: z.url() });
export type ConnectStart = z.infer<typeof connectStartSchema>;

// --- Custom domains ---------------------------------------------------------------

export const newDomainSchema = z.object({
  hostname: z
    .string()
    .trim()
    .toLowerCase()
    .max(253)
    .regex(/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/),
});
export type NewDomain = z.infer<typeof newDomainSchema>;

export const domainSchema = z.object({
  hostname: z.string(),
  /** The proof was found. Visitors can use the address as soon as it points here. */
  verified: z.boolean(),
  /** Used in emails and messages. */
  primary: z.boolean(),
  /** What to enter at the company that manages the domain. */
  proof: z.object({ name: z.string(), value: z.string() }),
});
export type Domain = z.infer<typeof domainSchema>;
export const domainListSchema = z.object({
  /** The address that always works. The new domain has to point to it. */
  ownAddress: z.string(),
  items: z.array(domainSchema),
});
export type DomainList = z.infer<typeof domainListSchema>;
export const domainCheckSchema = z.object({
  domain: domainSchema,
  proofFound: z.boolean(),
  /** Whether visitors of the name already arrive at this server. */
  pointsHere: z.boolean(),
});
export type DomainCheck = z.infer<typeof domainCheckSchema>;
export const preferredDomainSchema = z.object({
  /** Null: the address under the platform's own domain. */
  hostname: z.string().max(253).nullable(),
});
export type PreferredDomain = z.infer<typeof preferredDomainSchema>;

// --- Help with quiz questions -----------------------------------------------------

export const suggestionInputSchema = z.object({
  /** A topic, or the text of a lesson. Nothing about students goes along. */
  material: z.string().trim().min(3).max(20_000),
  count: z.number().int().min(1).max(20).default(5),
  kinds: z.array(z.enum(['single', 'multiple', 'true_false', 'short'])).min(1),
});
export type SuggestionInput = z.infer<typeof suggestionInputSchema>;

import { z } from 'zod';
import { MESSAGE_CHANNELS, MESSAGE_KINDS, MESSAGE_STATUSES } from './limits.js';
import { localeSchema } from './site.js';

export const messageChannelSchema = z.enum(MESSAGE_CHANNELS);
export type MessageChannel = z.infer<typeof messageChannelSchema>;
export const messageKindSchema = z.enum(MESSAGE_KINDS);
export const messageStatusSchema = z.enum(MESSAGE_STATUSES);
export type MessageStatus = z.infer<typeof messageStatusSchema>;

/** With the country code. Spaces, dashes and brackets are fine to type. */
export const phoneSchema = z
  .string()
  .trim()
  .transform((text) => text.replace(/[\s().-]/g, '').replace(/^00/, '+'))
  .pipe(z.string().regex(/^\+[1-9]\d{6,14}$/, 'Use a number such as +94771234567'));

/** How a person wants to hear from the organization. */
export const contactInputSchema = z
  .object({
    phone: z.union([z.literal('').transform(() => null), z.null(), phoneSchema]),
    email: z.boolean(),
    sms: z.boolean(),
    whatsapp: z.boolean(),
  })
  .refine(({ phone, sms, whatsapp }) => phone !== null || !(sms || whatsapp), {
    path: ['phone'],
    message: 'SMS and WhatsApp need a number',
  });
export type ContactInput = z.infer<typeof contactInputSchema>;
export const contactSchema = z.object({
  phone: z.string().nullable(),
  email: z.boolean(),
  sms: z.boolean(),
  whatsapp: z.boolean(),
  /** What the organization can use at the moment. */
  available: z.array(messageChannelSchema),
});
export type Contact = z.infer<typeof contactSchema>;

// --- For the office ----------------------------------------------------------------

/** `plugin`: a service from a plugin, whose account is with the integrations. */
export const SMS_PROVIDERS = ['notifylk', 'twilio', 'plugin'] as const;
const accountText = z.string().trim().min(1).max(200);
const secretText = z.string().trim().max(1000).default('');

/** An empty secret keeps the one that is there. */
export const smsInputSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('notifylk'),
    enabled: z.boolean(),
    userId: accountText,
    senderId: z.string().trim().min(1).max(20),
    secret: secretText,
  }),
  z.object({
    provider: z.literal('twilio'),
    enabled: z.boolean(),
    accountSid: z
      .string()
      .trim()
      .regex(/^AC[0-9a-f]{32}$/i),
    /** A number such as +15551234567, or the id of a messaging service. */
    sender: z.string().trim().min(1).max(50),
    secret: secretText,
  }),
  z.object({
    provider: z.literal('plugin'),
    enabled: z.boolean(),
    plugin: z.string().min(1).max(60),
    secret: secretText,
  }),
]);
export type SmsInput = z.output<typeof smsInputSchema>;

export const whatsappInputSchema = z.object({
  enabled: z.boolean(),
  phoneNumberId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/),
  /** Languages in which the templates are approved at WhatsApp. The first is the reserve. */
  locales: z.array(localeSchema).min(1),
  secret: secretText,
});
export type WhatsappInput = z.output<typeof whatsappInputSchema>;

const ruleSchema = z.object({ kind: messageKindSchema, channels: z.array(messageChannelSchema) });
export type MessageRule = z.infer<typeof ruleSchema>;
export const messageRulesSchema = z.object({
  rules: z.array(ruleSchema.refine(({ kind }) => kind !== 'test')).max(MESSAGE_KINDS.length),
});
export type MessageRules = z.infer<typeof messageRulesSchema>;

export const messageSettingsSchema = z.object({
  /** Email needs a mail server, which whoever runs the system sets up. */
  emailEnabled: z.boolean(),
  sms: z.object({
    enabled: z.boolean(),
    provider: z.enum(SMS_PROVIDERS),
    userId: z.string(),
    senderId: z.string(),
    accountSid: z.string(),
    sender: z.string(),
    plugin: z.string(),
    /** Plugins that are turned on and can send SMS. */
    plugins: z.array(z.object({ key: z.string(), name: z.string() })),
    hasSecret: z.boolean(),
  }),
  whatsapp: z.object({
    enabled: z.boolean(),
    phoneNumberId: z.string(),
    locales: z.array(localeSchema),
    hasSecret: z.boolean(),
  }),
  rules: z.array(ruleSchema),
});
export type MessageSettings = z.infer<typeof messageSettingsSchema>;

export const messageTemplateInputSchema = z.object({
  emailSubject: z.string().trim().min(1).max(200),
  emailText: z.string().trim().min(1).max(5000),
  smsText: z.string().trim().min(1).max(500),
});
export type MessageTemplateInput = z.infer<typeof messageTemplateInputSchema>;
export const messageTemplateSchema = messageTemplateInputSchema.extend({
  kind: messageKindSchema,
  locale: localeSchema,
  /** The organization's own words. */
  custom: z.boolean(),
  /** To enter at WhatsApp, which has to approve it. */
  whatsapp: z.object({ name: z.string(), language: z.string(), text: z.string() }),
});
export type MessageTemplate = z.infer<typeof messageTemplateSchema>;
export const messageTemplateListSchema = z.object({ items: z.array(messageTemplateSchema) });
export type MessageTemplateList = z.infer<typeof messageTemplateListSchema>;
export const messageTemplateQuerySchema = z.object({ locale: localeSchema });
export type MessageTemplateQuery = z.infer<typeof messageTemplateQuerySchema>;

export const testMessageSchema = z.object({ channel: messageChannelSchema });
export type TestMessage = z.infer<typeof testMessageSchema>;

export const messageListQuerySchema = z.object({
  show: z.enum(['all', 'failed', 'waiting']).default('all'),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;
export const messageSchema = z.object({
  id: z.uuid(),
  kind: messageKindSchema,
  channel: messageChannelSchema,
  personName: z.string(),
  address: z.string(),
  subject: z.string(),
  status: messageStatusSchema,
  error: z.string(),
  createdAt: z.iso.datetime(),
  sentAt: z.iso.datetime().nullable(),
});
export type SentMessage = z.infer<typeof messageSchema>;
export const messageListSchema = z.object({
  items: z.array(messageSchema),
  nextCursor: z.uuid().nullable(),
});
export type MessageList = z.infer<typeof messageListSchema>;

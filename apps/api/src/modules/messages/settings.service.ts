import { Inject, Injectable } from '@nestjs/common';
import {
  type Locale,
  MESSAGE_KINDS,
  MESSAGE_VALUES,
  type MessageChannel,
  type MessageKind,
  type MessageList,
  type MessageListQuery,
  type MessageRules,
  type MessageSettings,
  type MessageTemplate,
  type MessageTemplateInput,
  type MessageTemplateList,
  type SmsInput,
  unknownValues,
  type WhatsappInput,
} from '@coderog/contracts';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import {
  contactSettings,
  messageChannels,
  messageRules,
  messages,
  messageTemplates,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { seal } from '../identity/index.js';
import { JobQueue } from '../jobs/index.js';
import { Integrations } from '../integrations/index.js';
import { Mailer } from '../mail/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { WHATSAPP_LANGUAGES } from './channels/whatsapp.js';
import { Messages } from './messages.service.js';
import { secretContext, templateName } from './sender.js';
import { defaultTemplate } from './texts.js';

const KINDS = MESSAGE_KINDS.filter((kind) => kind !== 'test');
const actor = (auth: Auth) => ({ id: auth.userId, name: auth.displayName });

/** Which news goes out how, in which words, and what became of it. */
@Injectable()
export class MessageSettingsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Integrations) private readonly integrations: Integrations,
  ) {}

  get(): Promise<MessageSettings> {
    return this.db.run(async (tx) => {
      const channels = await tx.select().from(messageChannels);
      const rules = await tx.select().from(messageRules);
      const plugins = await this.integrations.enabledWith(tx, 'sms');
      const account = (channel: MessageChannel) => {
        const row = channels.find((one) => one.channel === channel);
        const text = (name: string) => {
          const value = row?.settings[name];
          return typeof value === 'string' ? value : '';
        };
        return { row, text, enabled: row?.enabled ?? false, hasSecret: Boolean(row?.secret) };
      };
      const [sms, whatsapp] = [account('sms'), account('whatsapp')];
      return {
        emailEnabled: this.mailer.enabled,
        sms: {
          enabled: sms.enabled,
          hasSecret: sms.hasSecret,
          provider: (sms.row?.provider ?? 'notifylk') as SmsInput['provider'],
          userId: sms.text('userId'),
          senderId: sms.text('senderId'),
          accountSid: sms.text('accountSid'),
          sender: sms.text('sender'),
          plugin: sms.text('plugin'),
          plugins: plugins.map(({ plugin }) => ({ key: plugin.key, name: plugin.name })),
        },
        whatsapp: {
          enabled: whatsapp.enabled,
          hasSecret: whatsapp.hasSecret,
          phoneNumberId: whatsapp.text('phoneNumberId'),
          locales: (whatsapp.row?.settings.locales ?? ['en']) as Locale[],
        },
        rules: KINDS.map((kind) => ({
          kind,
          channels: rules.find((rule) => rule.kind === kind)?.channels ?? ['email'],
        })),
      };
    });
  }

  async updateRules(auth: Auth, { rules }: MessageRules, client: ClientInfo) {
    await this.db.run(async (tx) => {
      for (const { kind, channels } of rules) {
        const values = { channels: [...new Set(channels)] };
        await tx
          .insert(messageRules)
          .values({ tenantId: currentTenant().id, kind, ...values })
          .onConflictDoUpdate({
            target: [messageRules.tenantId, messageRules.kind],
            set: values,
          });
      }
      await this.audit.record(tx, client, {
        action: 'messages.settings_updated',
        actor: actor(auth),
        details: { kinds: rules.map(({ kind }) => kind) },
      });
    });
    return this.get();
  }

  updateSms(auth: Auth, { enabled, provider, secret, ...settings }: SmsInput, client: ClientInfo) {
    return this.updateChannel(auth, 'sms', { enabled, provider, secret, settings }, client);
  }

  updateWhatsapp(auth: Auth, { enabled, secret, ...settings }: WhatsappInput, client: ClientInfo) {
    return this.updateChannel(
      auth,
      'whatsapp',
      { enabled, provider: 'meta', secret, settings },
      client,
    );
  }

  private async updateChannel(
    auth: Auth,
    channel: 'sms' | 'whatsapp',
    input: { enabled: boolean; provider: string; secret: string; settings: object },
    client: ClientInfo,
  ): Promise<MessageSettings> {
    await this.db.run(async (tx) => {
      if (input.enabled) await this.plans.requireFeature(tx, 'messaging');
      const [before] = await tx
        .select()
        .from(messageChannels)
        .where(eq(messageChannels.channel, channel));
      // The password of one service is of no use at another.
      const kept = before?.provider === input.provider ? before.secret : null;
      const secret = input.secret
        ? seal(Buffer.from(input.secret), this.config.APP_KEY, secretContext(channel))
        : kept;
      if (input.enabled && input.provider === 'plugin') {
        const { plugin } = input.settings as { plugin?: string };
        if (!(await this.integrations.enabled(tx, plugin ?? ''))?.plugin.sms) {
          throw new ProblemException(409, 'plugin_off', 'Turn this service on first');
        }
      } else if (input.enabled && !secret) {
        throw new ProblemException(422, 'secret_required', 'Enter the key of the service first');
      }
      const values = {
        enabled: input.enabled,
        provider: input.provider,
        settings: input.settings as Record<string, unknown>,
        secret,
      };
      await tx
        .insert(messageChannels)
        .values({ tenantId: currentTenant().id, channel, ...values })
        .onConflictDoUpdate({
          target: [messageChannels.tenantId, messageChannels.channel],
          set: values,
        });
      await this.audit.record(tx, client, {
        action: 'messages.channel_updated',
        actor: actor(auth),
        details: {
          channel,
          provider: input.provider,
          enabled: input.enabled,
          newSecret: Boolean(input.secret),
        },
      });
    });
    return this.get();
  }

  // --- Words --------------------------------------------------------------------------

  templates(locale: Locale): Promise<MessageTemplateList> {
    return this.db.run(async (tx) => {
      const own = await tx
        .select()
        .from(messageTemplates)
        .where(eq(messageTemplates.locale, locale));
      return {
        items: KINDS.map((kind) =>
          toTemplate(
            kind,
            locale,
            own.find((row) => row.kind === kind),
          ),
        ),
      };
    });
  }

  async updateTemplate(
    auth: Auth,
    kind: MessageKind,
    locale: Locale,
    input: MessageTemplateInput,
    client: ClientInfo,
  ): Promise<MessageTemplate> {
    if (Object.values(input).some((text) => unknownValues(kind, text).length > 0)) {
      throw new ProblemException(422, 'unknown_value', 'A text uses a value that does not exist');
    }
    return this.db.run(async (tx) => {
      await tx
        .insert(messageTemplates)
        .values({ tenantId: currentTenant().id, kind, locale, ...input })
        .onConflictDoUpdate({
          target: [messageTemplates.tenantId, messageTemplates.kind, messageTemplates.locale],
          set: input,
        });
      await this.recordTemplate(tx, auth, client, kind, locale);
      return toTemplate(kind, locale, input);
    });
  }

  async resetTemplate(
    auth: Auth,
    kind: MessageKind,
    locale: Locale,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      await tx
        .delete(messageTemplates)
        .where(and(eq(messageTemplates.kind, kind), eq(messageTemplates.locale, locale)));
      await this.recordTemplate(tx, auth, client, kind, locale);
    });
  }

  private recordTemplate(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    kind: MessageKind,
    locale: Locale,
  ) {
    return this.audit.record(tx, client, {
      action: 'messages.template_updated',
      actor: actor(auth),
      details: { kind, locale },
    });
  }

  // --- What went out ------------------------------------------------------------------

  /** To my own address, whatever I chose for other news. */
  async test(auth: Auth, channel: MessageChannel): Promise<void> {
    await this.db.run(async (tx) => {
      if (!(await this.messages.available(tx)).includes(channel)) {
        throw new ProblemException(409, 'channel_off', 'Turn this channel on first');
      }
      const [me] = await tx
        .select({ email: users.email, phone: contactSettings.phone })
        .from(users)
        .leftJoin(contactSettings, eq(contactSettings.userId, users.id))
        .where(eq(users.id, auth.userId));
      if (!(channel === 'email' ? me?.email : me?.phone)) {
        throw new ProblemException(
          409,
          'no_own_address',
          'Your own account has no address or number for this',
        );
      }
      await this.messages.write(
        tx,
        'test',
        [{ about: randomUUID(), userId: auth.userId, path: '/', values: () => ({}) }],
        [channel],
        true,
      );
    });
  }

  list({ show, cursor, limit }: MessageListQuery): Promise<MessageList> {
    return this.db.run(async (tx) => {
      const rows = await tx
        .select({ row: messages, personName: users.displayName })
        .from(messages)
        .innerJoin(users, eq(users.id, messages.userId))
        .where(
          and(
            show === 'failed' ? eq(messages.status, 'failed') : undefined,
            show === 'waiting' ? inArray(messages.status, ['queued', 'sending']) : undefined,
            cursor ? lt(messages.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(messages.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        items: page.map(({ row, personName }) => ({
          id: row.id,
          kind: row.kind,
          channel: row.channel,
          personName,
          address: row.address,
          subject: row.subject || row.body,
          status: row.status,
          error: row.error,
          createdAt: row.createdAt.toISOString(),
          sentAt: row.sentAt?.toISOString() ?? null,
        })),
        nextCursor: rows.length > limit ? (page.at(-1)?.row.id ?? null) : null,
      };
    });
  }

  async sendAgain(id: string): Promise<void> {
    await this.db.run(async (tx) => {
      const [again] = await tx
        .update(messages)
        .set({ status: 'queued', attempts: 0, nextTryAt: new Date(), error: '' })
        .where(and(eq(messages.id, id), eq(messages.status, 'failed')))
        .returning({ id: messages.id });
      if (!again) {
        throw new ProblemException(404, 'message_not_found', 'There is no such failed message');
      }
      await this.jobs.add(tx, 'messages.send', {});
    });
  }
}

function toTemplate(
  kind: MessageKind,
  locale: Locale,
  own: MessageTemplateInput | undefined,
): MessageTemplate {
  const words = defaultTemplate(kind, locale);
  const names: readonly string[] = MESSAGE_VALUES[kind];
  const { emailSubject, emailText, smsText } = own ?? words;
  return {
    kind,
    locale,
    custom: own !== undefined,
    emailSubject,
    emailText,
    smsText,
    whatsapp: {
      name: templateName(kind),
      language: WHATSAPP_LANGUAGES[locale],
      // WhatsApp counts its values. Each of ours has to be in the text, in this order or another.
      text: whatsappText(words, names),
    },
  };
}

function whatsappText({ emailText }: MessageTemplateInput, names: readonly string[]): string {
  const missing = names.filter((name) => !emailText.includes(`{${name}}`));
  const text = missing.length
    ? `${emailText}\n\n${missing.map((name) => `{${name}}`).join(' · ')}`
    : emailText;
  // A template may not end with a value.
  return `${text.replace(/\{(\w+)\}/g, (_, name: string) => `{{${names.indexOf(name) + 1}}}`)}\n\nCodeROG LMS`;
}

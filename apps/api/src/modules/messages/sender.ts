import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Locale } from '@coderog/contracts';
import { and, asc, eq, inArray, lt, lte, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { messageChannels, messages, tenantSettings } from '../../database/schema.js';
import { open } from '../identity/index.js';
import { Integrations } from '../integrations/index.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { Mailer } from '../mail/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { NotSent } from './channels/http.js';
import { SMS_SENDERS } from './channels/sms.js';
import { sendWhatsapp, WHATSAPP_LANGUAGES } from './channels/whatsapp.js';
import { readableOn, toHtml } from './render.js';

type MessageRow = typeof messages.$inferSelect;
interface Account {
  provider: string;
  settings: Record<string, unknown>;
  secret: string;
}
type SendSms = (sms: { to: string; text: string }) => Promise<string>;

/** After a batch the next one goes to the end of the queue, so organizations take turns. */
const BATCH = 20;
const AT_ONCE = 5;
const RETRY_MINUTES = [1, 5, 30, 120];

export const templateName = (kind: string) => `coderog_${kind}`;
export const secretContext = (channel: string) => `messages:${currentTenant().id}:${channel}`;

/** Hands written messages to the mail server and to the services for SMS and WhatsApp. */
@Injectable()
export class Sender implements OnModuleInit {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
    @Inject(Integrations) private readonly integrations: Integrations,
  ) {}

  onModuleInit(): void {
    this.worker.handle('messages.send', () => this.sendBatch());
  }

  private async sendBatch(): Promise<void> {
    const { batch, accounts, plugin, color } = await this.db.run((tx) => this.claim(tx));
    if (batch.length === 0) return;
    const waits: number[] = [];
    const queue = [...batch];
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) {
          const wait = await this.sendOne(row, accounts, plugin, color);
          if (wait !== null) waits.push(wait);
        }
      }),
    );
    await this.db.run(async (tx) => {
      if (batch.length === BATCH) await this.jobs.add(tx, 'messages.send', {}, { canWait: true });
      for (const minutes of new Set(waits)) {
        await this.jobs.add(
          tx,
          'messages.send',
          {},
          { canWait: true, delaySeconds: minutes * 60 + 1 },
        );
      }
    });
  }

  /** Marks some messages as being sent, and commits that before any of them goes out. */
  private async claim(tx: TenantTransaction) {
    // A server stopped in the middle of these. They may have arrived, so a person has to decide.
    await tx
      .update(messages)
      .set({ status: 'failed', error: 'Sending was interrupted, so it may have arrived or not' })
      .where(
        and(
          eq(messages.status, 'sending'),
          lt(messages.nextTryAt, sql`now() - interval '10 minutes'`),
        ),
      );
    const next = tx
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.status, 'queued'), lte(messages.nextTryAt, sql`now()`)))
      .orderBy(asc(messages.nextTryAt))
      .limit(BATCH)
      .for('update', { skipLocked: true });
    const batch = await tx
      .update(messages)
      .set({ status: 'sending', nextTryAt: sql`now()`, attempts: sql`${messages.attempts} + 1` })
      .where(inArray(messages.id, next))
      .returning();
    const channels = batch.some(({ channel }) => channel !== 'email')
      ? await tx.select().from(messageChannels).where(eq(messageChannels.enabled, true))
      : [];
    const accounts = new Map<string, Account>(
      channels.flatMap(({ channel, provider, settings, secret }) =>
        secret
          ? [
              [
                channel,
                {
                  provider,
                  settings,
                  secret: open(secret, this.config.APP_KEY, secretContext(channel)).toString(),
                },
              ],
            ]
          : [],
      ),
    );
    const own = channels.find((one) => one.channel === 'sms' && one.provider === 'plugin');
    const plugin = own ? await this.pluginSms(tx, String(own.settings.plugin)) : null;
    const [brand] = await tx.select({ color: tenantSettings.primaryColor }).from(tenantSettings);
    return { batch, accounts, plugin, color: brand?.color ?? '#1d4ed8' };
  }

  private async pluginSms(tx: TenantTransaction, key: string): Promise<SendSms | null> {
    const found = await this.integrations.enabled(tx, key);
    const sms = found?.plugin.sms;
    if (!sms) return null;
    return async (message) => {
      try {
        return (await sms.send(found.account, message)).slice(0, 200);
      } catch (error) {
        const { message: text, retry } = error as { message?: string; retry?: unknown };
        throw new NotSent(text || 'The service failed', retry === true);
      }
    };
  }

  /** Returns after how many minutes to try again, or null when this message is done. */
  private async sendOne(
    row: MessageRow,
    accounts: Map<string, Account>,
    plugin: SendSms | null,
    color: string,
  ): Promise<number | null> {
    let result: Partial<MessageRow>;
    let wait: number | null = null;
    try {
      const reference = await this.hand(row, accounts.get(row.channel), plugin, color);
      result = { status: 'sent', sentAt: new Date(), reference, error: '' };
    } catch (error) {
      const failure = toFailure(error);
      wait = failure.retry ? (RETRY_MINUTES[row.attempts - 1] ?? null) : null;
      result = {
        status: wait === null ? 'failed' : 'queued',
        error: failure.message,
        ...(wait !== null && { nextTryAt: new Date(Date.now() + wait * 60_000) }),
      };
    }
    await this.db.run((tx) => tx.update(messages).set(result).where(eq(messages.id, row.id)));
    return wait;
  }

  private async hand(
    row: MessageRow,
    account: Account | undefined,
    plugin: SendSms | null,
    color: string,
  ) {
    const { subject, body, link } = row;
    const locale = row.locale as Locale;
    if (row.channel === 'email') {
      const organization = currentTenant().name;
      await this.mailer.send({
        to: row.address,
        fromName: organization,
        subject,
        text: body,
        html: toHtml(
          { subject, body, link, locale },
          { organization, color, onColor: readableOn(color) },
        ),
      });
      return '';
    }
    if (row.channel === 'sms' && plugin) return plugin({ to: row.address, text: row.body });
    if (!account) throw new NotSent('This channel is turned off', false);
    if (row.channel === 'sms') {
      const send = SMS_SENDERS[account.provider];
      if (!send) throw new NotSent('This SMS service is not known', false);
      return send(account.settings, account.secret, { to: row.address, text: body });
    }
    return sendWhatsapp(account.settings as { phoneNumberId: string }, account.secret, {
      to: row.address,
      // Every WhatsApp account starts with this template.
      ...(row.kind === 'test'
        ? { template: 'hello_world', language: 'en_US' }
        : { template: templateName(row.kind), language: WHATSAPP_LANGUAGES[locale] }),
      params: row.params,
    });
  }
}

function toFailure(error: unknown): NotSent {
  if (error instanceof NotSent) return error;
  const { message, responseCode } = error as { message?: string; responseCode?: number };
  // A mail server says 5xx when it will never take this message.
  return new NotSent(message ?? 'Unknown', !(responseCode && responseCode >= 500));
}

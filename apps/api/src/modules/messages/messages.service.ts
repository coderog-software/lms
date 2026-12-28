import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  isLocale,
  type Locale,
  MESSAGE_VALUES,
  type MessageChannel,
  type MessageKind,
} from '@coderog/contracts';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import {
  contactSettings,
  guardianships,
  messageChannels,
  messageRules,
  messages,
  messageTemplates,
  users,
} from '../../database/schema.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { Mailer } from '../mail/index.js';
import { OrganizationReader } from '../organization/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import { fill, type Formatter, formatter, oneLine, shorten, shortValues } from './render.js';
import { defaultTemplate } from './texts.js';

/** One thing that one person should hear. */
export interface Note {
  /** What it is about. The same person hears about it once, however often this is asked for. */
  about: string;
  userId: string;
  /** The page to open, such as /fees. */
  path: string;
  /** The values of MESSAGE_VALUES that only the sender of the news knows. */
  values: (format: Formatter) => Record<string, string>;
}

/**
 * Looks up, at the last moment, who should hear about these things. What has changed since then is
 * left out. A long list of people comes in parts: `next` is given back as `after`.
 */
export type Composer = (
  tx: TenantTransaction,
  ids: string[],
  after: string | undefined,
) => Promise<{ notes: Note[]; next?: string | undefined }>;

const KEEP_DAYS = 180;
const IDS_PER_JOB = 100;
const SMS_LENGTH = 600;

/** Other modules tell this one what happened. It decides who hears it, how, and in which words. */
@Injectable()
export class Messages implements OnModuleInit {
  private readonly composers = new Map<MessageKind, Composer>();

  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
  ) {}

  onModuleInit(): void {
    this.worker.handle('messages.prepare', (job) => this.prepare(job.kind, job.ids, job.after));
  }

  /** Each module registers the news it has when the application starts. */
  register(kind: MessageKind, composer: Composer): void {
    this.composers.set(kind, composer);
  }

  /** Something happened. Nothing goes out if the caller's transaction fails. */
  async notify(
    tx: TenantTransaction,
    kind: MessageKind,
    ids: string[],
    delaySeconds = 0,
  ): Promise<void> {
    if (ids.length === 0 || (await this.channelsFor(tx, kind)).length === 0) return;
    for (let start = 0; start < ids.length; start += IDS_PER_JOB) {
      const part = ids.slice(start, start + IDS_PER_JOB);
      await this.jobs.add(
        tx,
        'messages.prepare',
        { kind, ids: part },
        { delaySeconds, canWait: true },
      );
    }
  }

  /** Channels that work at the moment. */
  async available(tx: TenantTransaction): Promise<MessageChannel[]> {
    const rows = await tx
      .select({ channel: messageChannels.channel })
      .from(messageChannels)
      .where(eq(messageChannels.enabled, true));
    return [...(this.mailer.enabled ? (['email'] as const) : []), ...rows.map((r) => r.channel)];
  }

  /** Channels that carry this kind of news. */
  async channelsFor(tx: TenantTransaction, kind: MessageKind): Promise<MessageChannel[]> {
    const available = await this.available(tx);
    if (available.length === 0) return [];
    const [rule] = await tx.select().from(messageRules).where(eq(messageRules.kind, kind));
    const wanted: MessageChannel[] = rule?.channels ?? ['email'];
    return available.filter((channel) => wanted.includes(channel));
  }

  /** The students themselves and everyone who follows them. */
  async families(
    tx: TenantTransaction,
    studentIds: string[],
  ): Promise<(studentId: string) => string[]> {
    const guardians = await this.guardians(tx, studentIds);
    return (studentId) => [studentId, ...guardians(studentId)];
  }

  async guardians(
    tx: TenantTransaction,
    studentIds: string[],
  ): Promise<(studentId: string) => string[]> {
    const rows = studentIds.length
      ? await tx.select().from(guardianships).where(inArray(guardianships.studentId, studentIds))
      : [];
    return (studentId) =>
      rows.filter((row) => row.studentId === studentId).map((row) => row.guardianId);
  }

  private async prepare(kind: MessageKind, ids: string[], after?: string): Promise<void> {
    const composer = this.composers.get(kind);
    if (!composer) throw new Error(`Nothing knows about ${kind} messages`);
    await this.db.run(async (tx) => {
      await this.tidy(tx);
      const channels = await this.channelsFor(tx, kind);
      if (channels.length === 0) return;
      const { notes, next } = await composer(tx, ids, after);
      await this.write(tx, kind, notes, channels);
      if (next) {
        await this.jobs.add(tx, 'messages.prepare', { kind, ids, after: next }, { canWait: true });
      }
    });
  }

  /** Writes what goes out, in each person's language and through the channels they chose. */
  async write(
    tx: TenantTransaction,
    kind: MessageKind,
    notes: Note[],
    channels: MessageChannel[],
    evenIfOff = false,
  ): Promise<void> {
    if (notes.length === 0) return;
    const people = await tx
      .select({
        id: users.id,
        displayName: users.displayName,
        email: users.email,
        locale: users.locale,
        contact: contactSettings,
      })
      .from(users)
      .leftJoin(contactSettings, eq(contactSettings.userId, users.id))
      .where(
        and(
          inArray(users.id, [...new Set(notes.map(({ userId }) => userId))]),
          eq(users.status, 'active'),
        ),
      );
    const byId = new Map(people.map((person) => [person.id, person]));
    const words = new Map(
      (await tx.select().from(messageTemplates).where(eq(messageTemplates.kind, kind))).map(
        (row) => [row.locale, row],
      ),
    );
    const defaultLocale = await this.organization.defaultLocale(tx);
    const timeZone = await this.organization.timeZone(tx, null);
    const organization = currentTenant().name;
    const whatsappLocales = channels.includes('whatsapp') ? await this.whatsappLocales(tx) : [];

    const rows = notes.flatMap((note) => {
      const person = byId.get(note.userId);
      if (!person) return [];
      const { contact } = person;
      const locale = known(person.locale) ?? known(defaultLocale) ?? 'en';
      const link = this.address.url(note.path, null);
      const valuesIn = (language: Locale) => ({
        ...note.values(formatter(language, timeZone)),
        name: person.displayName,
        organization,
        link,
      });
      const base = { tenantId: currentTenant().id, kind, userId: person.id, link };
      const key = (channel: MessageChannel) => `${kind}:${note.about}:${person.id}:${channel}`;
      return channels.flatMap((channel): (typeof messages.$inferInsert)[] => {
        const wants = evenIfOff || (contact ? contact[channel] : channel === 'email');
        const to = channel === 'email' ? person.email : contact?.phone;
        if (!wants || !to) return [];
        const row = { ...base, key: key(channel), channel, address: to, locale };
        if (channel === 'whatsapp') {
          const language = whatsappLocales.includes(locale) ? locale : whatsappLocales[0]!;
          const values: Record<string, string> = shortValues(valuesIn(language), 200);
          const params = kind === 'test' ? [] : MESSAGE_VALUES[kind].map((name) => values[name]!);
          return [{ ...row, locale: language, body: params.join(' · '), params }];
        }
        const { emailSubject, emailText, smsText } =
          words.get(locale) ?? defaultTemplate(kind, locale);
        const values = valuesIn(locale);
        if (channel === 'sms') {
          return [{ ...row, body: shorten(fill(smsText, shortValues(values, 80)), SMS_LENGTH) }];
        }
        return [
          {
            ...row,
            subject: oneLine(fill(emailSubject, values)),
            body: fill(emailText, values).trim(),
          },
        ];
      });
    });
    if (rows.length === 0) return;
    const written = await tx
      .insert(messages)
      .values(rows)
      .onConflictDoNothing({ target: [messages.tenantId, messages.key] })
      .returning({ id: messages.id });
    if (written.length > 0) await this.jobs.add(tx, 'messages.send', {}, { canWait: true });
  }

  private async whatsappLocales(tx: TenantTransaction): Promise<Locale[]> {
    const [row] = await tx
      .select({ settings: messageChannels.settings })
      .from(messageChannels)
      .where(eq(messageChannels.channel, 'whatsapp'));
    const locales = (row?.settings as { locales?: Locale[] } | undefined)?.locales ?? [];
    return locales.length > 0 ? locales : ['en'];
  }

  /** Old messages have personal details and no use. */
  private async tidy(tx: TenantTransaction): Promise<void> {
    const old = tx
      .select({ id: messages.id })
      .from(messages)
      .where(lt(messages.createdAt, sql`now() - ${KEEP_DAYS} * interval '1 day'`))
      .limit(500)
      .for('update', { skipLocked: true });
    await tx.delete(messages).where(inArray(messages.id, old));
  }
}

const known = (locale: string | null): Locale | null =>
  locale && isLocale(locale) ? locale : null;

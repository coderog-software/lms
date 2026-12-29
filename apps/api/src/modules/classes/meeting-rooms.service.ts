import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Meeting, MeetingProviderList } from '@coderog/contracts';
import type { Meeting as Room } from '@coderog/plugin-sdk';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { classes } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import { Integrations } from '../integrations/index.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { TenantDb, type TenantTransaction } from '../tenancy/index.js';
import type { ClassRow } from './class-access.js';

type ProviderMeeting = Extract<Meeting, { kind: 'provider' }>;

/** Lasting meetings at Zoom, Google Meet or a plugin, one for each class. */
@Injectable()
export class MeetingRooms implements OnModuleInit {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(Integrations) private readonly integrations: Integrations,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
  ) {}

  onModuleInit(): void {
    this.worker.handle('classes.meeting_remove', async ({ provider, meeting }) => {
      const found = await this.db.run((tx) => this.integrations.account(tx, provider));
      await found?.plugin.meetings?.remove?.(found.account, meeting);
    });
  }

  async providers(): Promise<MeetingProviderList> {
    const found = await this.db.run((tx) => this.integrations.enabledWith(tx, 'meetings'));
    return {
      items: found.map(({ plugin }) => ({
        key: plugin.key,
        name: plugin.name,
        hosts: plugin.meetings!.hosts ?? false,
      })),
    };
  }

  /** What to store for a class that chooses this service. */
  async columns(tx: TenantTransaction, { provider, host }: ProviderMeeting, before?: ClassRow) {
    const same =
      before?.meetingKind === 'provider' &&
      before.meetingProvider === provider &&
      before.meetingHost === host;
    if (same) return {};
    const found = await this.integrations.enabled(tx, provider);
    if (!found?.plugin.meetings) throw providerOff();
    return {
      meetingProvider: provider,
      meetingHost: found.plugin.meetings.hosts ? host : null,
      ...EMPTY,
    };
  }

  /** The class is gone or meets elsewhere, so nobody needs the old meeting. */
  async leave(tx: TenantTransaction, { meetingProvider, meetingData }: ClassRow): Promise<void> {
    if (!meetingProvider || !meetingData) return;
    await this.jobs.add(tx, 'classes.meeting_remove', {
      provider: meetingProvider,
      meeting: meetingData,
    });
  }

  /** Makes the meeting of a class, if it is not there. Not inside a transaction. */
  async make(classId: string): Promise<Room> {
    const claimed = await this.db.run(async (tx) => {
      const [row] = await tx
        .update(classes)
        .set({ meetingBusyUntil: sql`now() + interval '1 minute'` })
        .where(
          and(
            eq(classes.id, classId),
            eq(classes.meetingKind, 'provider'),
            isNull(classes.meetingData),
            or(isNull(classes.meetingBusyUntil), lt(classes.meetingBusyUntil, sql`now()`)),
          ),
        )
        .returning();
      return row && { row, found: await this.integrations.enabled(tx, row.meetingProvider!) };
    });
    if (!claimed) return this.existing(classId);

    const { row, found } = claimed;
    try {
      const meetings = found?.plugin.meetings;
      if (!meetings) throw providerOff();
      const room = await this.integrations.call(found.plugin.key, async () => {
        const made = await meetings.create(found.account, {
          title: row.name,
          timeZone: row.timeZone,
          host: row.meetingHost,
        });
        if (!made.id || !/^https:\/\//.test(made.joinUrl)) {
          throw new Error('The service gave no address for the meeting');
        }
        return { id: made.id, joinUrl: made.joinUrl };
      });
      await this.db.run(async (tx) => {
        const saved = await tx
          .update(classes)
          .set({ ...EMPTY, meetingData: room })
          .where(and(stillWanted(row), isNull(classes.meetingData)))
          .returning({ id: classes.id });
        // Someone chose another place while it was being made.
        if (saved.length === 0) await this.leave(tx, { ...row, meetingData: room });
      });
      return room;
    } catch (error) {
      await this.db.run((tx) =>
        tx
          .update(classes)
          .set({ ...EMPTY, meetingError: (error as Error).message })
          .where(and(stillWanted(row), isNull(classes.meetingData))),
      );
      throw error;
    }
  }

  /** Where this person enters. Teachers get in as the host. */
  async address(row: ClassRow, staff: boolean): Promise<string> {
    const room = row.meetingData ?? (await this.make(row.id));
    if (!staff) return room.joinUrl;
    const found = await this.db.run((tx) => this.integrations.enabled(tx, row.meetingProvider!));
    const meetings = found?.plugin.meetings;
    if (!meetings?.hostUrl) return room.joinUrl;
    const hostUrl = (meeting: Room) =>
      this.integrations.call(found!.plugin.key, () => meetings.hostUrl!(found!.account, meeting));
    const url = await hostUrl(room);
    if (url !== null) return url;

    // Someone deleted it at the service, or it was not used for too long.
    await this.db.run((tx) =>
      tx
        .update(classes)
        .set(EMPTY)
        .where(and(eq(classes.id, row.id), sql`${classes.meetingData}->>'id' = ${room.id}`)),
    );
    const again = await this.make(row.id);
    return (await hostUrl(again)) ?? again.joinUrl;
  }

  private async existing(classId: string): Promise<Room> {
    const [row] = await this.db.run((tx) =>
      tx.select({ data: classes.meetingData }).from(classes).where(eq(classes.id, classId)),
    );
    if (row?.data) return row.data;
    throw new ProblemException(
      409,
      'meeting_not_ready',
      'The meeting is being made. Try again in a moment',
    );
  }
}

const EMPTY = { meetingData: null, meetingError: '', meetingBusyUntil: null };

const stillWanted = (row: ClassRow) =>
  and(
    eq(classes.id, row.id),
    eq(classes.meetingKind, 'provider'),
    eq(classes.meetingProvider, row.meetingProvider!),
    sql`${classes.meetingHost} IS NOT DISTINCT FROM ${row.meetingHost}`,
  );

const providerOff = () =>
  new ProblemException(409, 'meeting_provider_off', 'This meeting service is turned off');

import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { isUnavailable } from '../../database/connections.js';
import { DatabasePool } from '../../database/database.module.js';
import { runAsTenant, type Tenant } from '../tenancy/index.js';
import type { JobPayloads, JobType } from './job-queue.js';

type Handler<T extends JobType> = (payload: JobPayloads[T]) => Promise<void>;

interface JobRow {
  id: string;
  type: JobType;
  payload: never;
  attempts: number;
  /** Null for the platform's own work. The other tenant fields are then empty too. */
  tenant_id: string | null;
  slug: string;
  name: string;
  tenant_type: Tenant['type'];
  status: Tenant['status'];
  cell_id: string;
  host: string | null;
}

const IDLE_MS = 1_000;
const PLAN_EVERY_MS = 60_000;

/** Runs queued work, some jobs at the same time, each as the tenant that queued it. */
@Injectable()
export class Worker {
  private readonly log = new Logger(Worker.name);
  private readonly handlers = new Map<JobType, Handler<JobType>>();

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DatabasePool) private readonly database: DatabasePool,
  ) {}

  /** Modules register the work they know how to do when the application starts. */
  handle<T extends JobType>(type: T, handler: Handler<T>): void {
    this.handlers.set(type, handler as unknown as Handler<JobType>);
  }

  /** Works until the signal stops it. Jobs in progress are finished first. */
  async run(signal: AbortSignal): Promise<void> {
    await Promise.all(
      Array.from({ length: this.config.WORKER_CONCURRENCY }, (_, index) =>
        this.loop(signal, index === 0),
      ),
    );
  }

  private async loop(signal: AbortSignal, plans: boolean): Promise<void> {
    let nextPlan = 0;
    while (!signal.aborted) {
      let worked = false;
      try {
        if (plans && Date.now() >= nextPlan) {
          nextPlan = Date.now() + PLAN_EVERY_MS;
          await this.queueDue();
        }
        worked = await this.runOne();
      } catch (error) {
        this.log.error(
          isUnavailable(error) ? { reason: (error as Error).message } : { err: error },
          'The job queue is unavailable',
        );
      }
      if (!worked) await sleep(IDLE_MS, undefined, { signal }).catch(() => undefined);
    }
  }

  /** Queues the work that organizations need again and again. Several workers can do this at once. */
  async queueDue(): Promise<void> {
    await this.database.pool.query('SELECT queue_due_billing($1), queue_due_deletions($1)', [
      this.config.CELL_ID,
    ]);
  }

  /** Returns false when there was nothing to do. */
  async runOne(): Promise<boolean> {
    const { rows } = await this.database.pool.query<JobRow>('SELECT * FROM claim_job($1)', [
      this.config.CELL_ID,
    ]);
    const job = rows[0];
    if (!job) return false;

    const tenant: Tenant | null =
      job.tenant_id === null
        ? null
        : {
            id: job.tenant_id,
            slug: job.slug,
            name: job.name,
            type: job.tenant_type,
            status: job.status,
            cellId: job.cell_id,
            host: job.host,
          };
    const summary = { job: job.id, type: job.type, tenant: tenant?.slug, attempt: job.attempts };
    let failure: string | null = null;
    try {
      const handler = this.handlers.get(job.type);
      if (!handler) throw new Error(`Nothing handles ${job.type} jobs`);
      await (tenant ? runAsTenant(tenant, () => handler(job.payload)) : handler(job.payload));
      this.log.log(summary, 'Job done');
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      this.log.error({ ...summary, err: error }, 'Job failed');
    }
    await this.database.pool.query('SELECT finish_job($1, $2)', [job.id, failure]);
    return true;
  }
}

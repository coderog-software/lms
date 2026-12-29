import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type pg from 'pg';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { createPool, type Transaction, transaction } from '../../database/connections.js';

export type PlatformTransaction = Transaction;

/**
 * The platform's own connections, with a database role that can list organizations but cannot read
 * the people in them. Code that serves tenants uses another role and cannot reach these tables.
 */
@Injectable()
export class PlatformDb implements OnApplicationShutdown {
  private readonly pool: pg.Pool;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.pool = createPool({
      connectionString: config.DATABASE_PLATFORM_URL,
      max: 3,
      application_name: 'coderog-platform',
    });
  }

  run<T>(work: (tx: PlatformTransaction) => Promise<T>): Promise<T> {
    return transaction(this.pool, work);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

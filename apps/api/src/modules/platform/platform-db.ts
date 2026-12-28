import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';

export type PlatformTransaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

/**
 * The platform's own connections, with a database role that can list organizations but cannot read
 * the people in them. Code that serves tenants uses another role and cannot reach these tables.
 */
@Injectable()
export class PlatformDb implements OnApplicationShutdown {
  private readonly pool: pg.Pool;
  private readonly db: NodePgDatabase;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.pool = new pg.Pool({
      connectionString: config.DATABASE_PLATFORM_URL,
      max: 3,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      application_name: 'coderog-platform',
    });
    // An idle connection dropped by the server must not crash the process.
    this.pool.on('error', () => undefined);
    this.db = drizzle(this.pool);
  }

  run<T>(work: (tx: PlatformTransaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

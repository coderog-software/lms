import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { type AppConfig, loadConfig } from '../src/config/config.js';

export const OWNER_URL =
  process.env.TEST_OWNER_URL ?? 'postgres://coderog_owner:owner@127.0.0.1:55432/coderog';
export const APP_URL =
  process.env.TEST_APP_URL ?? 'postgres://coderog_app:app@127.0.0.1:55432/coderog';
/** Through PgBouncer in transaction mode. */
export const POOLED_URL =
  process.env.TEST_POOLED_URL ?? 'postgres://coderog_app:app@127.0.0.1:56432/coderog';

export function testConfig(overrides: Partial<Record<keyof AppConfig, string>> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    HOST: '127.0.0.1',
    PORT: '0',
    DATABASE_URL: POOLED_URL,
    TENANCY_MODE: 'multi',
    BASE_DOMAIN: 'lms.test',
    ...overrides,
  });
}

export async function startApp(
  overrides: Partial<Record<keyof AppConfig, string>> = {},
): Promise<NestFastifyApplication> {
  const app = await createApp(testConfig(overrides));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

export async function withClient<T>(
  url: string,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

export async function tenantId(slug: string): Promise<string> {
  return withClient(OWNER_URL, async (client) => {
    const { rows } = await client.query<{ id: string }>('SELECT id FROM tenants WHERE slug = $1', [
      slug,
    ]);
    const id = rows[0]?.id;
    if (!id) throw new Error(`No tenant ${slug}`);
    return id;
  });
}

import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Permission, PresetRoleKey } from '@coderog/contracts';
import type { Plugin } from '@coderog/plugin-sdk';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { currentStep, totpCode } from '../src/modules/identity/totp.js';
import { createTenant } from '../src/cli/tenants.js';
import { type AppConfig, loadConfig } from '../src/config/config.js';
import { Worker } from '../src/modules/jobs/index.js';
import { hashPassword, hashToken, newToken } from '../src/modules/identity/index.js';

export const OWNER_URL =
  process.env.TEST_OWNER_URL ?? 'postgres://coderog_owner:owner@127.0.0.1:55432/coderog';
export const APP_URL =
  process.env.TEST_APP_URL ?? 'postgres://coderog_app:app@127.0.0.1:55432/coderog';
export const PLATFORM_URL =
  process.env.TEST_PLATFORM_URL ?? 'postgres://coderog_platform:platform@127.0.0.1:55432/coderog';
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
    DATABASE_PLATFORM_URL: PLATFORM_URL,
    TENANCY_MODE: 'multi',
    BASE_DOMAIN: 'lms.test',
    PUBLIC_URL: 'http://lms.test',
    APP_KEY: '0123456789abcdef'.repeat(4),
    STORAGE_PATH: path.join(tmpdir(), 'coderog-test-files'),
    ...overrides,
  });
}

export async function startApp(
  overrides: Partial<Record<keyof AppConfig, string>> = {},
  plugins: Plugin[] = [],
): Promise<NestFastifyApplication> {
  const app = await createApp(testConfig(overrides), plugins);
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

export const PASSWORD = 'correct horse battery';
const passwordHash = await hashPassword(PASSWORD);

export interface TestTenant {
  id: string;
  slug: string;
  host: string;
  /** Unit ids: `north` contains `north-a` and `north-b`; `south` stands next to it. */
  units: Record<'north' | 'north-a' | 'north-b' | 'south', string>;
}

/** A tenant of its own for each test file, so files can run at the same time. */
export async function freshTenant(): Promise<TestTenant> {
  const slug = `t-${randomBytes(6).toString('hex')}`;
  return withClient(OWNER_URL, async (client) => {
    await createTenant(client, {
      slug,
      name: `Tenant ${slug}`,
      type: 'institute',
      defaultLocale: 'en',
      enabledLocales: ['en'],
      timeZone: 'UTC',
      currency: 'USD',
      primaryColor: '#1d4ed8',
      units: [
        {
          kind: 'region',
          name: 'north',
          children: [
            { kind: 'branch', name: 'north-a' },
            { kind: 'branch', name: 'north-b' },
          ],
        },
        { kind: 'branch', name: 'south' },
      ],
    });
    const id = await tenantId(slug);
    await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [id]);
    const { rows } = await client.query<{ id: string; name: string }>(
      'SELECT id, name FROM org_units',
    );
    const units = Object.fromEntries(rows.map((row) => [row.name, row.id])) as TestTenant['units'];
    return { id, slug, host: `${slug}.lms.test`, units };
  });
}

export interface Person {
  id: string;
  username: string;
  cookie: string;
  /** Sends a request as this person. */
  call: (method: Method, url: string, payload?: object) => Promise<Reply>;
}
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Reply = Awaited<ReturnType<NestFastifyApplication['inject']>>;

type Role = { place?: string | null } & ({ preset: PresetRoleKey } | { permissions: Permission[] });

/** Adds someone with these roles, already signed in. */
export async function addPerson(
  app: NestFastifyApplication,
  tenant: TestTenant,
  roles: Role[],
  fields: { email?: string } = {},
): Promise<Person> {
  const username = `u-${randomBytes(6).toString('hex')}`;
  const token = newToken();
  const id = await asOwner(tenant, async (client) => {
    const user = await client.query<{ id: string }>(
      `INSERT INTO users (tenant_id, display_name, username, email, status, password_hash)
       VALUES ($1, $2, $2, $3, 'active', $4) RETURNING id`,
      [tenant.id, username, fields.email ?? null, passwordHash],
    );
    const userId = user.rows[0]!.id;
    for (const role of roles) {
      let roleId: string | null = null;
      if ('permissions' in role) {
        const custom = await client.query<{ id: string }>(
          'INSERT INTO roles (tenant_id, name, permissions) VALUES ($1, $2, $3) RETURNING id',
          [tenant.id, `role-${randomBytes(6).toString('hex')}`, role.permissions],
        );
        roleId = custom.rows[0]!.id;
      }
      await client.query(
        `INSERT INTO role_assignments (tenant_id, user_id, preset, role_id, org_unit_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [tenant.id, userId, 'preset' in role ? role.preset : null, roleId, role.place ?? null],
      );
    }
    await client.query(
      `INSERT INTO sessions (tenant_id, user_id, token_hash, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, '192.0.2.1', 'test', now() + interval '1 day')`,
      [tenant.id, userId, hashToken(token)],
    );
    return userId;
  });
  return { id, username, cookie: `coderog=${token}`, call: caller(app, tenant.host, token) };
}

export const caller =
  (app: NestFastifyApplication, host: string, token?: string): Person['call'] =>
  (method, url, payload) =>
    app.inject({
      method,
      url: `/api/v1${url}`,
      headers: { host, ...(token ? { cookie: `coderog=${token}` } : {}) },
      ...(payload ? { payload } : {}),
    });

/** Direct database access inside one tenant, for preparing and checking tests. */
export async function asOwner<T>(
  tenant: Pick<TestTenant, 'id'>,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  return withClient(OWNER_URL, async (client) => {
    await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [tenant.id]);
    return work(client);
  });
}

/** The six digits of the app, with the step they belong to. */
export function appCode(secretText: string, offset = 0): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secretText].map((c) => letters.indexOf(c).toString(2).padStart(5, '0')).join('');
  const bytes = (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2));
  return totpCode(Buffer.from(bytes), currentStep() + offset);
}

/**
 * Puts a tenant into a cell of its own. The worker of an application with that CELL_ID then does
 * only the work of this tenant, and no other test gets hold of it.
 */
export async function ownCell(tenant: TestTenant): Promise<string> {
  const cell = `cell-${tenant.slug}`;
  await withClient(OWNER_URL, async (client) => {
    await client.query(`INSERT INTO cells (id, region) VALUES ($1, 'test')`, [cell]);
    await client.query('UPDATE tenants SET cell_id = $1 WHERE id = $2', [cell, tenant.id]);
  });
  return cell;
}

/** Does everything that is queued, also what would wait until later. */
export async function workNow(
  app: NestFastifyApplication,
  tenant: TestTenant,
  type = '%',
): Promise<void> {
  const worker = app.get(Worker);
  for (;;) {
    const { rowCount } = await withClient(OWNER_URL, (client) =>
      client.query(
        `UPDATE jobs SET run_at = now() WHERE tenant_id = $1 AND failed_at IS NULL AND type LIKE $2`,
        [tenant.id, type],
      ),
    );
    if (!rowCount) return;
    while (await worker.runOne());
  }
}

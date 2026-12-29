import net from 'node:net';
import { ne, sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterEach, expect, it } from 'vitest';
import { createPool, isUnavailable, transaction } from '../src/database/connections.js';
import { tenantSettings } from '../src/database/schema.js';
import { statementName } from '../src/database/statements.js';
import { APP_URL, OWNER_URL, startApp, tenantId } from './support.js';

/** Stands between a pool and the database, and can go away like a machine that fails. */
class Line {
  readonly #sockets = new Set<net.Socket>();
  #refuse = false;
  readonly #server = net.createServer((client) => {
    const { hostname, port } = new URL(APP_URL);
    const server = net.connect(Number(port), hostname);
    for (const socket of [client, server]) {
      this.#sockets.add(socket);
      socket.on('error', () => undefined);
      socket.on('close', () => this.#sockets.delete(socket));
    }
    client.pipe(server).pipe(client);
    if (this.#refuse) this.cut();
  });
  async open(): Promise<string> {
    await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve));
    const url = new URL(APP_URL);
    url.host = `127.0.0.1:${(this.#server.address() as net.AddressInfo).port}`;
    return url.href;
  }
  cut(): void {
    this.#sockets.forEach((socket) => socket.destroy());
  }
  fail(): void {
    this.#refuse = true;
    this.cut();
  }
  repair(): void {
    this.#refuse = false;
  }
  close(): void {
    this.cut();
    this.#server.close();
  }
}

const line: { current?: Line; pool?: pg.Pool } = {};
afterEach(async () => {
  await line.pool?.end();
  line.current?.close();
  delete line.pool;
  delete line.current;
});
async function connect(max: number) {
  line.current = new Line();
  line.pool = createPool({ connectionString: await line.current.open(), max });
  return { line: line.current, pool: line.pool };
}
const failure = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => error,
  );

it('survives a connection that is lost in the middle of a transaction', async () => {
  const { line, pool } = await connect(1);
  const error = await failure(
    transaction(pool, async (tx) => {
      await tx.execute(sql`SELECT 1`);
      line.cut();
      // Nothing is asked just now, so only the event tells about it.
      await new Promise((resolve) => setTimeout(resolve, 50));
      await tx.execute(sql`SELECT 2`);
    }),
  );
  expect(isUnavailable(error)).toBe(true);
  // The pool has a single connection. It must not be lost.
  await expect(transaction(pool, () => Promise.resolve('works'))).resolves.toBe('works');
});

it('works again after a time without the database', async () => {
  const { line, pool } = await connect(2);
  await transaction(pool, () => Promise.resolve());
  // The connection looks fine until BEGIN is sent.
  const client = await pool.connect();
  client.release();
  line.fail();
  for (let i = 0; i < 6; i++) {
    expect(isUnavailable(await failure(transaction(pool, () => Promise.resolve())))).toBe(true);
  }
  line.repair();
  await expect(transaction(pool, () => Promise.resolve('works'))).resolves.toBe('works');
  expect(pool.waitingCount).toBe(0);
});

it('gives the connection back when BEGIN fails', async () => {
  const { pool } = await connect(1);
  const client = await pool.connect();
  const query = client.query.bind(client);
  let failed = 0;
  client.query = ((...args: Parameters<typeof query>) => {
    const text = (args[0] as unknown as { text?: string }).text ?? args[0];
    if (text !== 'begin' || failed++) return query(...args);
    return Promise.reject(new Error('Connection terminated unexpectedly'));
  }) as typeof client.query;
  client.release();
  expect(isUnavailable(await failure(transaction(pool, () => Promise.resolve())))).toBe(true);
  expect(failed).toBe(1);
  await expect(transaction(pool, () => Promise.resolve('works'))).resolves.toBe('works');
});

it('keeps a connection after an ordinary mistake', async () => {
  const { pool } = await connect(1);
  const pid = () =>
    transaction(pool, async (tx) => (await tx.execute(sql`SELECT pg_backend_pid() pid`)).rows[0]);
  const before = await pid();
  const error = await failure(transaction(pool, (tx) => tx.execute(sql`SELECT 1/0`)));
  expect(isUnavailable(error)).toBe(false);
  expect(await pid()).toEqual(before);
});

it('says that it can be tried again', async () => {
  const nowhere = new URL(OWNER_URL);
  nowhere.port = '1';
  const app = await startApp({ DATABASE_URL: nowhere.href });
  const reply = await app.inject({ url: '/api/v1/site', headers: { host: 'nimali.lms.test' } });
  expect([reply.statusCode, reply.json<{ code: string }>().code]).toEqual([
    503,
    'database_unavailable',
  ]);
  await app.close();
});

it('keeps tenants apart when the database reuses a plan', async () => {
  const pool = createPool({ connectionString: APP_URL, max: 1 });
  const tenants = [await tenantId('nimali'), await tenantId('brightpath')];
  const prepared = () =>
    transaction(pool, async (tx) => {
      const { rows } = await tx.execute(
        sql`SELECT generic_plans::int plans FROM pg_prepared_statements WHERE statement LIKE ${'%from "tenant_settings"%'}`,
      );
      return rows as { plans: number }[];
    });
  for (let i = 0; i < 30; i++) {
    const tenant = tenants[i % 2]!;
    const found = await transaction(pool, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.tenant_id', ${tenant}, true)`);
      return tx
        .select({ tenant: tenantSettings.tenantId })
        .from(tenantSettings)
        .where(ne(tenantSettings.currency, ''));
    });
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found.map((row) => row.tenant))).toEqual(new Set([tenant]));
  }
  // Without a tenant there is nothing, with the same plan too.
  const nobody = await transaction(pool, (tx) =>
    tx
      .select({ tenant: tenantSettings.tenantId })
      .from(tenantSettings)
      .where(ne(tenantSettings.currency, '')),
  );
  expect(nobody).toEqual([]);
  const [statement] = await prepared();
  expect(statement!.plans).toBeGreaterThan(5);
  await pool.end();
});

it('names only queries that come again, and not too many', () => {
  const name = () => statementName('SELECT something that comes again');
  expect([name(), name(), name(), name()]).toEqual(Array(4).fill(undefined));
  expect(name()).toMatch(/^q[\w-]{20}$/);
  expect(name()).toBe(name());
  for (let i = 0; i < 500; i++) for (let k = 0; k < 6; k++) statementName(`SELECT ${i}`);
  expect(statementName('SELECT 499')).toBeUndefined();
});

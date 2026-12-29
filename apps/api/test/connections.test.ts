import net from 'node:net';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { afterEach, expect, it } from 'vitest';
import { createPool, isUnavailable, transaction } from '../src/database/connections.js';
import { APP_URL, OWNER_URL, startApp } from './support.js';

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

import { type DrizzleConfig } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { statementName } from './statements.js';

/** A pool that survives a database that stops, restarts or moves to another server. */
export function createPool(options: pg.PoolConfig): pg.Pool {
  const pool = new pg.Pool({
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 5_000,
    ...options,
  });
  // A lost connection is reported twice: as the failure of its query, which the caller sees, and as
  // an event. Without a listener, the event ends the process. The pool only listens while a
  // connection is idle, so one that is lost in the middle of a transaction needs its own.
  pool.on('error', () => undefined);
  pool.on('connect', (client) => client.on('error', () => undefined));
  return pool;
}

export type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

/**
 * Runs the work in one transaction. Drizzle can do this with a pool too, but it keeps the connection
 * for ever when BEGIN fails. A database that was away for a moment would then block the server.
 */
export async function transaction<T>(
  pool: pg.Pool,
  work: (tx: Transaction) => Promise<T>,
  options: DrizzleConfig = {},
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    return await drizzle(withNames(client), options).transaction(work);
  } catch (error) {
    broken = isUnavailable(error);
    throw error;
  } finally {
    client.release(broken);
  }
}

/** The same connection, but queries with values go out as named statements. */
function withNames(client: pg.PoolClient): pg.PoolClient {
  const query = (config: pg.QueryConfig, values?: unknown[]) =>
    client.query(values?.length ? { ...config, name: statementName(config.text) } : config, values);
  return { query } as unknown as pg.PoolClient;
}

const NETWORK = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ETIMEDOUT',
]);
/** The driver gives these no code. */
const MESSAGE =
  /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/;

/** The database could not be reached, or went away. Trying again later can work. */
export function isUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: string }).code ?? '';
  return (
    // Of a query, not of a call to another service: those are caught where they are made.
    (error instanceof pg.DatabaseError
      ? // Connection problems, too many connections, and a server that stops, starts or is a copy.
        /^(08|53300|57P0[1-3]|25006)/.test(code)
      : NETWORK.has(code) || MESSAGE.test(error.message)) || isUnavailable(error.cause)
  );
}

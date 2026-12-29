import { createHash } from 'node:crypto';

/** Each connection of the database keeps the plans, so this limits its memory. */
const MOST = 200;
/** Rare queries, and lists that are always of another length, are not worth a place. */
const USES = 5;

const names = new Map<string, string>();
let uses = new Map<string, number>();

/**
 * A name for queries that come again and again. PostgreSQL then plans them only the first few times.
 * With row-level security, planning takes ten times as long as running most of them. PgBouncer
 * passes named statements on, also when each transaction gets another connection.
 */
export function statementName(text: string): string | undefined {
  const known = names.get(text);
  if (known || names.size >= MOST) return known;
  const count = (uses.get(text) ?? 0) + 1;
  if (count < USES) {
    if (uses.size >= 1000) uses = new Map();
    uses.set(text, count);
    return undefined;
  }
  uses.delete(text);
  const name = `q${createHash('sha256').update(text).digest('base64url').slice(0, 20)}`;
  names.set(text, name);
  return name;
}

import { finished, type PassThrough, Readable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DataExportLink } from '@coderog/contracts';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { ZipFile } from 'yazl';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { files, tenantLogos } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { type CsvRow, toCsv } from '../../http/csv.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { FILE_STORAGE, type FileStorage, storageKey } from '../files/index.js';
import { AccountService, open, seal } from '../identity/index.js';
import { currentTenant, runAsTenant, TenantDb } from '../tenancy/index.js';
import { EXPORTED } from './exported-tables.js';

const LINK_MS = 5 * 60_000;
const PAGE = 1000;
/** Pictures, recordings and the like are compressed already. */
const COMPRESSES = /^text\/|json|xml|csv/;

type InTenant = <T>(work: () => Promise<T>) => Promise<T>;

type FileRow = Pick<typeof files.$inferSelect, 'id' | 'name' | 'mimeType' | 'size'>;

interface Column {
  name: string;
  type: string;
  /** Its place in the primary key. */
  key: number | null;
}

/**
 * Everything of an organization in one ZIP file. It is made while it is downloaded, so nothing has to
 * be stored, however large it is. Each part is a short query of its own: a slow connection never
 * holds the database.
 */
@Injectable()
export class ExportService {
  private readonly log = new Logger(ExportService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AccountService) private readonly account: AccountService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  /** The password is asked here, and the browser then saves the file from a link of its own. */
  async link(auth: Auth, password: string): Promise<DataExportLink> {
    await this.account.confirmPassword(auth, password);
    const until = Buffer.from(JSON.stringify({ userId: auth.userId, until: Date.now() + LINK_MS }));
    const token = seal(until, this.config.APP_KEY, context()).toString('base64url');
    return { url: `/api/v1/organization/export?key=${token}` };
  }

  async start(
    auth: Auth,
    token: string,
    client: ClientInfo,
  ): Promise<{ name: string; zip: Readable }> {
    this.check(auth, token);
    await this.db.run((tx) =>
      this.audit.record(tx, client, {
        action: 'data.exported',
        actor: { id: auth.userId, name: auth.displayName },
        details: { what: 'everything' },
      }),
    );
    const tenant = currentTenant();
    const zip = new ZipFile();
    const output = zip.outputStream as PassThrough;
    // Such as a file that is shorter than the database says.
    zip.on('error', (error: Error) => output.destroy(error));
    const archive = new Archive(zip, output);
    // Not awaited: it goes on while the browser reads.
    void this.fill(archive, <T>(work: () => Promise<T>) => runAsTenant(tenant, work)).catch(
      (error: unknown) => {
        if (archive.closed) return;
        this.log.error({ err: error, tenant: tenant.slug }, 'An export broke off');
        // The download then fails visibly. A file that only looks complete would be worse.
        output.destroy(error as Error);
      },
    );
    const day = new Date().toISOString().slice(0, 10);
    return { name: `${tenant.slug}-${day}.zip`, zip: output };
  }

  private check(auth: Auth, token: string): void {
    try {
      const content = open(Buffer.from(token, 'base64url'), this.config.APP_KEY, context());
      const { userId, until } = JSON.parse(content.toString()) as { userId: string; until: number };
      if (userId === auth.userId && until > Date.now()) return;
    } catch {
      // Not a link of ours.
    }
    throw new ProblemException(410, 'link_expired', 'This link was already used or has expired');
  }

  private async fill(archive: Archive, inTenant: InTenant) {
    await archive.add('README.txt', Readable.from([README]));
    const columns = await inTenant(() => this.columns());
    for (const [table, hidden] of Object.entries(EXPORTED)) {
      const all = columns.get(table);
      if (!all) throw new Error(`There is no table ${table}`);
      const rows = async function* (self: ExportService) {
        let after: string[] | null = null;
        do {
          const page = await inTenant(() => self.page(table, all, hidden, after));
          yield page.rows;
          after = page.last;
        } while (after);
      };
      const shown = all.map(({ name }) => name).filter((name) => !hidden.includes(name));
      await archive.add(`data/${table}.json`, Readable.from(toJson(rows(this))));
      await archive.add(`spreadsheets/${table}.csv`, Readable.from(toTable(shown, rows(this))));
    }
    await this.addLogo(archive, inTenant);
    await this.addFiles(archive, inTenant);
    archive.end();
  }

  /** The columns of every table, straight from the database, so a new one is never forgotten. */
  private async columns(): Promise<Map<string, Column[]>> {
    const { rows } = await this.db.run((tx) =>
      tx.execute<Record<string, unknown> & Column & { table: string }>(sql`
        SELECT c.relname AS table, a.attname AS name, format_type(a.atttypid, NULL) AS type,
          array_position(i.indkey::int[], a.attnum::int) AS key
        FROM pg_class c
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
        ORDER BY c.relname, a.attnum`),
    );
    const tables = new Map<string, Column[]>();
    for (const { table, name, type, key } of rows) {
      tables.set(table, [...(tables.get(table) ?? []), { name, type, key }]);
    }
    return tables;
  }

  /** The next rows in the order of the primary key, each as the text of a JSON object. */
  private async page(
    table: string,
    columns: Column[],
    hidden: readonly string[],
    after: string[] | null,
  ): Promise<{ rows: string[]; last: string[] | null }> {
    const key = columns.filter((column) => column.key !== null).sort((a, b) => a.key! - b.key!);
    const names = sql.join(
      key.map(({ name }) => sql.identifier(name)),
      sql`, `,
    );
    // Types come from the database's own catalogue, never from a visitor.
    const values = after?.map((value, index) => sql`${value}::${sql.raw(key[index]!.type)}`);
    const { rows } = await this.db.run((tx) =>
      tx.execute<{ row: string; key: string[] }>(sql`
        SELECT (to_jsonb(t) - ARRAY[${sql.join(
          [...hidden, ''].map((name) => sql`${name}`),
          sql`, `,
        )}]::text[])::text AS row,
          ARRAY[${sql.join(
            key.map(({ name }) => sql`t.${sql.identifier(name)}::text`),
            sql`, `,
          )}] AS key
        FROM ${sql.identifier(table)} t
        ${values ? sql`WHERE (${names}) > (${sql.join(values, sql`, `)})` : sql``}
        ORDER BY ${names} LIMIT ${PAGE}`),
    );
    return {
      rows: rows.map(({ row }) => row),
      last: rows.length === PAGE ? rows.at(-1)!.key : null,
    };
  }

  private async addLogo(archive: Archive, inTenant: InTenant) {
    const [logo] = await inTenant(() => this.db.run((tx) => tx.select().from(tenantLogos)));
    if (!logo) return;
    await archive.add(`logo.${logo.mimeType.split('/')[1]!}`, Readable.from([logo.content]));
  }

  private async addFiles(archive: Archive, inTenant: InTenant) {
    const missing: string[] = [];
    let after: string | null = null;
    do {
      const page: FileRow[] = await inTenant(() => this.filesAfter(after));
      for (const { id, name, mimeType, size } of page) {
        const path = `files/${id}/${safeName(name)}`;
        const content = await inTenant(() => this.storage.content(storageKey(id)));
        // Somebody can delete a file while the export runs.
        if (content)
          await archive.add(path, content, { size, compress: COMPRESSES.test(mimeType) });
        else missing.push(path);
      }
      after = page.length === PAGE ? page.at(-1)!.id : null;
    } while (after);
    if (missing.length > 0) {
      await archive.add('missing-files.txt', Readable.from([`${missing.join('\r\n')}\r\n`]));
    }
  }

  private filesAfter(id: string | null): Promise<FileRow[]> {
    return this.db.run((tx) =>
      tx
        .select({ id: files.id, name: files.name, mimeType: files.mimeType, size: files.size })
        .from(files)
        .where(and(eq(files.ready, true), id ? gt(files.id, id) : undefined))
        .orderBy(asc(files.id))
        .limit(PAGE),
    );
  }
}

/** Adds one thing after the other, and stops when nobody reads any more. */
class Archive {
  closed = false;
  private current: Readable | null = null;
  private readonly gone: Promise<never>;

  constructor(
    private readonly zip: ZipFile,
    output: Readable,
  ) {
    this.gone = new Promise((_, reject) => {
      finished(output, { writable: false }, () => {
        this.closed = true;
        this.current?.destroy();
        reject(new Error('The download ended'));
      });
    });
    this.gone.catch(() => undefined);
  }

  async add(
    path: string,
    content: Readable,
    options: { size?: number; compress?: boolean } = {},
  ): Promise<void> {
    this.current = content;
    if (this.closed) content.destroy();
    const done = new Promise<void>((resolve, reject) => {
      finished(content, { writable: false }, (error) => (error ? reject(error) : resolve()));
    });
    this.zip.addReadStream(content, path, options);
    await Promise.race([done, this.gone]);
  }

  end(): void {
    this.zip.end();
  }
}

const context = () => `export:${currentTenant().id}`;

async function* toJson(pages: AsyncIterable<string[]>): AsyncGenerator<string> {
  let first = true;
  yield '[';
  for await (const page of pages) {
    if (page.length === 0) continue;
    yield `${first ? '\n' : ',\n'}${page.join(',\n')}`;
    first = false;
  }
  yield '\n]\n';
}

async function* toTable(columns: string[], pages: AsyncIterable<string[]>): AsyncGenerator<string> {
  yield toCsv([columns]);
  for await (const page of pages) {
    if (page.length === 0) continue;
    const rows = page.map((text): CsvRow => {
      const row = JSON.parse(text) as Record<string, unknown>;
      return columns.map((name) => {
        const value = row[name] ?? null;
        if (value === null || typeof value === 'number' || typeof value === 'string') return value;
        return JSON.stringify(value);
      });
    });
    // The mark at the start belongs only to the beginning of the file.
    yield toCsv(rows).slice(1);
  }
}

/** A name that every system can unpack, and that never leaves its folder. */
export const safeName = (name: string) =>
  // eslint-disable-next-line no-control-regex
  name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+|[. ]+$/g, '_') || '_';

const README = `Everything that this organization keeps in CodeROG LMS.\r
\r
data/          Each kind of information as JSON, exactly as it was stored. For other programs.\r
spreadsheets/  The same for Excel and similar programs. A text that begins with =, +, - or @ has an\r
               apostrophe in front, because it could otherwise run as a formula.\r
files/         Every uploaded file, in a folder with its id. data/files.json tells where it belongs.\r
\r
Amounts of money are whole numbers of the smallest unit of the currency, such as cents.\r
Times are in UTC. Ids connect the tables: user_id in one is id in users.\r
\r
Passwords, two-factor secrets and the keys of other services are not included.\r
\r
This contains personal details of everyone in the organization. Keep it in a safe place.\r
`;

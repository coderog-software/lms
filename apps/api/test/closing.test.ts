import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type {
  AuditList,
  Closing,
  CourseDetail,
  DataExportLink,
  FileUpload,
  Lesson,
  Overview,
} from '@coderog/contracts';
import { AwsClient } from 'aws4fetch';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { safeName } from '../src/modules/closing/export.service.js';
import { EXPORTED, NOT_EXPORTED } from '../src/modules/closing/exported-tables.js';
import { Worker } from '../src/modules/jobs/index.js';
import { Mailer } from '../src/modules/mail/index.js';
import {
  addPerson,
  asOwner,
  freshTenant,
  ownCell,
  OWNER_URL,
  PASSWORD,
  type Person,
  startApp,
  type TestTenant,
  withClient,
} from './support.js';

const S3 = {
  S3_ENDPOINT: process.env.TEST_S3_URL ?? 'http://127.0.0.1:57070',
  S3_BUCKET: `closing-${Date.now().toString(36)}`,
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'test',
  S3_SECRET_ACCESS_KEY: 'test-secret',
};

let folder: string;
let app: NestFastifyApplication;
let tenant: TestTenant;
let owner: Person;

beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'coderog-closing-'));
  tenant = await freshTenant();
  app = await startApp({
    STORAGE_PATH: path.join(folder, 'files'),
    CELL_ID: await ownCell(tenant),
  });
  owner = await addPerson(app, tenant, [{ preset: 'owner' }], { email: 'owner@example.com' });
});
afterAll(async () => {
  await app.close();
  await rm(folder, { recursive: true });
});

const code = (reply: { statusCode: number; json: () => { code?: string } }) => [
  reply.statusCode,
  reply.json().code,
];

/** Uploads through the API, wherever the files are kept. */
async function upload(person: Person, name: string, content: string): Promise<string> {
  const course = (await person.call('POST', '/courses', { title: 'Files' })).json<CourseDetail>();
  const { modules } = (
    await person.call('POST', `/courses/${course.id}/modules`, { title: 'One' })
  ).json<CourseDetail>();
  const lesson = (
    await person.call('POST', `/courses/${course.id}/lessons`, {
      moduleId: modules[0]!.id,
      title: '=1+1',
    })
  ).json<Lesson>();
  const place = (
    await person.call('POST', `/lessons/${lesson.id}/files`, {
      name,
      size: Buffer.byteLength(content),
    })
  ).json<FileUpload>();
  if (place.url.startsWith('http')) {
    const sent = await fetch(place.url, {
      method: 'PUT',
      headers: place.headers,
      body: content,
    });
    expect(sent.status).toBe(200);
  } else {
    const sent = await app.inject({
      method: 'PUT',
      url: place.url,
      headers: {
        host: tenant.host,
        cookie: person.cookie,
        'content-type': 'application/octet-stream',
      },
      payload: Buffer.from(content),
    });
    expect(sent.statusCode).toBe(204);
  }
  expect((await person.call('POST', `/files/${place.id}/complete`)).statusCode).toBe(200);
  return place.id;
}

/** Downloads everything and unpacks it with a program that knows nothing about ours. */
async function takeOut(person: Person): Promise<(name: string) => Promise<string>> {
  const link = await person.call('POST', '/organization/export', { password: PASSWORD });
  expect(link.statusCode).toBe(200);
  const reply = await person.call('GET', link.json<DataExportLink>().url.replace('/api/v1', ''));
  expect(reply.statusCode).toBe(200);
  expect(reply.headers).toMatchObject({
    'content-type': 'application/zip',
    'cache-control': 'no-store',
    'content-disposition': expect.stringMatching(/filename="t-.*\.zip"/) as string,
  });
  const place = await mkdtemp(path.join(folder, 'export-'));
  await writeFile(path.join(place, 'all.zip'), reply.rawPayload);
  execFileSync('unzip', ['-q', 'all.zip'], { cwd: place });
  return (name) => readFile(path.join(place, name), 'utf8');
}

describe('taking all data out', () => {
  it('knows what to do with every table of an organization', async () => {
    const { rows } = await withClient(OWNER_URL, (client) =>
      client.query<{ name: string }>(
        `SELECT table_name AS name FROM information_schema.columns
         WHERE table_schema = 'public' AND column_name = 'tenant_id' AND is_nullable = 'NO'`,
      ),
    );
    const tables = rows.map(({ name }) => name).filter((name) => name !== 'tenant_domains');
    expect([...Object.keys(EXPORTED), ...NOT_EXPORTED].sort()).toEqual(tables.sort());
  });

  it('never contains a column that holds a secret', async () => {
    const { rows } = await withClient(OWNER_URL, (client) =>
      client.query<{ table: string; column: string }>(
        `SELECT table_name AS table, column_name AS column FROM information_schema.columns
         WHERE table_schema = 'public'
           AND (data_type = 'bytea' OR column_name ~ '(secret|password|token|hash)')`,
      ),
    );
    const open = rows.filter(
      ({ table, column }) => table in EXPORTED && !EXPORTED[table]!.includes(column),
    );
    expect(open).toEqual([]);
  });

  it('holds every row, exactly, and the uploaded files', async () => {
    const id = await upload(owner, 'Übung: 1.txt', 'Hello');
    // More than one page of a table, and a key of several columns.
    await asOwner(tenant, async (client) => {
      await client.query(
        `INSERT INTO users (tenant_id, display_name, username, status)
         SELECT $1, '+94 ' || n, 'many-' || n, 'invited' FROM generate_series(1, 2100) n`,
        [tenant.id],
      );
      await client.query(
        `INSERT INTO profiles (tenant_id, user_id)
         SELECT tenant_id, id FROM users WHERE username LIKE 'many-%'`,
      );
    });
    const read = await takeOut(owner);

    const people = JSON.parse(await read('data/users.json')) as Record<string, unknown>[];
    expect(new Set(people.map((person) => person.id)).size).toBe(2101);
    expect(people.find((person) => person.username === 'many-7')?.display_name).toBe('+94 7');
    expect(JSON.stringify(people)).not.toMatch(/argon2|password|totp_secret/);
    expect(JSON.parse(await read('data/profiles.json'))).toHaveLength(2100);

    const sheet = await read('spreadsheets/users.csv');
    expect(sheet.trimEnd().split('\r\n')).toHaveLength(2102);
    expect(sheet.match(/\uFEFF/g)).toHaveLength(1);
    expect(await read('spreadsheets/lessons.csv')).toContain("'=1+1");
    expect(await read('data/lessons.json')).toContain('"=1+1"');
    expect(await read(`files/${id}/Übung_ 1.txt`)).toBe('Hello');
    expect(await read('README.txt')).toContain('Passwords');
    // Everyone else's data stays out.
    const ids = new Set(people.map((person) => person.tenant_id));
    expect([...ids]).toEqual([tenant.id]);

    const { items } = (await owner.call('GET', '/audit-logs')).json<AuditList>();
    expect(items[0]).toMatchObject({ action: 'data.exported', details: { what: 'everything' } });
  });

  it('names a file that is missing, instead of failing', async () => {
    const id = await upload(owner, 'gone.txt', 'Gone');
    await rm(path.join(folder, 'files', tenant.id, id));
    const read = await takeOut(owner);
    expect(await read('missing-files.txt')).toBe(`files/${id}/gone.txt\r\n`);
  });

  it('needs the password and a fresh link of the same person', async () => {
    const wrong = await owner.call('POST', '/organization/export', { password: 'not this one' });
    expect(code(wrong)).toEqual([422, 'wrong_password']);
    const { url } = (
      await owner.call('POST', '/organization/export', { password: PASSWORD })
    ).json<DataExportLink>();
    const path = url.replace('/api/v1', '');
    const other = await addPerson(app, tenant, [{ preset: 'owner' }]);
    expect(code(await other.call('GET', path))).toEqual([410, 'link_expired']);
    expect(code(await owner.call('GET', '/organization/export?key=abc'))).toEqual([
      410,
      'link_expired',
    ]);
    vi.useFakeTimers({ now: Date.now() + 6 * 60_000, toFake: ['Date'] });
    try {
      expect(code(await owner.call('GET', path))).toEqual([410, 'link_expired']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('works with files in S3', async () => {
    const client = new AwsClient({
      accessKeyId: S3.S3_ACCESS_KEY_ID,
      secretAccessKey: S3.S3_SECRET_ACCESS_KEY,
      service: 's3',
    });
    await client.fetch(`${S3.S3_ENDPOINT}/${S3.S3_BUCKET}`, { method: 'PUT' });
    const other = await startApp(S3);
    try {
      const place = await freshTenant();
      const person = await addPerson(other, place, [{ preset: 'owner' }]);
      const id = await upload(person, 'note.txt', 'From S3');
      const read = await takeOut(person);
      expect(await read(`files/${id}/note.txt`)).toBe('From S3');
    } finally {
      await other.close();
    }
  });

  it.each([
    ['../../etc/passwd', '__.._etc_passwd'],
    ['a\\b:c.txt', 'a_b_c.txt'],
    ['..', '_'],
    ['trailing. ', 'trailing_'],
    ['சான்றிதழ்.pdf', 'சான்றிதழ்.pdf'],
  ])('names %j safely', (name, expected) => expect(safeName(name)).toBe(expected));
});

describe('deleting an organization', () => {
  const exists = async (id: string) =>
    (
      await withClient(OWNER_URL, (client) =>
        client.query('SELECT 1 FROM tenants WHERE id = $1', [id]),
      )
    ).rowCount === 1;
  const plan = (person: Person, place: TestTenant, input: object = {}) =>
    person.call('POST', '/organization/deletion', {
      password: PASSWORD,
      name: `Tenant ${place.slug}`,
      ...input,
    });
  /** The handler itself, so that no other test's worker gets the job first. */
  const work = (type: string, payload: object) =>
    (
      app.get<unknown>(Worker) as {
        handlers: Map<string, (payload: object) => Promise<void>>;
      }
    ).handlers.get(type)!(payload);

  it('needs the password and the name, waits 30 days, and can be cancelled', async () => {
    expect(code(await plan(owner, tenant, { password: 'no' }))).toEqual([422, 'wrong_password']);
    expect(code(await plan(owner, tenant, { name: 'Other' }))).toEqual([422, 'wrong_name']);
    const { deletionAt, canDelete } = (await plan(owner, tenant)).json<Closing>();
    expect(canDelete).toBe(true);
    const days = (Date.parse(deletionAt!) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    // Asking again does not move the date.
    expect((await plan(owner, tenant)).json<Closing>().deletionAt).toBe(deletionAt);
    const overview = (await owner.call('GET', '/organization/overview')).json<Overview>();
    expect(overview.deletionAt).toBe(deletionAt);

    // Not due, so nothing happens, whoever asks.
    await work('organization.delete', { tenantId: tenant.id });
    expect(await exists(tenant.id)).toBe(true);

    const kept = await owner.call('DELETE', '/organization/deletion');
    expect(kept.json<Closing>().deletionAt).toBeNull();
    const { items } = (await owner.call('GET', '/audit-logs')).json<AuditList>();
    expect(items.slice(0, 2).map((item) => item.action)).toEqual([
      'organization.deletion_cancelled',
      'organization.deletion_planned',
    ]);
  });

  it('is not possible on a server for one organization', async () => {
    const place = await freshTenant();
    const single = await startApp({ TENANCY_MODE: 'single', SINGLE_TENANT_SLUG: place.slug });
    try {
      const person = await addPerson(single, place, [{ preset: 'owner' }]);
      expect((await person.call('GET', '/organization/deletion')).json<Closing>()).toEqual({
        canDelete: false,
        deletionAt: null,
      });
      expect(code(await plan(person, place))).toEqual([409, 'only_organization']);
    } finally {
      await single.close();
    }
  });

  it('tells the owners by email, unless it was cancelled', async () => {
    const mailer = app.get(Mailer);
    const send = vi.spyOn(mailer, 'send').mockResolvedValue();
    vi.spyOn(mailer, 'enabled', 'get').mockReturnValue(true);
    try {
      await plan(owner, tenant);
      const queued = () =>
        withClient(OWNER_URL, async (client) => {
          const { rows } = await client.query<{ days: number }>(
            `SELECT round(extract(epoch FROM run_at - now()) / 86400)::int AS days FROM jobs
             WHERE tenant_id = $1 AND type = 'organization.deletion_mail' ORDER BY run_at`,
            [tenant.id],
          );
          return rows.map(({ days }) => days);
        });
      expect(await queued()).toEqual([0, 27]);
      const worker = app.get(Worker);
      while (await worker.runOne());
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0]![0]).toMatchObject({
        to: 'owner@example.com',
        subject: expect.stringContaining('will be deleted on') as string,
        text: expect.stringContaining(`http://${tenant.host}/settings`) as string,
      });

      await owner.call('DELETE', '/organization/deletion');
      await withClient(OWNER_URL, (client) =>
        client.query('UPDATE jobs SET run_at = now() WHERE tenant_id = $1', [tenant.id]),
      );
      while (await worker.runOne());
      expect(await queued()).toEqual([]);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('is not stopped by rows that point at each other', async () => {
    const { rows } = await withClient(OWNER_URL, (client) =>
      client.query(
        `SELECT conrelid::regclass::text AS table, conname FROM pg_constraint c
         WHERE contype = 'f' AND connamespace = 'public'::regnamespace
           AND confdeltype IN ('a', 'r') AND NOT condeferrable
           AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.confrelid
             AND a.attname = 'tenant_id' AND a.attnum = ANY (c.confkey))`,
      ),
    );
    // Give a new one ON DELETE CASCADE, SET NULL or DEFERRABLE.
    expect(rows).toEqual([]);
  });

  it('removes every row and file when the time has come, and nothing of others', async () => {
    const gone = await freshTenant();
    const person = await addPerson(app, gone, [{ preset: 'owner' }]);
    const other = await freshTenant();
    const kept = await addPerson(app, other, [{ preset: 'owner' }]);
    const files = path.join(folder, 'files');
    // Written straight to the folder: other cells answer "wrong cell" to requests here.
    const add = async (id: string, userId: string) => {
      await asOwner({ id }, async (client) => {
        await client.query(
          `WITH unit AS (SELECT id FROM org_units WHERE kind = 'branch' LIMIT 1),
           course AS (INSERT INTO courses (tenant_id, title, org_unit_id) SELECT $1, 'C', id FROM unit RETURNING id),
           placed AS (INSERT INTO role_assignments (tenant_id, user_id, preset, org_unit_id) SELECT $1, $2, 'teacher', id FROM unit),
           enrolled AS (INSERT INTO enrollments (tenant_id, course_id, user_id) SELECT $1, id, $2 FROM course)
           SELECT 1`,
          [id, userId],
        );
        await client.query(
          `INSERT INTO jobs (tenant_id, type, payload)
           VALUES ($1, 'files.delete', '{"fileIds": ["00000000-0000-7000-8000-00000000000a"]}')`,
          [id],
        );
      });
    };
    await add(gone.id, person.id);
    await add(other.id, kept.id);
    await withClient(OWNER_URL, (client) =>
      client.query(
        `INSERT INTO plan_payments (org_id, plan_name, amount, currency) VALUES ($1, 'Basic', 500, 'USD')`,
        [gone.id],
      ),
    );
    for (const id of [gone.id, other.id]) {
      await mkdir(path.join(files, id), { recursive: true });
      await writeFile(path.join(files, id, 'left.part'), 'x');
    }

    await withClient(OWNER_URL, (client) =>
      client.query(`UPDATE tenants SET delete_at = now() - interval '1 second' WHERE id = $1`, [
        gone.id,
      ]),
    );
    await work('organization.delete', { tenantId: gone.id });
    expect(await exists(gone.id)).toBe(false);
    expect(await exists(other.id)).toBe(true);
    // A second worker, or a second try, finds nothing to do.
    await work('organization.delete', { tenantId: gone.id });

    await withClient(OWNER_URL, async (client) => {
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [gone.id]);
      for (const table of [...Object.keys(EXPORTED), ...NOT_EXPORTED]) {
        const { rowCount } = await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
        expect(rowCount, table).toBe(0);
      }
      const paid = await client.query(
        `SELECT org_id, org_name FROM plan_payments WHERE org_name = $1`,
        [`Tenant ${gone.slug}`],
      );
      expect(paid.rows).toEqual([{ org_id: null, org_name: `Tenant ${gone.slug}` }]);
      const log = await client.query(
        `SELECT count(*)::int AS entries FROM platform_audit_logs
         WHERE action = 'organization.deleted' AND target_id = $1`,
        [gone.id],
      );
      expect(log.rows).toEqual([{ entries: 1 }]);
    });

    await work('organization.delete_files', { tenantId: gone.id, fileIds: [] });
    expect(await readdir(files)).toContain(other.id);
    expect(await readdir(files)).not.toContain(gone.id);
    await expect(
      work('organization.delete_files', { tenantId: '..', fileIds: [] }),
    ).rejects.toThrow();
  });

  it('is started by the worker once, for its own cell', async () => {
    const due = await freshTenant();
    const cell = await ownCell(due);
    await withClient(OWNER_URL, async (client) => {
      await client.query('UPDATE tenants SET delete_at = now() WHERE id = $1', [due.id]);
      const queue = async (id: string) =>
        (await client.query<{ n: number }>('SELECT queue_due_deletions($1) AS n', [id])).rows[0]!.n;
      expect(await queue('other')).toBe(0);
      // In a transaction, so no other test's worker takes it.
      await client.query('BEGIN');
      expect(await queue(cell)).toBe(1);
      expect(await queue(cell)).toBe(0);
      await client.query('ROLLBACK');
    });
  });
});

import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:net';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AuditList, CourseDetail, FileUpload, Lesson, FileInfo } from '@coderog/contracts';
import { AwsClient } from 'aws4fetch';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { VirusScanner } from '../src/modules/files/virus-scanner.js';
import { parseRange } from '../src/modules/files/index.js';
import { FILE_STORAGE, type FileStorage, matchesType } from '../src/modules/files/index.js';
import { runAsTenant, TenantResolver } from '../src/modules/tenancy/index.js';
import { JobQueue, Worker } from '../src/modules/jobs/index.js';
import {
  addPerson,
  asOwner,
  freshTenant,
  type Person,
  startApp,
  type TestTenant,
} from './support.js';

const S3 = {
  S3_ENDPOINT: process.env.TEST_S3_URL ?? 'http://127.0.0.1:57070',
  S3_BUCKET: `test-${randomBytes(4).toString('hex')}`,
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'test',
  S3_SECRET_ACCESS_KEY: 'test-secret',
};
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(3_000_000)]);

/** Every scanner reports this harmless text. In two parts, so that none reports this file. */
const TEST_VIRUS = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD' + '-ANTIVIRUS-TEST-FILE!$H+H*';

/** Speaks like clamd, and finds only the text above. */
class FakeScanner {
  /** `down` hangs up. `limit` answers before it has read the file. */
  state: 'up' | 'down' | 'limit' = 'up';
  /** Runs before an answer about a file. */
  beforeAnswer: () => Promise<unknown> = () => Promise.resolve();
  private readonly server: Server = createServer((socket) => {
    socket.on('error', () => {});
    if (this.state === 'down') return void socket.destroy();
    let received = Buffer.alloc(0);
    socket.on('data', (part: Buffer) => {
      if (socket.writableEnded) return;
      received = Buffer.concat([received, part]);
      if (received.equals(Buffer.from('zPING\0'))) return void socket.end('PONG\0');
      if (this.state === 'limit') return void socket.end('INSTREAM size limit exceeded. ERROR\0');
      const content = contentOf(received);
      if (!content) return;
      const answer = content.includes(TEST_VIRUS) ? 'Eicar-Test-Signature FOUND' : 'OK';
      void this.beforeAnswer().then(() => socket.end(`stream: ${answer}\0`));
    });
  });

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `127.0.0.1:${(this.server.address() as { port: number }).port}`;
  }
  stop() {
    this.server.close();
  }
}
/** Null until the end has arrived. */
function contentOf(message: Buffer): Buffer | null {
  let at = 'zINSTREAM\0'.length;
  const parts: Buffer[] = [];
  while (at + 4 <= message.length) {
    const length = message.readUInt32BE(at);
    if (length === 0) return Buffer.concat(parts);
    parts.push(message.subarray(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return null;
}

describe.each(['a folder', 'S3'])('files in %s', (kind) => {
  let app: NestFastifyApplication;
  let tenant: TestTenant;
  let folder: string;
  const scanner = new FakeScanner();
  let owner: Person;
  let learner: Person;
  let stranger: Person;
  let courseId: string;
  let lessonId: string;

  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'coderog-files-'));
    if (kind === 'S3') {
      const client = new AwsClient({
        accessKeyId: S3.S3_ACCESS_KEY_ID,
        secretAccessKey: S3.S3_SECRET_ACCESS_KEY,
        service: 's3',
        region: S3.S3_REGION,
      });
      const made = await client.fetch(`${S3.S3_ENDPOINT}/${S3.S3_BUCKET}`, { method: 'PUT' });
      expect(made.status).toBe(200);
    }
    app = await startApp({
      STORAGE_PATH: folder,
      CLAMAV_ADDRESS: await scanner.start(),
      MAX_UPLOAD_MB: '4',
      TENANT_STORAGE_GB: '0.01',
      ...(kind === 'S3' ? S3 : {}),
    });
    tenant = await freshTenant();
    owner = await addPerson(app, tenant, [{ preset: 'owner' }]);
    learner = await addPerson(app, tenant, [{ preset: 'student' }]);
    stranger = await addPerson(app, tenant, [{ preset: 'student' }]);
    courseId = (await owner.call('POST', '/courses', { title: 'Files' })).json<CourseDetail>().id;
    const { modules } = (
      await owner.call('POST', `/courses/${courseId}/modules`, { title: 'One' })
    ).json<CourseDetail>();
    lessonId = await newLesson(modules[0]!.id);
    await owner.call('PATCH', `/courses/${courseId}`, { status: 'published' });
    await owner.call('POST', `/courses/${courseId}/students`, { userIds: [learner.id] });
  });
  afterAll(async () => {
    await app.close();
    scanner.stop();
    await rm(folder, { recursive: true });
  });

  async function newLesson(moduleId: string): Promise<string> {
    const { id } = (
      await owner.call('POST', `/courses/${courseId}/lessons`, { moduleId, title: 'With files' })
    ).json<Lesson>();
    await owner.call('PATCH', `/lessons/${id}`, { published: true });
    return id;
  }
  const start = (name: string, size: number, lesson = lessonId) =>
    owner.call('POST', `/lessons/${lesson}/files`, { name, size });
  /** Sends content as a browser does. */
  async function send({ url, method, headers }: FileUpload, content: Buffer, by = owner) {
    if (url.startsWith('http')) {
      const response = await fetch(url, { method, headers, body: new Uint8Array(content) });
      return response.status;
    }
    const response = await app.inject({
      method,
      url,
      headers: { ...headers, host: tenant.host, cookie: by.cookie },
      payload: content,
    });
    return response.statusCode;
  }
  async function upload(name: string, content: Buffer, lesson = lessonId) {
    const started = await start(name, content.length, lesson);
    expect(started.statusCode).toBe(201);
    const place = started.json<FileUpload>();
    expect([200, 204]).toContain(await send(place, content));
    return { id: place.id, reply: await owner.call('POST', `/files/${place.id}/complete`) };
  }
  /** Opens a file and follows the redirect to S3. */
  async function open(person: Person, id: string, headers: Record<string, string> = {}) {
    const response = await app.inject({
      url: `/api/v1/files/${id}/content`,
      headers: { ...headers, host: tenant.host, cookie: person.cookie },
    });
    if (response.statusCode !== 302) {
      const of = (name: string) => response.headers[name]?.toString() ?? null;
      return { status: response.statusCode, header: of, body: response.rawPayload };
    }
    const file = await fetch(response.headers.location!, { headers });
    return {
      status: file.status,
      header: (name: string) => file.headers.get(name),
      body: Buffer.from(await file.arrayBuffer()),
    };
  }

  it('uploads, opens and downloads a file', async () => {
    const { id, reply } = await upload('Notes සිංහල (1).pdf', PDF);
    expect(reply.json()).toEqual({
      id,
      name: 'Notes සිංහල (1).pdf',
      mimeType: 'application/pdf',
      size: PDF.length,
    });
    const file = await open(learner, id);
    expect(file.status).toBe(200);
    expect(file.body.equals(PDF)).toBe(true);
    expect(file.header('content-type')).toBe('application/pdf');
    expect(file.header('content-disposition')).toBe(
      "inline; filename*=UTF-8''Notes%20%E0%B7%83%E0%B7%92%E0%B6%82%E0%B7%84%E0%B6%BD%20%281%29.pdf",
    );
    const lesson = (await learner.call('GET', `/learning/lessons/${lessonId}`)).json<Lesson>();
    expect(lesson.files.map((f) => f.id)).toContain(id);

    const part = await open(learner, id, { range: 'bytes=10-19' });
    expect(part.status).toBe(206);
    expect(part.header('content-range')).toBe(`bytes 10-19/${PDF.length}`);
    expect(part.body.equals(PDF.subarray(10, 20))).toBe(true);
  });

  it('opens files only for people who may see the lesson', async () => {
    const { id } = await upload('private.txt', Buffer.from('Only for the class'));
    expect((await open(learner, id)).header('content-disposition')).toMatch(/^attachment/);
    expect((await open(stranger, id)).status).toBe(404);
    const elsewhere = await addPerson(app, await freshTenant(), [{ preset: 'owner' }]);
    expect((await elsewhere.call('GET', `/files/${id}/content`)).statusCode).toBe(404);
    expect((await elsewhere.call('DELETE', `/files/${id}`)).statusCode).toBe(404);
    expect((await learner.call('DELETE', `/files/${id}`)).statusCode).toBe(404);
    expect(
      (await learner.call('POST', `/lessons/${lessonId}/files`, { name: 'a.pdf', size: 1 }))
        .statusCode,
    ).toBe(404);

    await owner.call('PATCH', `/lessons/${lessonId}`, { published: false });
    expect((await open(learner, id)).status).toBe(404);
    expect((await open(owner, id)).status).toBe(200);
    await owner.call('PATCH', `/lessons/${lessonId}`, { published: true });
  });

  it('refuses kinds, names and sizes that are not allowed', async () => {
    for (const name of ['page.html', 'image.svg', 'run.exe', 'none', '../a.pdf', 'a\nb.pdf']) {
      expect([name, (await start(name, 10)).statusCode]).toEqual([name, 400]);
    }
    const large = await start('big.pdf', 5_000_000);
    expect([large.statusCode, large.json().code]).toEqual([413, 'file_too_large']);
  });

  it('refuses content that is not what the name says', async () => {
    const { id, reply } = await upload('fake.pdf', Buffer.from('<script>alert(1)</script>'));
    expect([reply.statusCode, reply.json().code]).toEqual([422, 'wrong_file_content']);
    expect((await open(owner, id)).status).toBe(404);
  });

  it('refuses more or less content than announced', async () => {
    for (const size of [5, 500]) {
      const place = (await start('size.txt', size)).json<FileUpload>();
      expect(await send(place, Buffer.from('0123456789'))).toBeGreaterThanOrEqual(400);
      const done = await owner.call('POST', `/files/${place.id}/complete`);
      expect([done.statusCode, done.json().code]).toEqual([409, 'file_not_received']);
      expect((await open(owner, place.id)).status).toBe(404);
    }
  });

  it('refuses new content for a file that is complete', async () => {
    const { id } = await upload('final.txt', Buffer.from('first'));
    const again: FileUpload = {
      id,
      method: 'PUT',
      url: `/api/v1/files/${id}/content`,
      headers: { 'content-type': 'application/octet-stream' },
    };
    expect(await send(again, Buffer.from('other'))).toBe(409);
    expect((await open(owner, id)).body.toString()).toBe('first');
  });

  it('keeps the content that was checked, whatever is sent afterwards', async () => {
    const place = (await start('checked.txt', 5)).json<FileUpload>();
    await send(place, Buffer.from('clean'));
    // The address for the upload still works while the scanner is busy, and with S3 afterwards.
    const again = vi.fn(() => send(place, Buffer.from('other')));
    scanner.beforeAnswer = again;
    const reply = await owner.call('POST', `/files/${place.id}/complete`);
    scanner.beforeAnswer = () => Promise.resolve();
    expect(again).toHaveBeenCalledOnce();
    if (kind === 'S3') {
      expect([reply.statusCode, reply.json().code]).toEqual([422, 'wrong_file_content']);
      const second = (await start('checked.txt', 5)).json<FileUpload>();
      await send(second, Buffer.from('clean'));
      expect((await owner.call('POST', `/files/${second.id}/complete`)).statusCode).toBe(200);
      expect(await send(second, Buffer.from('other'))).toBe(200);
      expect((await open(owner, second.id)).body.toString()).toBe('clean');
    } else {
      expect(await again.mock.results[0]!.value).toBe(409);
      expect(reply.statusCode).toBe(200);
      expect((await open(owner, place.id)).body.toString()).toBe('clean');
    }
  });

  it('refuses a file with a virus and tells the administrators', async () => {
    const { id, reply } = await upload('homework.txt', Buffer.from(TEST_VIRUS));
    expect([reply.statusCode, reply.json().code]).toEqual([422, 'file_infected']);
    expect((await open(owner, id)).status).toBe(404);
    const log = (await owner.call('GET', '/audit-logs')).json<AuditList>();
    expect(log.items.find(({ action }) => action === 'file.infected')).toMatchObject({
      targetName: 'homework.txt',
      details: { virus: 'Eicar-Test-Signature' },
    });
  });

  it('accepts nothing while the scanner does not work', async () => {
    const refused = [503, 'virus_check_unavailable'];
    const place = (await start('early.txt', 5)).json<FileUpload>();
    await send(place, Buffer.from('early'));
    scanner.state = 'down';
    const none = await start('late.txt', 5);
    expect([none.statusCode, none.json().code]).toEqual(refused);
    const reply = await owner.call('POST', `/files/${place.id}/complete`);
    expect([reply.statusCode, reply.json().code]).toEqual(refused);
    scanner.state = 'up';
    // It does not count as one of the files any more.
    expect((await owner.call('POST', `/files/${place.id}/complete`)).statusCode).toBe(404);

    const large = (await start('large.pdf', PDF.length)).json<FileUpload>();
    await send(large, PDF);
    scanner.state = 'limit';
    const unchecked = await owner.call('POST', `/files/${large.id}/complete`);
    scanner.state = 'up';
    expect([unchecked.statusCode, unchecked.json().code]).toEqual([422, 'file_not_checkable']);
  });

  it('deletes the stored content with the lesson and the course', async () => {
    const course = (await owner.call('POST', '/courses', { title: 'Gone' })).json<CourseDetail>();
    const { modules } = (
      await owner.call('POST', `/courses/${course.id}/modules`, { title: 'One' })
    ).json<CourseDetail>();
    const lesson = async () =>
      (
        await owner.call('POST', `/courses/${course.id}/lessons`, {
          moduleId: modules[0]!.id,
          title: 'Files',
        })
      ).json<Lesson>().id;
    const [one, two] = [await lesson(), await lesson()];
    const ids = [
      (await upload('one.txt', Buffer.from('one'), one)).id,
      (await upload('two.txt', Buffer.from('two'), two)).id,
    ];
    const stored = async (id: string) => {
      const content = await app.get<FileStorage>(FILE_STORAGE).content(`${tenant.id}/${id}`);
      return content && text(content);
    };
    expect(await stored(ids[0]!)).toBe('one');
    // Not read from the table: workers of other tests take jobs from there at any moment.
    const added = vi.spyOn(app.get(JobQueue), 'add');
    expect((await owner.call('DELETE', `/lessons/${one}`)).statusCode).toBe(204);
    expect((await owner.call('DELETE', `/courses/${course.id}`)).statusCode).toBe(204);

    const queued = added.mock.calls.flatMap(([, type, payload]) =>
      type === 'files.delete' ? (payload as { fileIds: string[] }).fileIds : [],
    );
    added.mockRestore();
    expect(queued).toEqual(expect.arrayContaining(ids));
    // Runs the job itself, so it does not disturb the queue of other tests.
    const owned = (await app.get(TenantResolver).resolve(tenant.host))!;
    const handlers = (
      app.get<unknown>(Worker) as {
        handlers: Map<string, (payload: { fileIds: string[] }) => Promise<void>>;
      }
    ).handlers;
    await runAsTenant(owned, () => handlers.get('files.delete')!({ fileIds: ids }));
    expect([await stored(ids[0]!), await stored(ids[1]!)]).toEqual([null, null]);
    if (kind === 'a folder') {
      const left = await readdir(path.join(folder, tenant.id));
      expect(left.filter((name) => name.endsWith('.part'))).toEqual([]);
    }
  });

  it('stops at the space of the organization, also with uploads at the same time', async () => {
    const other = (await owner.call('POST', '/courses', { title: 'Space' })).json<CourseDetail>()
      .id;
    const { modules } = (
      await owner.call('POST', `/courses/${other}/modules`, { title: 'One' })
    ).json<CourseDetail>();
    const lesson = (
      await owner.call('POST', `/courses/${other}/lessons`, {
        moduleId: modules[0]!.id,
        title: 'Space',
      })
    ).json<Lesson>().id;
    // About 10.7 MB in all, of which the first test used 3 MB.
    const replies = await Promise.all(
      Array.from({ length: 5 }, () => start('part.zip', 3_000_000, lesson)),
    );
    expect(replies.filter((r) => r.statusCode === 201)).toHaveLength(2);
    expect(replies.filter((r) => r.json<{ code?: string }>().code === 'storage_full')).toHaveLength(
      3,
    );
    // Uploads that were never finished give their space back after a day.
    await asOwner(tenant, (client) =>
      client.query(`UPDATE files SET created_at = now() - interval '2 days' WHERE NOT ready`),
    );
    expect((await start('part.zip', 3_000_000, lesson)).statusCode).toBe(201);
  });

  it('shows only finished files', async () => {
    await start('waiting.txt', 5);
    const lesson = (await owner.call('GET', `/lessons/${lessonId}`)).json<{
      files: FileInfo[];
    }>();
    expect(lesson.files.map((file) => file.name)).not.toContain('waiting.txt');
  });
});

/** Checks the real one: TEST_CLAMAV=host:3310 pnpm test files */
it.runIf(process.env.TEST_CLAMAV)('works with ClamAV itself', async () => {
  const scanner = new VirusScanner(process.env.TEST_CLAMAV!);
  await scanner.check();
  expect(await scanner.scan(Readable.from([Buffer.from('Hello')]))).toBeNull();
  expect(await scanner.scan(Readable.from([PDF]))).toBeNull();
  expect(await scanner.scan(Readable.from([Buffer.from(TEST_VIRUS)]))).toMatch(/eicar/i);
});

describe('ranges', () => {
  it.each([
    [undefined, null],
    ['bytes=0-', { start: 0, end: 99 }],
    ['bytes=10-19', { start: 10, end: 19 }],
    ['bytes=90-500', { start: 90, end: 99 }],
    ['bytes=-10', { start: 90, end: 99 }],
    ['bytes=-500', { start: 0, end: 99 }],
    ['bytes=100-', 'invalid'],
    ['bytes=20-10', 'invalid'],
    ['bytes=-0', 'invalid'],
    ['bytes=0-1,5-6', null],
    ['bytes=-', null],
    ['lines=1-2', null],
  ])('%s', (header, expected) => {
    expect(parseRange(header, 100)).toEqual(expected);
  });
});

it('recognizes content', () => {
  const zip = Buffer.from('PK\x03\x04rest');
  const text = Buffer.from('පාඩම');
  expect(matchesType('docx', zip)).toBe(true);
  expect(matchesType('png', zip)).toBe(false);
  expect(matchesType('txt', text)).toBe(true);
  // Cut off in the middle of a character, as happens at the end of the part that is read.
  expect(matchesType('txt', text.subarray(0, -1))).toBe(true);
  expect(matchesType('csv', Buffer.from([0xff, 0xfe, 0x41, 0]))).toBe(false);
  expect(matchesType('mp4', Buffer.from('\0\0\0\x20ftypisom', 'latin1'))).toBe(true);
});

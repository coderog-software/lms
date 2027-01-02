import { createReadStream } from 'node:fs';
import { link, mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import {
  type FileStorage,
  ReplacedError,
  START_BYTES,
  type Upload,
  WrongSizeError,
} from './storage.js';

const ID = /^[0-9a-f-]{36}$/;

/** Keeps files in a folder. Several servers can share one, such as a Docker volume. */
export class LocalStorage implements FileStorage {
  readonly clearUploadAfterSeconds = null;
  private readonly root: string;

  constructor(folder: string) {
    this.root = path.resolve(folder);
  }

  uploadUrl(): Promise<null> {
    return Promise.resolve(null);
  }

  downloadUrl(): Promise<null> {
    return Promise.resolve(null);
  }

  async write(key: string, content: Readable, size: number): Promise<void> {
    const target = this.pathOf(key);
    await mkdir(path.dirname(target), { recursive: true });
    const partial = `${target}.${randomUUID()}.part`;
    const file = await open(partial, 'wx', 0o640);
    try {
      await pipeline(exactly(content, size), file.createWriteStream());
      // Nobody ever sees half a file, and content that was checked cannot be replaced: unlike a
      // rename, this fails when the file exists.
      await link(partial, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ReplacedError();
      throw error;
    } finally {
      await rm(partial, { force: true });
    }
  }

  read(key: string, range?: { start: number; end: number }): Readable {
    return createReadStream(this.pathOf(key), range);
  }

  async content(key: string): Promise<Readable | null> {
    try {
      return (await open(this.pathOf(key))).createReadStream();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async received(key: string): Promise<Upload | null> {
    try {
      const file = await open(this.pathOf(key));
      try {
        const { size } = await file.stat();
        const { buffer, bytesRead } = await file.read(Buffer.alloc(START_BYTES), 0, START_BYTES, 0);
        return {
          size,
          start: buffer.subarray(0, bytesRead),
          content: () => Promise.resolve(this.read(key)),
          // It is in its place already, and never changes there.
          keep: () => Promise.resolve(),
        };
      } finally {
        await file.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  clearUpload(): Promise<void> {
    return Promise.resolve();
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  async deleteTenant(tenantId: string): Promise<void> {
    if (!ID.test(tenantId)) throw new Error('Not a tenant');
    // With the folder also go the remains of uploads that broke off.
    await rm(path.join(this.root, tenantId), { recursive: true, force: true });
  }

  private pathOf(key: string): string {
    // Keys are made of ids. Anything else is a mistake, and must not leave the folder.
    if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/.test(key)) throw new Error('Not a storage key');
    return path.join(this.root, key);
  }
}

/**
 * Passes content on, and fails when it is not exactly this long. The source stays open, because
 * closing a request also closes the connection that the answer needs.
 */
async function* exactly(content: Readable, size: number): AsyncGenerator<Buffer> {
  let received = 0;
  for await (const chunk of content.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    received += chunk.length;
    if (received > size) throw new WrongSizeError();
    yield chunk;
  }
  if (received !== size) throw new WrongSizeError();
}

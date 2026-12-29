import type { Readable } from 'node:stream';
import { currentTenant } from '../tenancy/index.js';

export interface StoredFile {
  size: number;
  /** The first bytes, for finding out what kind of file it really is. */
  start: Buffer;
}

export interface Download {
  name: string;
  mimeType: string;
  /** Shown in the browser, rather than saved. */
  inline: boolean;
}

/** Where uploaded files are kept. A key is `<tenant id>/<file id>`. */
export interface FileStorage {
  /** Where the browser sends a new file, or null when it goes through this server. */
  uploadUrl(key: string, size: number): Promise<string | null>;
  /** Where the browser gets a file, or null when it comes through this server. */
  downloadUrl(key: string, file: Download): Promise<string | null>;
  /** Stores exactly `size` bytes, or nothing. */
  write(key: string, content: Readable, size: number): Promise<void>;
  read(key: string, range?: { start: number; end: number }): Readable;
  /** All of it, for this server itself. Null when it is missing. */
  content(key: string): Promise<Readable | null>;
  inspect(key: string): Promise<StoredFile | null>;
  /** Deleting something that is already gone is not an error. */
  delete(key: string): Promise<void>;
  /** Everything of a tenant that is gone. These are the files that the database knew. */
  deleteTenant(tenantId: string, fileIds: string[]): Promise<void>;
}

export const FILE_STORAGE = Symbol('FILE_STORAGE');
export const START_BYTES = 4096;
export class WrongSizeError extends Error {}

/** The tenant is part of every key, so one tenant's files are never found under another. */
export const storageKey = (fileId: string) => `${currentTenant().id}/${fileId}`;

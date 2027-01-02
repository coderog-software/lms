import type { Readable } from 'node:stream';
import { currentTenant } from '../tenancy/index.js';

/** New content that nobody can open yet. */
export interface Upload {
  size: number;
  /** The first bytes, for finding out what kind of file it really is. */
  start: Buffer;
  /** All of it. Fails when someone has replaced it since. */
  content(): Promise<Readable>;
  /** Makes it the content of the file. Fails when someone has replaced it since. */
  keep(): Promise<void>;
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
  /** Stores exactly `size` bytes, or nothing. Never replaces what is there. */
  write(key: string, content: Readable, size: number): Promise<void>;
  read(key: string, range?: { start: number; end: number }): Readable;
  /** All of it, for this server itself. Null when it is missing. */
  content(key: string): Promise<Readable | null>;
  /** What was sent for a new file. Null when nothing arrived. */
  received(key: string): Promise<Upload | null>;
  /**
   * How long after the start of an upload something can still arrive outside this server, and must
   * be cleared away. Null when everything passes through this server.
   */
  readonly clearUploadAfterSeconds: number | null;
  /** Removes what was sent, but not the file that was kept. */
  clearUpload(key: string): Promise<void>;
  /** Deleting something that is already gone is not an error. */
  delete(key: string): Promise<void>;
  /** Everything of a tenant that is gone. These are the files that the database knew. */
  deleteTenant(tenantId: string, fileIds: string[]): Promise<void>;
}

export const FILE_STORAGE = Symbol('FILE_STORAGE');
export const START_BYTES = 4096;
export class WrongSizeError extends Error {}
/** The content is not, or no longer, what was checked. */
export class ReplacedError extends Error {}

/** The tenant is part of every key, so one tenant's files are never found under another. */
export const storageKey = (fileId: string) => `${currentTenant().id}/${fileId}`;

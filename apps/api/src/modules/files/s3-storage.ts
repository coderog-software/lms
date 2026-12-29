import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { AwsClient } from 'aws4fetch';
import type { AppConfig } from '../../config/config.js';
import { type Download, type FileStorage, START_BYTES, type StoredFile } from './storage.js';

const UPLOAD_SECONDS = 3600;
const DOWNLOAD_SECONDS = 300;
/** A player keeps asking for the next part of a long recording. */
const MEDIA_SECONDS = 4 * 3600;

/**
 * Keeps files in S3 or anything compatible. Browsers send and fetch content directly, with links
 * that expire, so large files never pass through this server.
 */
export class S3Storage implements FileStorage {
  private readonly client: AwsClient;
  private readonly bucket: string;

  constructor(config: AppConfig) {
    this.client = new AwsClient({
      accessKeyId: config.S3_ACCESS_KEY_ID,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY,
      service: 's3',
      region: config.S3_REGION,
    });
    this.bucket = `${config.S3_ENDPOINT.replace(/\/$/, '')}/${config.S3_BUCKET}`;
  }

  async uploadUrl(key: string, size: number): Promise<string> {
    const url = this.urlOf(key);
    url.searchParams.set('X-Amz-Expires', String(UPLOAD_SECONDS));
    // The size is part of the signature, so the link cannot be used for a larger file.
    const signed = await this.client.sign(url.href, {
      method: 'PUT',
      headers: { 'content-length': String(size), 'content-type': 'application/octet-stream' },
      aws: { signQuery: true, allHeaders: true },
    });
    return signed.url;
  }

  async downloadUrl(key: string, file: Download): Promise<string> {
    const url = this.urlOf(key);
    const media = /^(audio|video)\//.test(file.mimeType);
    url.searchParams.set('X-Amz-Expires', String(media ? MEDIA_SECONDS : DOWNLOAD_SECONDS));
    url.searchParams.set('response-content-type', file.mimeType);
    url.searchParams.set('response-content-disposition', contentDisposition(file));
    const signed = await this.client.sign(url.href, { method: 'GET', aws: { signQuery: true } });
    return signed.url;
  }

  write(): Promise<void> {
    throw new Error('Browsers send files to S3 directly');
  }

  read(): Readable {
    throw new Error('Browsers get files from S3 directly');
  }

  async content(key: string): Promise<Readable | null> {
    // Only the answer has to come soon. Reading a long recording can take a while.
    const tooLate = new AbortController();
    const timer = setTimeout(() => tooLate.abort(), 15_000);
    const response = await this.client
      .fetch(this.urlOf(key).href, { signal: tooLate.signal })
      .finally(() => clearTimeout(timer));
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) throw await failure(response);
    return Readable.fromWeb(response.body as ReadableStream);
  }

  async inspect(key: string): Promise<StoredFile | null> {
    const response = await this.client.fetch(this.urlOf(key).href, {
      headers: { range: `bytes=0-${START_BYTES - 1}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    // 200: the whole file is smaller than the range, and the server chose to say so.
    if (response.status !== 206 && response.status !== 200) throw await failure(response);
    const start = Buffer.from(await response.arrayBuffer());
    const total = response.headers.get('content-range')?.split('/')[1];
    return { size: total ? Number(total) : start.length, start: start.subarray(0, START_BYTES) };
  }

  async delete(key: string): Promise<void> {
    const response = await this.client.fetch(this.urlOf(key).href, {
      method: 'DELETE',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok && response.status !== 404) throw await failure(response);
    await response.body?.cancel();
  }

  async deleteTenant(tenantId: string, fileIds: string[]): Promise<void> {
    for (const id of fileIds) await this.delete(`${tenantId}/${id}`);
  }

  private urlOf(key: string): URL {
    return new URL(`${this.bucket}/${key}`);
  }
}

async function failure(response: Response): Promise<Error> {
  const text = (await response.text()).slice(0, 300);
  return new Error(`File storage answered ${response.status}: ${text}`);
}

/** Names can be in any script, so they are sent in the form of RFC 5987. */
export function contentDisposition({ name, inline }: Pick<Download, 'name' | 'inline'>): string {
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`;
}

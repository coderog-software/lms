import { type LookupAddress, lookup as lookupCallback } from 'node:dns';
import * as http from 'node:http';
import * as https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/** Addresses that are not on the public internet, or that carry another address inside them. */
const PRIVATE = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  PRIVATE.addSubnet(network, prefix, 'ipv4');
}
/** Of IPv6 only this part is given out for the internet. */
const GLOBAL6 = new BlockList();
GLOBAL6.addSubnet('2000::', 3, 'ipv6');
for (const [network, prefix] of [
  // Teredo and other special uses, examples, and 6to4.
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  PRIVATE.addSubnet(network, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !PRIVATE.check(address, 'ipv4');
    case 6:
      return GLOBAL6.check(address, 'ipv6') && !PRIVATE.check(address, 'ipv6');
    default:
      return false;
  }
}

/** The address is inside a network, not on the internet. */
export class PrivateAddressError extends Error {
  constructor() {
    super('This address is not on the public internet');
  }
}

/** Looks a name up and refuses private answers. The connection then uses exactly this answer. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookupCallback(hostname, { ...options, all: true }, (error, found) => {
    if (error) {
      callback(error, '', 0);
      return;
    }
    const addresses: LookupAddress[] = found;
    if (addresses.length === 0 || addresses.some(({ address }) => !isPublicAddress(address))) {
      callback(new PrivateAddressError(), '', 0);
      return;
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

/** Whether this address may be called at all. A name is checked again when it is looked up. */
export function mayCall(url: URL, allowPrivate: boolean): boolean {
  if (url.username || url.password) return false;
  if (allowPrivate) return url.protocol === 'https:' || url.protocol === 'http:';
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return isIP(host) ? isPublicAddress(host) : host.includes('.');
}

const NEVER_LEFT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);
/** Whether a failed `fetch` certainly did not reach the other side. */
export const neverLeft = (error: unknown): boolean =>
  NEVER_LEFT.has((error as { cause?: { code?: string } }).cause?.code ?? '');

const MAX_ANSWER_BYTES = 64 * 1024;

/**
 * Sends something to an address that an organization entered. It could be an address inside our own
 * network, so such ones are refused, and a redirect is an answer like any other.
 */
export async function postOutside(
  address: string,
  headers: Record<string, string>,
  body: string,
  { allowPrivate, timeoutMs = 10_000 }: { allowPrivate: boolean; timeoutMs?: number },
): Promise<{ status: number; headers: http.IncomingHttpHeaders }> {
  const url = new URL(address);
  if (!mayCall(url, allowPrivate)) throw new PrivateAddressError();
  const content = Buffer.from(body);
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      method: 'POST',
      headers: { ...headers, 'content-length': content.length },
      // A new connection each time, so that a name is always looked up and checked again.
      agent: false,
      signal: AbortSignal.timeout(timeoutMs),
      ...(allowPrivate ? {} : { lookup: publicLookup }),
    });
    request.on('error', reject);
    request.on('response', (response) => {
      let size = 0;
      const done = () => resolve({ status: response.statusCode ?? 0, headers: response.headers });
      response.on('data', (part: Buffer) => {
        size += part.length;
        // The status is what counts. Nobody needs a long answer.
        if (size > MAX_ANSWER_BYTES) {
          done();
          response.destroy();
        }
      });
      response.on('end', done);
      response.on('error', reject);
    });
    request.end(content);
  });
}

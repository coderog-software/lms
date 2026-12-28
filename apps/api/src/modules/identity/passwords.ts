import { argon2, type Argon2Parameters, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { PASSWORD_MIN_LENGTH } from '@coderog/contracts';

const derive = promisify(argon2) as (
  algorithm: 'argon2id',
  parameters: Argon2Parameters,
) => Promise<Buffer>;

/** Memory in KiB, passes and lanes: the OWASP minimum for Argon2id. */
const COST = { memory: 19_456, passes: 2, parallelism: 1 };

const run = (password: string, nonce: Buffer, cost: typeof COST) =>
  derive('argon2id', { message: password.normalize('NFC'), nonce, tagLength: 32, ...cost });

const encode = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await run(password, salt, COST);
  const { memory, passes, parallelism } = COST;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${encode(salt)}$${encode(key)}`;
}

/** Used when an account does not exist, so the answer takes equally long. */
const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const match = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(
    stored ?? DUMMY_HASH,
  );
  if (!match) throw new Error('Unknown password hash format');
  const [, memory, passes, parallelism, salt = '', expected = ''] = match;
  const cost = { memory: Number(memory), passes: Number(passes), parallelism: Number(parallelism) };
  const key = await run(password, Buffer.from(salt, 'base64'), cost);
  return timingSafeEqual(key, Buffer.from(expected, 'base64')) && stored !== null;
}

const COMMON = [
  'password',
  'passw0rd',
  'qwerty',
  'asdfgh',
  'zxcvbn',
  'letmein',
  'welcome',
  'iloveyou',
  'admin',
  'football',
  'cricket',
  'srilanka',
  'student',
  'teacher',
  'coderog',
  'sunshine',
  'princess',
  'dragon',
  'monkey',
  'abc',
  'changeme',
  'secret',
];

/** Refuses passwords that guessing tools try first. Length matters more than symbols. */
export function isWeakPassword(password: string, personal: (string | null)[]): boolean {
  const text = password.normalize('NFC').toLowerCase();
  if (text.length < PASSWORD_MIN_LENGTH || new Set(text).size < 5) return true;
  if ('01234567890123456789'.includes(text) || '98765432109876543210'.includes(text)) return true;
  // A common or personal word with only a few characters around it.
  const words = [...COMMON, ...personal.flatMap((value) => [value, value?.split('@')[0]])];
  return words.some(
    (word) => word && word.length >= 3 && text.replaceAll(word.toLowerCase(), '').length < 5,
  );
}

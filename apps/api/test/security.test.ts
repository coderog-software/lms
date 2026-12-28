import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Access, contains } from '../src/modules/access/index.js';
import { hashPassword, isWeakPassword, verifyPassword } from '../src/modules/identity/passwords.js';
import { open, seal } from '../src/modules/identity/secret-box.js';
import {
  base32,
  currentStep,
  matchTotp,
  newRecoveryCodes,
  totpCode,
} from '../src/modules/identity/totp.js';

describe('passwords', () => {
  it('are stored with a slow hash and a random salt', async () => {
    const [first, second] = await Promise.all([hashPassword('ගුරුවරිය 2027'), hashPassword('x')]);
    expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await hashPassword('x')).not.toBe(second);
    expect(await verifyPassword('ගුරුවරිය 2027', first)).toBe(true);
    expect(await verifyPassword('ගුරුවරිය 2028', first)).toBe(false);
    expect(await verifyPassword('anything', null)).toBe(false);
  });

  it.each(['password123', 'Passw0rd!!', '1234567890', 'aaaaaaaaaaaa', 'kamal2027', 'Kamal.P2027'])(
    'refuses %s',
    (password) =>
      expect(isWeakPassword(password, ['kamal.p@example.com', 'kamal', 'Kamal P'])).toBe(true),
  );
  it.each(['correct horse battery', 'mE7#kd02-qpz', 'සිංහල මුරපදයක්'])('accepts %s', (password) =>
    expect(isWeakPassword(password, ['kamal@example.com', null, 'Kamal P'])).toBe(false),
  );
});

describe('two-factor codes', () => {
  // RFC 6238, appendix B, shortened to six digits.
  const secret = Buffer.from('12345678901234567890');
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ])('match the standard at %d seconds', (seconds, code) => {
    expect(totpCode(secret, currentStep(seconds * 1000))).toBe(code);
  });

  it('allow one step of clock difference and no more', () => {
    const now = 1_800_000_000_000;
    const step = currentStep(now);
    expect(
      [-2, -1, 0, 1, 2].map((d) => matchTotp(secret, totpCode(secret, step + d), now)),
    ).toEqual([null, step - 1, step, step + 1, null]);
  });

  it('use base32 as in RFC 4648', () => {
    expect(base32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('come with ten different recovery codes', () => {
    expect(new Set(newRecoveryCodes()).size).toBe(10);
  });
});

describe('secret storage', () => {
  const key = randomBytes(32).toString('hex');
  const sealed = seal(Buffer.from('secret'), key, 'user-1');

  it('returns the secret only for the right key and owner', () => {
    expect(open(sealed, key, 'user-1').toString()).toBe('secret');
    expect(() => open(sealed, key, 'user-2')).toThrow();
    expect(() => open(sealed, randomBytes(32).toString('hex'), 'user-1')).toThrow();
  });
  it('notices any change', () => {
    for (const index of [0, 12, 28]) {
      const changed = Buffer.from(sealed);
      changed.writeUInt8(changed.readUInt8(index) ^ 1, index);
      expect(() => open(changed, key, 'user-1')).toThrow();
    }
  });
});

describe('access', () => {
  const units = [
    { id: 'north', parentId: null },
    { id: 'north-a', parentId: 'north' },
    { id: 'south', parentId: null },
  ];
  const at = (orgUnitId: string | null) =>
    Access.from([{ permissions: ['users.read', 'audit.read'], orgUnitId }], units);

  it('covers a unit and everything below it', () => {
    expect(at('north').where('users.read')).toEqual(new Set(['north', 'north-a']));
    expect(at('north-a').where('users.read')).toEqual(new Set(['north-a']));
    expect(at(null).where('users.read')).toBe('all');
    expect(at(null).where('users.manage')).toEqual(new Set());
  });
  it('drops permissions for the whole organization from a branch role', () => {
    expect(at('north').hasAnywhere('audit.read')).toBe(false);
    expect(at(null).hasEverywhere('audit.read')).toBe(true);
  });
  it('compares reach', () => {
    expect(at('north').covers(at('north-a'))).toBe(true);
    expect(at('north-a').covers(at('north'))).toBe(false);
    expect(at('south').covers(at('north-a'))).toBe(false);
    expect(contains(new Set(['north', 'north-a', 'south']), 'all')).toBe(false);
  });
});

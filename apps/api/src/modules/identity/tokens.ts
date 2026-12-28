import { createHash, randomBytes } from 'node:crypto';

/** 256 random bits, safe in a link or cookie. Only its hash is stored. */
export const newToken = (): string => randomBytes(32).toString('base64url');

export const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest();

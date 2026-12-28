import type { LOGO_TYPES } from '@coderog/contracts';

/** Recognizes an image by its first bytes. SVG is left out on purpose: it can contain scripts. */
export function detectImageType(file: Buffer): (typeof LOGO_TYPES)[number] | null {
  if (file.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (file.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (file.toString('latin1', 0, 4) === 'RIFF' && file.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

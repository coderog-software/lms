import { RESERVED_SLUGS } from '@coderog/contracts';
import { ApiError } from '../api';

/** The same rule as the server's, for the browser's own check. */
export const SLUG_PATTERN = '[a-z0-9][a-z0-9\\-]{1,38}[a-z0-9]';

/** An address from a name. Names in other scripts give nothing, and people type their own. */
export const suggestSlug = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f']/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');

export function refuseReserved(slug: string): void {
  if (RESERVED_SLUGS.includes(slug)) throw new ApiError('slug_taken');
}

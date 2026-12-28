/**
 * Reads a Range header, which video players need for jumping ahead. Null means the whole file:
 * there is no header, or it asks for something that may be ignored, such as several parts.
 */
export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | 'invalid' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match) return null;
  const [, first = '', last = ''] = match;
  if (!first && !last) return null;
  // `-500` asks for the last 500 bytes.
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return start > end || start >= size ? 'invalid' : { start, end };
}

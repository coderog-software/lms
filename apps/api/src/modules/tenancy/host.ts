const HOSTNAME =
  /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** Lower-cases a Host header and drops its port. Returns null when it is not a valid name. */
export function normalizeHost(header: string | undefined): string | null {
  if (!header) return null;
  const host = header
    .trim()
    .toLowerCase()
    .replace(/:\d{1,5}$/, '')
    .replace(/\.$/, '');
  return HOSTNAME.test(host) ? host : null;
}

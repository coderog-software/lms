/** Shared by the interface and the server. No imports here, so the web page stays small. */
export const PASSWORD_MIN_LENGTH = 10;

export const LOGO_MAX_BYTES = 256 * 1024;
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** Addresses that would be confusing or are needed for the platform itself. */
export const RESERVED_SLUGS: readonly string[] = [
  'account',
  'accounts',
  'admin',
  'administrator',
  'api',
  'app',
  'assets',
  'auth',
  'billing',
  'blog',
  'cdn',
  'coderog',
  'demo',
  'dev',
  'docs',
  'email',
  'files',
  'ftp',
  'help',
  'imap',
  'internal',
  'localhost',
  'login',
  'mail',
  'ns1',
  'ns2',
  'platform',
  'pop',
  'root',
  'security',
  'signup',
  'smtp',
  'staging',
  'static',
  'status',
  'support',
  'system',
  'test',
  'webmail',
  'www',
];

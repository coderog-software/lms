/** Shared by the interface and the server. No imports here, so the web page stays small. */
export const PASSWORD_MIN_LENGTH = 10;

export const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused'] as const;
/** Teachers take attendance from this long before a lesson. */
export const ATTENDANCE_MINUTES_BEFORE = 60;
/** Students open the meeting from this long before a lesson. */
export const JOIN_MINUTES_BEFORE = 15;

export const QUESTION_KINDS = ['single', 'multiple', 'true_false', 'short', 'essay'] as const;
/** Answers that arrive this late still count, because a slow connection is nobody's fault. */
export const GRACE_SECONDS = 30;
export const MAX_SUBMISSION_FILES = 10;
/** How often an exam saves, on average. */
export const SAVE_EVERY_SECONDS = 30;

/** What a plan of the platform can switch on or off for an organization. */
export const FEATURES = ['assessments', 'finance', 'online_payments'] as const;
export const MAX_SLIP_FILES = 3;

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

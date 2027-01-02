/** Shared by the interface and the server. No imports here, so the web page stays small. */
export const PASSWORD_MIN_LENGTH = 10;

export const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused'] as const;
/** Teachers take attendance from this long before a lesson. */
export const ATTENDANCE_MINUTES_BEFORE = 60;
/** Students open the meeting from this long before a lesson. */
export const JOIN_MINUTES_BEFORE = 15;

export const QUESTION_KINDS = [
  'single',
  'multiple',
  'true_false',
  'short',
  'numeric',
  'matching',
  'ordering',
  'blanks',
  'essay',
] as const;
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export const GRADE_FROM = ['best', 'last', 'first', 'average'] as const;
export const WATCH_KINDS = ['left', 'copied', 'pasted'] as const;
export const MAX_QUIZ_QUESTIONS = 200;
export const MAX_QUIZ_SECTIONS = 20;
/** Below this many attempts, numbers about single questions say more about chance than about them. */
export const MIN_ATTEMPTS_FOR_STATISTICS = 10;
export const hasPassed = (points: number, maxPoints: number, passPercent: number): boolean =>
  points * 100 >= maxPoints * passPercent - 1e-6;
/** Answers that arrive this late still count, because a slow connection is nobody's fault. */
export const GRACE_SECONDS = 30;
export const MAX_SUBMISSION_FILES = 10;
/** How often an exam saves, on average. */
export const SAVE_EVERY_SECONDS = 30;

/** What a plan of the platform can switch on or off for an organization. */
export const FEATURES = [
  'assessments',
  'finance',
  'online_payments',
  'messaging',
  'integrations',
  'custom_domain',
] as const;
export const MAX_SLIP_FILES = 3;

export const MESSAGE_CHANNELS = ['email', 'sms', 'whatsapp'] as const;
export const MESSAGE_STATUSES = ['queued', 'sending', 'sent', 'failed'] as const;
/** What the system tells people about, and the values that its texts can use. */
export const MESSAGE_VALUES = {
  announcement: ['name', 'organization', 'title', 'text', 'link'],
  absence: ['name', 'organization', 'student', 'class', 'date', 'link'],
  result: ['name', 'organization', 'student', 'title', 'course', 'link'],
  invoice: ['name', 'organization', 'student', 'number', 'amount', 'date', 'link'],
  reminder: ['name', 'organization', 'student', 'number', 'amount', 'date', 'link'],
  payment: ['name', 'organization', 'student', 'number', 'amount', 'link'],
  card_failed: ['name', 'organization', 'student', 'amount', 'card', 'link'],
  report_card: ['name', 'organization', 'student', 'term', 'link'],
  certificate: ['name', 'organization', 'student', 'course', 'link'],
  test: ['name', 'organization', 'link'],
} as const;
export type MessageKind = keyof typeof MESSAGE_VALUES;
export const MESSAGE_KINDS = Object.keys(MESSAGE_VALUES) as [MessageKind, ...MessageKind[]];
/** What a webhook can tell another system. */
export const EVENT_TYPES = [
  'person.created',
  'person.updated',
  'enrollment.added',
  'enrollment.removed',
  'class.student_added',
  'class.student_removed',
  'session.changed',
  'attendance.recorded',
  'assessment.published',
  'submission.submitted',
  'submission.marked',
  'invoice.created',
  'payment.received',
  'payment.refunded',
  'announcement.published',
  'report_cards.published',
  'certificate.issued',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const MAX_API_KEYS = 50;
export const MAX_WEBHOOKS = 10;
export const MAX_DOMAINS = 5;

/** Names in curly brackets that this kind of message has no value for. */
export const unknownValues = (kind: MessageKind, text: string): string[] =>
  [...text.matchAll(/\{([^{}]*)\}/g)]
    .map((match) => match[1]!)
    .filter((name) => !(MESSAGE_VALUES[kind] as readonly string[]).includes(name));

/** Percent of the points, highest first. The last grade starts at zero. */
export const DEFAULT_GRADES = [
  { grade: 'A', from: 75 },
  { grade: 'B', from: 65 },
  { grade: 'C', from: 50 },
  { grade: 'S', from: 35 },
  { grade: 'W', from: 0 },
];
/** Below these, a student shows up as one who needs help. */
export const LOW_ATTENDANCE = 75;
export const LOW_RESULT = 40;
export const MAX_EXPORT_ROWS = 20_000;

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

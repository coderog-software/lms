import {
  type AnswerValue,
  DIFFICULTIES,
  type FormulaVariable,
  GRADE_FROM,
  type GradeStep,
  MESSAGE_CHANNELS,
  MESSAGE_KINDS,
  MESSAGE_STATUSES,
  type NewOrganization,
  PERMISSIONS,
  QUESTION_KINDS,
  type ReportContent,
  type TenantType,
  WATCH_KINDS,
} from '@coderog/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  customType,
  date,
  integer,
  numeric,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
/**
 * The driver decodes JSON already. Drizzle's own type then decodes text a second time, which turns
 * the answer "42" into a number.
 */
const jsonb = <T>(name: string) =>
  customType<{ data: T }>({ dataType: () => 'jsonb', toDriver: (value) => JSON.stringify(value) })(
    name,
  );
const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Tenant-owned tables, for typed queries. The SQL files in /migrations are the
 * source of truth for constraints and row-level security.
 */
export const tenantSettings = pgTable('tenant_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  defaultLocale: text('default_locale').notNull(),
  enabledLocales: text('enabled_locales').array().notNull(),
  timeZone: text('time_zone').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  primaryColor: text('primary_color').notNull(),
  logoUrl: text('logo_url'),
  staffTwoFactorRequired: boolean('staff_two_factor_required').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const orgUnits = pgTable('org_units', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  parentId: uuid('parent_id'),
  kind: text('kind', { enum: ['country', 'region', 'branch'] }).notNull(),
  name: text('name').notNull(),
  countryCode: char('country_code', { length: 2 }),
  timeZone: text('time_zone'),
  currency: char('currency', { length: 3 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable('users', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  displayName: text('display_name').notNull(),
  email: text('email'),
  username: text('username'),
  locale: text('locale'),
  status: text('status', { enum: ['invited', 'active', 'disabled'] })
    .notNull()
    .default('invited'),
  passwordHash: text('password_hash'),
  totpSecret: bytea('totp_secret'),
  totpEnabledAt: instant('totp_enabled_at'),
  totpLastStep: bigint('totp_last_step', { mode: 'number' }).notNull().default(0),
  lastLoginAt: instant('last_login_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  ipAddress: text('ip_address').notNull(),
  userAgent: text('user_agent').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  lastSeenAt: instant('last_seen_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
});

export const userTokens = pgTable('user_tokens', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  purpose: text('purpose', { enum: ['set_password', 'login_challenge'] }).notNull(),
  tokenHash: bytea('token_hash').notNull(),
  expiresAt: instant('expires_at').notNull(),
});

export const recoveryCodes = pgTable('recovery_codes', {
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  codeHash: bytea('code_hash').notNull(),
});

export const roles = pgTable('roles', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  permissions: text('permissions').array().notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const roleAssignments = pgTable('role_assignments', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  preset: text('preset'),
  roleId: uuid('role_id'),
  orgUnitId: uuid('org_unit_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const rateLimits = pgTable('rate_limits', {
  tenantId: uuid('tenant_id').notNull(),
  key: text('key').notNull(),
  hits: integer('hits').notNull(),
  expiresAt: instant('expires_at').notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  action: text('action').notNull(),
  actorId: uuid('actor_id'),
  actorName: text('actor_name'),
  targetId: uuid('target_id'),
  targetName: text('target_name'),
  details: jsonb<Record<string, unknown>>('details').notNull().default({}),
  ipAddress: text('ip_address'),
  requestId: text('request_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const tenantLogos = pgTable('tenant_logos', {
  tenantId: uuid('tenant_id').primaryKey(),
  mimeType: text('mime_type').notNull(),
  content: bytea('content').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

// --- Courses ----------------------------------------------------------------------

export const courses = pgTable('courses', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  orgUnitId: uuid('org_unit_id'),
  title: text('title').notNull(),
  subject: text('subject').notNull().default(''),
  summary: text('summary').notNull().default(''),
  status: text('status', { enum: ['draft', 'published', 'archived'] })
    .notNull()
    .default('draft'),
  listed: boolean('listed').notNull().default(false),
  selfEnroll: boolean('self_enroll').notNull().default(false),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const courseTeachers = pgTable('course_teachers', {
  tenantId: uuid('tenant_id').notNull(),
  courseId: uuid('course_id').notNull(),
  userId: uuid('user_id').notNull(),
});

export const courseModules = pgTable('course_modules', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  courseId: uuid('course_id').notNull(),
  title: text('title').notNull(),
  position: integer('position').notNull(),
});

export const lessons = pgTable('lessons', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  courseId: uuid('course_id').notNull(),
  moduleId: uuid('module_id').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  videoUrl: text('video_url'),
  published: boolean('published').notNull().default(false),
  position: integer('position').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const files = pgTable('files', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tenantId: uuid('tenant_id').notNull(),
  /** Exactly one of these five is set. */
  lessonId: uuid('lesson_id'),
  assessmentId: uuid('assessment_id'),
  submissionId: uuid('submission_id'),
  paymentId: uuid('payment_id'),
  courseId: uuid('course_id'),
  name: text('name').notNull(),
  mimeType: text('mime_type').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  ready: boolean('ready').notNull().default(false),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const enrollments = pgTable('enrollments', {
  tenantId: uuid('tenant_id').notNull(),
  courseId: uuid('course_id').notNull(),
  userId: uuid('user_id').notNull(),
  status: text('status', { enum: ['active', 'removed'] })
    .notNull()
    .default('active'),
  enrolledAt: instant('enrolled_at').notNull().defaultNow(),
});

export const lessonProgress = pgTable('lesson_progress', {
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  lessonId: uuid('lesson_id').notNull(),
  completedAt: instant('completed_at').notNull().defaultNow(),
});

export const profiles = pgTable('profiles', {
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  phone: text('phone').notNull(),
  birthDate: date('birth_date'),
  school: text('school').notNull(),
  grade: text('grade').notNull(),
  guardianName: text('guardian_name').notNull(),
  guardianPhone: text('guardian_phone').notNull(),
  notes: text('notes').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const guardianships = pgTable('guardianships', {
  tenantId: uuid('tenant_id').notNull(),
  guardianId: uuid('guardian_id').notNull(),
  studentId: uuid('student_id').notNull(),
});

// --- Classes ----------------------------------------------------------------------

const ownId = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);

export const classes = pgTable('classes', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  courseId: uuid('course_id').notNull(),
  orgUnitId: uuid('org_unit_id'),
  name: text('name').notNull(),
  status: text('status', { enum: ['active', 'ended'] })
    .notNull()
    .default('active'),
  timeZone: text('time_zone').notNull(),
  startsOn: date('starts_on').notNull(),
  endsOn: date('ends_on'),
  meetingKind: text('meeting_kind', { enum: ['none', 'jitsi', 'link', 'provider'] })
    .notNull()
    .default('none'),
  meetingUrl: text('meeting_url'),
  meetingRoom: text('meeting_room'),
  meetingProvider: text('meeting_provider'),
  meetingHost: text('meeting_host'),
  meetingData: jsonb<{ id: string; joinUrl: string }>('meeting_data'),
  meetingError: text('meeting_error').notNull().default(''),
  meetingBusyUntil: instant('meeting_busy_until'),
  sessionsUntil: date('sessions_until'),
  scheduledSince: instant('scheduled_since').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const classTeachers = pgTable('class_teachers', {
  tenantId: uuid('tenant_id').notNull(),
  classId: uuid('class_id').notNull(),
  userId: uuid('user_id').notNull(),
});

export const classStudents = pgTable('class_students', {
  tenantId: uuid('tenant_id').notNull(),
  classId: uuid('class_id').notNull(),
  userId: uuid('user_id').notNull(),
  courseId: uuid('course_id').notNull(),
});

export const classSchedules = pgTable('class_schedules', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  classId: uuid('class_id').notNull(),
  weekday: smallint('weekday').notNull(),
  startTime: time('start_time').notNull(),
  durationMinutes: smallint('duration_minutes').notNull(),
});

export const classSessions = pgTable('class_sessions', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  classId: uuid('class_id').notNull(),
  scheduleId: uuid('schedule_id'),
  occurrenceDate: date('occurrence_date'),
  extra: boolean('extra').notNull().default(false),
  startsAt: instant('starts_at').notNull(),
  endsAt: instant('ends_at').notNull(),
  status: text('status', { enum: ['scheduled', 'cancelled'] })
    .notNull()
    .default('scheduled'),
  moved: boolean('moved').notNull().default(false),
  note: text('note').notNull().default(''),
});

export const attendanceRecords = pgTable('attendance_records', {
  tenantId: uuid('tenant_id').notNull(),
  sessionId: uuid('session_id').notNull(),
  userId: uuid('user_id').notNull(),
  status: text('status', { enum: ['present', 'late', 'absent', 'excused'] }).notNull(),
  markedBy: uuid('marked_by'),
  markedAt: instant('marked_at').notNull().defaultNow(),
});

export const announcements = pgTable('announcements', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  classId: uuid('class_id'),
  orgUnitId: uuid('org_unit_id'),
  authorId: uuid('author_id'),
  title: text('title').notNull(),
  body: text('body').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

// --- Assignments, quizzes and exams -------------------------------------------------

const points = (name: string) => numeric(name, { mode: 'number' });

export const assessments = pgTable('assessments', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  courseId: uuid('course_id').notNull(),
  classId: uuid('class_id'),
  kind: text('kind', { enum: ['assignment', 'quiz'] }).notNull(),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  published: boolean('published').notNull().default(false),
  opensAt: instant('opens_at'),
  dueAt: instant('due_at'),
  acceptLate: boolean('accept_late').notNull().default(true),
  maxPoints: points('max_points').notNull().default(0),
  timeLimitMinutes: integer('time_limit_minutes'),
  maxAttempts: smallint('max_attempts').notNull().default(1),
  shuffle: boolean('shuffle').notNull().default(false),
  showResults: text('show_results', { enum: ['at_once', 'after_due'] })
    .notNull()
    .default('at_once'),
  showAnswers: boolean('show_answers').notNull().default(true),
  mode: text('mode', { enum: ['exam', 'practice'] })
    .notNull()
    .default('exam'),
  accessCode: text('access_code').notNull().default(''),
  oneAtATime: boolean('one_at_a_time').notNull().default(false),
  watch: boolean('watch').notNull().default(false),
  gradeFrom: text('grade_from', { enum: GRADE_FROM }).notNull().default('best'),
  passPercent: smallint('pass_percent'),
  penaltyPercent: points('penalty_percent').notNull().default(0),
  paperVersion: integer('paper_version').notNull().default(0),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const quizSections = pgTable('quiz_sections', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  assessmentId: uuid('assessment_id').notNull(),
  position: integer('position').notNull().default(0),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  draw: smallint('draw'),
  pointsEach: points('points_each'),
  penaltyPercent: points('penalty_percent'),
});

type Choice = { id: string; text: string };
export const questions = pgTable('questions', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  courseId: uuid('course_id').notNull(),
  assessmentId: uuid('assessment_id'),
  position: integer('position').notNull().default(0),
  kind: text('kind', { enum: QUESTION_KINDS }).notNull(),
  text: text('text').notNull(),
  points: points('points').notNull(),
  explanation: text('explanation').notNull().default(''),
  content: jsonb<{
    options?: { id: string; text: string; correct: boolean }[];
    correct?: boolean;
    accepted?: string[];
    partial?: boolean;
    answer?: string;
    tolerance?: number;
    toleranceIn?: 'number' | 'percent';
    unit?: string;
    variables?: FormulaVariable[];
    pairs?: { id: string; left: string; rightId: string }[];
    /** The right side of pairs, with those that fit nowhere. */
    choices?: Choice[];
    /** In the right order. */
    items?: Choice[];
    gaps?: { id: string; accepted: string[] }[];
    fromList?: boolean;
    extras?: string[];
  }>('content').notNull(),
  sectionId: uuid('section_id'),
  topic: text('topic').notNull().default(''),
  difficulty: text('difficulty', { enum: DIFFICULTIES }).notNull().default('medium'),
  pictureId: uuid('picture_id'),
  pictureAlt: text('picture_alt').notNull().default(''),
  cancelled: boolean('cancelled').notNull().default(false),
});

export const submissions = pgTable('submissions', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  assessmentId: uuid('assessment_id').notNull(),
  userId: uuid('user_id').notNull(),
  number: smallint('number').notNull().default(1),
  status: text('status', { enum: ['active', 'submitted', 'marked'] })
    .notNull()
    .default('active'),
  startedAt: instant('started_at').notNull().defaultNow(),
  endsAt: instant('ends_at'),
  submittedAt: instant('submitted_at'),
  body: text('body').notNull().default(''),
  points: points('points'),
  feedback: text('feedback').notNull().default(''),
  markedBy: uuid('marked_by'),
  markedAt: instant('marked_at'),
  /** Null: all questions of the quiz. */
  questionIds: uuid('question_ids').array(),
});

export const assessmentExceptions = pgTable('assessment_exceptions', {
  tenantId: uuid('tenant_id').notNull(),
  assessmentId: uuid('assessment_id').notNull(),
  userId: uuid('user_id').notNull(),
  opensAt: instant('opens_at'),
  dueAt: instant('due_at'),
  timeLimitMinutes: integer('time_limit_minutes'),
  maxAttempts: smallint('max_attempts'),
});

export const submissionEvents = pgTable('submission_events', {
  tenantId: uuid('tenant_id').notNull(),
  submissionId: uuid('submission_id').notNull(),
  at: bigint('at', { mode: 'number' }).notNull(),
  kind: text('kind', { enum: WATCH_KINDS }).notNull(),
  seconds: integer('seconds').notNull().default(0),
});

export const answers = pgTable('answers', {
  tenantId: uuid('tenant_id').notNull(),
  submissionId: uuid('submission_id').notNull(),
  questionId: uuid('question_id').notNull(),
  value: jsonb<AnswerValue>('value'),
  givenAt: bigint('given_at', { mode: 'number' }).notNull(),
  points: points('points'),
  feedback: text('feedback').notNull().default(''),
  markedBy: uuid('marked_by'),
  checked: boolean('checked').notNull().default(false),
});

// --- Money ---------------------------------------------------------------------------

/** Whole numbers of the smallest unit of a currency. */
const money = (name: string) => bigint(name, { mode: 'number' });
const currency = () => char('currency', { length: 3 });

export const financeSettings = pgTable('finance_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  invoicePrefix: text('invoice_prefix').notNull().default('INV-'),
  invoiceDetails: text('invoice_details').notNull().default(''),
  bankDetails: text('bank_details').notNull().default(''),
  taxName: text('tax_name').notNull().default(''),
  taxRate: integer('tax_rate').notNull().default(0),
  lastInvoice: integer('last_invoice').notNull().default(0),
  lastReceipt: integer('last_receipt').notNull().default(0),
});

export const gatewayAccounts = pgTable('gateway_accounts', {
  tenantId: uuid('tenant_id').notNull(),
  gateway: text('gateway').notNull(),
  enabled: boolean('enabled').notNull(),
  settings: jsonb<Record<string, unknown>>('settings').notNull(),
  secret: bytea('secret'),
  apiSecret: bytea('api_secret'),
  problem: text('problem').notNull().default(''),
});

export const paymentCards = pgTable('payment_cards', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  studentId: uuid('student_id').notNull(),
  ownerId: uuid('owner_id'),
  gateway: text('gateway').notNull(),
  account: text('account').notNull(),
  token: bytea('token'),
  brand: text('brand').notNull().default(''),
  last4: text('last4').notNull().default(''),
  status: text('status', { enum: ['pending', 'active', 'ended'] })
    .notNull()
    .default('pending'),
  endedReason: text('ended_reason', {
    enum: ['removed', 'replaced', 'declined', 'failed', 'account_changed', 'not_related'],
  }),
  coversFrom: instant('covers_from'),
  failures: smallint('failures').notNull().default(0),
  nextTryAt: instant('next_try_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const gatewayRefunds = pgTable('gateway_refunds', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  paymentId: uuid('payment_id').notNull(),
  amount: money('amount').notNull(),
  reason: text('reason').notNull(),
  owesAgain: boolean('owes_again').notNull(),
  status: text('status', { enum: ['open', 'done', 'refused'] })
    .notNull()
    .default('open'),
  gatewayRef: text('gateway_ref').notNull().default(''),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const fees = pgTable('fees', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  courseId: uuid('course_id').notNull(),
  classId: uuid('class_id'),
  name: text('name').notNull(),
  schedule: text('schedule', { enum: ['once', 'monthly'] }).notNull(),
  currency: currency().notNull(),
  amount: money('amount').notNull(),
  dueDays: smallint('due_days').notNull(),
  taxRate: integer('tax_rate').notNull(),
  startsOn: date('starts_on').notNull(),
  endsOn: date('ends_on'),
  active: boolean('active').notNull().default(true),
  lessonLock: text('lesson_lock', { enum: ['never', 'unpaid', 'overdue'] })
    .notNull()
    .default('never'),
});

export const coupons = pgTable('coupons', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  code: text('code').notNull(),
  percent: integer('percent'),
  amount: money('amount'),
  currency: currency(),
  courseId: uuid('course_id'),
  startsOn: date('starts_on'),
  endsOn: date('ends_on'),
  maxUses: integer('max_uses'),
  uses: integer('uses').notNull().default(0),
  active: boolean('active').notNull().default(true),
});

export const scholarships = pgTable('scholarships', {
  tenantId: uuid('tenant_id').notNull(),
  studentId: uuid('student_id').notNull(),
  percent: integer('percent').notNull(),
  reason: text('reason').notNull(),
  endsOn: date('ends_on'),
});

export const paymentExtensions = pgTable('payment_extensions', {
  tenantId: uuid('tenant_id').notNull(),
  studentId: uuid('student_id').notNull(),
  reason: text('reason').notNull(),
  endsOn: date('ends_on').notNull(),
});

export const invoices = pgTable('invoices', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  prefix: text('prefix').notNull().default(''),
  number: integer('number').notNull(),
  studentId: uuid('student_id').notNull(),
  orgUnitId: uuid('org_unit_id'),
  feeId: uuid('fee_id'),
  courseId: uuid('course_id'),
  period: text('period').notNull().default(''),
  currency: currency().notNull(),
  subtotal: money('subtotal').notNull(),
  discount: money('discount').notNull().default(0),
  taxName: text('tax_name').notNull().default(''),
  taxRate: integer('tax_rate').notNull().default(0),
  tax: money('tax').notNull().default(0),
  total: money('total')
    .notNull()
    .generatedAlwaysAs(sql``),
  credited: money('credited').notNull().default(0),
  paid: money('paid').notNull().default(0),
  voidedAt: instant('voided_at'),
  state: text('state', { enum: ['open', 'paid', 'void'] })
    .notNull()
    .generatedAlwaysAs(sql``),
  issuedOn: date('issued_on').notNull(),
  dueOn: date('due_on').notNull(),
  note: text('note').notNull().default(''),
  couponId: uuid('coupon_id'),
  reminded: smallint('reminded').notNull().default(0),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const invoiceLines = pgTable('invoice_lines', {
  tenantId: uuid('tenant_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  position: smallint('position').notNull(),
  text: text('text').notNull(),
  quantity: integer('quantity').notNull(),
  unitAmount: money('unit_amount').notNull(),
});

export const payments = pgTable('payments', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  number: integer('number'),
  studentId: uuid('student_id').notNull(),
  orgUnitId: uuid('org_unit_id'),
  method: text('method', { enum: ['cash', 'bank', 'card', 'other', 'online'] }).notNull(),
  gateway: text('gateway'),
  gatewayRef: text('gateway_ref'),
  status: text('status', {
    enum: ['pending', 'review', 'succeeded', 'failed', 'rejected'],
  }).notNull(),
  currency: currency().notNull(),
  amount: money('amount').notNull(),
  allocated: money('allocated').notNull().default(0),
  refunded: money('refunded').notNull().default(0),
  invoiceIds: uuid('invoice_ids').array().notNull().default([]),
  paidOn: date('paid_on').notNull(),
  reference: text('reference').notNull().default(''),
  note: text('note').notNull().default(''),
  createdBy: uuid('created_by'),
  cardId: uuid('card_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const paymentAllocations = pgTable('payment_allocations', {
  tenantId: uuid('tenant_id').notNull(),
  paymentId: uuid('payment_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  amount: money('amount').notNull(),
});

export const refunds = pgTable('refunds', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  paymentId: uuid('payment_id').notNull(),
  kind: text('kind', { enum: ['refund', 'chargeback'] }).notNull(),
  amount: money('amount').notNull(),
  reason: text('reason').notNull().default(''),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const gatewayMessages = pgTable('gateway_messages', {
  tenantId: uuid('tenant_id').notNull(),
  gateway: text('gateway').notNull(),
  gatewayRef: text('gateway_ref').notNull(),
  outcome: text('outcome', { enum: ['pending', 'succeeded', 'failed', 'chargeback'] }).notNull(),
  paymentId: uuid('payment_id').notNull(),
  currency: text('currency').notNull(),
  amount: money('amount').notNull(),
  times: integer('times').notNull().default(1),
});

/** Platform tables. Only the platform module can reach them, through its own database role. */
export const tenants = pgTable('tenants', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  cellId: text('cell_id').notNull(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  type: text('type').$type<TenantType>().notNull(),
  status: text('status', { enum: ['active', 'suspended'] })
    .notNull()
    .default('active'),
  statusNote: text('status_note').notNull().default(''),
  planId: uuid('plan_id'),
  paidUntil: date('paid_until'),
  deleteAt: instant('delete_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const tenantDomains = pgTable('tenant_domains', {
  hostname: text('hostname').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  verifiedAt: instant('verified_at'),
  isPrimary: boolean('is_primary').notNull().default(false),
});

export const platformSettings = pgTable('platform_settings', {
  signupOpen: boolean('signup_open').notNull(),
  defaultPlanId: uuid('default_plan_id'),
  trialDays: integer('trial_days').notNull(),
  graceDays: integer('grace_days').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const platformAdmins = pgTable('platform_admins', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  displayName: text('display_name').notNull(),
  email: text('email').notNull(),
  role: text('role', { enum: ['super_admin', 'platform_admin'] }).notNull(),
  status: text('status', { enum: ['invited', 'active', 'disabled'] })
    .notNull()
    .default('invited'),
  passwordHash: text('password_hash'),
  totpSecret: bytea('totp_secret'),
  totpEnabledAt: instant('totp_enabled_at'),
  totpLastStep: bigint('totp_last_step', { mode: 'number' }).notNull().default(0),
  lastLoginAt: instant('last_login_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const platformSessions = pgTable('platform_sessions', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  adminId: uuid('admin_id').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  lastSeenAt: instant('last_seen_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
});

export const platformTokens = pgTable('platform_tokens', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  adminId: uuid('admin_id').notNull(),
  purpose: text('purpose', { enum: ['set_password', 'login_challenge'] }).notNull(),
  tokenHash: bytea('token_hash').notNull(),
  expiresAt: instant('expires_at').notNull(),
});

export const platformRecoveryCodes = pgTable('platform_recovery_codes', {
  adminId: uuid('admin_id').notNull(),
  codeHash: bytea('code_hash').notNull(),
});

export const platformSignups = pgTable('platform_signups', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  request: jsonb<NewOrganization>('request').notNull(),
  tokenHash: bytea('token_hash'),
  expiresAt: instant('expires_at').notNull(),
});

export const platformAuditLogs = pgTable('platform_audit_logs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  action: text('action').notNull(),
  actorId: uuid('actor_id'),
  actorName: text('actor_name'),
  targetId: uuid('target_id'),
  targetName: text('target_name'),
  details: jsonb<Record<string, unknown>>('details').notNull().default({}),
  ipAddress: text('ip_address'),
  requestId: text('request_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const plans = pgTable('plans', {
  id: ownId(),
  name: text('name').notNull(),
  price: money('price').notNull(),
  currency: currency().notNull(),
  period: text('period', { enum: ['month', 'year'] }).notNull(),
  maxPeople: integer('max_people'),
  maxStorageMb: integer('max_storage_mb'),
  features: text('features').array().notNull(),
});

export const planPayments = pgTable('plan_payments', {
  id: ownId(),
  /** Empty after the organization was deleted. Its name then stays. */
  orgId: uuid('org_id'),
  orgName: text('org_name'),
  planName: text('plan_name').notNull(),
  paidUntil: date('paid_until'),
  amount: money('amount').notNull(),
  currency: currency().notNull(),
  reference: text('reference').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

// --- Messages ------------------------------------------------------------------------

const channel = () => text('channel', { enum: MESSAGE_CHANNELS }).notNull();
const messageKind = () => text('kind', { enum: MESSAGE_KINDS }).notNull();

export const contactSettings = pgTable('contact_settings', {
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  phone: text('phone'),
  email: boolean('email').notNull().default(true),
  sms: boolean('sms').notNull().default(false),
  whatsapp: boolean('whatsapp').notNull().default(false),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const messageChannels = pgTable('message_channels', {
  tenantId: uuid('tenant_id').notNull(),
  channel: channel(),
  provider: text('provider').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  settings: jsonb<Record<string, unknown>>('settings').notNull(),
  secret: bytea('secret'),
});

export const messageRules = pgTable('message_rules', {
  tenantId: uuid('tenant_id').notNull(),
  kind: messageKind(),
  channels: text('channels', { enum: MESSAGE_CHANNELS }).array().notNull(),
});

export const messageTemplates = pgTable('message_templates', {
  tenantId: uuid('tenant_id').notNull(),
  kind: messageKind(),
  locale: text('locale').notNull(),
  emailSubject: text('email_subject').notNull(),
  emailText: text('email_text').notNull(),
  smsText: text('sms_text').notNull(),
});

export const messages = pgTable('messages', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  key: text('key').notNull(),
  kind: messageKind(),
  channel: channel(),
  userId: uuid('user_id').notNull(),
  address: text('address').notNull(),
  locale: text('locale').notNull(),
  subject: text('subject').notNull().default(''),
  body: text('body').notNull(),
  link: text('link').notNull().default(''),
  params: text('params').array().notNull().default([]),
  status: text('status', { enum: MESSAGE_STATUSES }).notNull().default('queued'),
  attempts: smallint('attempts').notNull().default(0),
  nextTryAt: instant('next_try_at').notNull().defaultNow(),
  error: text('error').notNull().default(''),
  reference: text('reference').notNull().default(''),
  createdAt: instant('created_at').notNull().defaultNow(),
  sentAt: instant('sent_at'),
});

// --- Report cards and certificates ---------------------------------------------------

export const reportSettings = pgTable('report_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  grades: jsonb<GradeStep[]>('grades').notNull(),
  certificateTitle: text('certificate_title').notNull().default(''),
  certificateText: text('certificate_text').notNull().default(''),
  signerName: text('signer_name').notNull().default(''),
  signerRole: text('signer_role').notNull().default(''),
});

export const terms = pgTable('terms', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  orgUnitId: uuid('org_unit_id'),
  title: text('title').notNull(),
  startsOn: date('starts_on').notNull(),
  endsOn: date('ends_on').notNull(),
  status: text('status', { enum: ['open', 'publishing', 'published'] })
    .notNull()
    .default('open'),
  run: integer('run').notNull().default(0),
  publishedAt: instant('published_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const reportComments = pgTable('report_comments', {
  tenantId: uuid('tenant_id').notNull(),
  termId: uuid('term_id').notNull(),
  courseId: uuid('course_id').notNull(),
  studentId: uuid('student_id').notNull(),
  text: text('text').notNull(),
  authorId: uuid('author_id'),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const reportCards = pgTable('report_cards', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  termId: uuid('term_id').notNull(),
  studentId: uuid('student_id').notNull(),
  run: integer('run').notNull(),
  content: jsonb<ReportContent>('content').notNull(),
});

export const certificates = pgTable('certificates', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  code: text('code').notNull(),
  studentId: uuid('student_id'),
  courseId: uuid('course_id'),
  studentName: text('student_name').notNull(),
  courseTitle: text('course_title').notNull(),
  title: text('title').notNull().default(''),
  text: text('text').notNull().default(''),
  signerName: text('signer_name').notNull().default(''),
  signerRole: text('signer_role').notNull().default(''),
  issuedOn: date('issued_on').notNull(),
  revokedAt: instant('revoked_at'),
  revokeReason: text('revoke_reason').notNull().default(''),
});

// --- Integrations -----------------------------------------------------------------

export const apiKeys = pgTable('api_keys', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  tokenHash: bytea('token_hash').notNull(),
  prefix: text('prefix').notNull(),
  permissions: text('permissions', { enum: PERMISSIONS }).array().notNull(),
  readOnly: boolean('read_only').notNull().default(false),
  expiresAt: instant('expires_at'),
  lastUsedAt: instant('last_used_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const webhooks = pgTable('webhooks', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  url: text('url').notNull(),
  secret: bytea('secret').notNull(),
  events: text('events').array().notNull(),
  enabled: boolean('enabled').notNull().default(true),
  stopReason: text('stop_reason').notNull().default(''),
  failingSince: instant('failing_since'),
  busyUntil: instant('busy_until'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const webhookDeliveries = pgTable('webhook_deliveries', {
  id: ownId(),
  tenantId: uuid('tenant_id').notNull(),
  webhookId: uuid('webhook_id').notNull(),
  type: text('type').notNull(),
  data: jsonb<Record<string, unknown>>('data').notNull(),
  status: text('status', { enum: ['queued', 'sent', 'failed'] })
    .notNull()
    .default('queued'),
  attempts: smallint('attempts').notNull().default(0),
  nextTryAt: instant('next_try_at').notNull().defaultNow(),
  answer: text('answer').notNull().default(''),
  createdAt: instant('created_at').notNull().defaultNow(),
});

export const integrations = pgTable('integrations', {
  tenantId: uuid('tenant_id').notNull(),
  key: text('key').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  settings: jsonb<Record<string, string | boolean>>('settings').notNull(),
  secrets: bytea('secrets'),
  connected: text('connected'),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const domainClaims = pgTable('domain_claims', {
  tenantId: uuid('tenant_id').notNull(),
  hostname: text('hostname').notNull(),
  token: text('token').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

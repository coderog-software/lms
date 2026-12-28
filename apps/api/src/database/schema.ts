import {
  type AnswerValue,
  type NewOrganization,
  QUESTION_KINDS,
  type TenantType,
} from '@coderog/contracts';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  customType,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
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
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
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
  /** Exactly one of these three is set. */
  lessonId: uuid('lesson_id'),
  assessmentId: uuid('assessment_id'),
  submissionId: uuid('submission_id'),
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
  meetingKind: text('meeting_kind', { enum: ['none', 'jitsi', 'link'] })
    .notNull()
    .default('none'),
  meetingUrl: text('meeting_url'),
  meetingRoom: text('meeting_room'),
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
  paperVersion: integer('paper_version').notNull().default(0),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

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
  content: jsonb('content')
    .$type<{
      options?: { id: string; text: string; correct: boolean }[];
      correct?: boolean;
      accepted?: string[];
    }>()
    .notNull(),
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
});

export const answers = pgTable('answers', {
  tenantId: uuid('tenant_id').notNull(),
  submissionId: uuid('submission_id').notNull(),
  questionId: uuid('question_id').notNull(),
  value: jsonb('value').$type<AnswerValue>(),
  givenAt: bigint('given_at', { mode: 'number' }).notNull(),
  points: points('points'),
  feedback: text('feedback').notNull().default(''),
  markedBy: uuid('marked_by'),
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
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

export const tenantDomains = pgTable('tenant_domains', {
  hostname: text('hostname').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  verifiedAt: instant('verified_at'),
});

export const platformSettings = pgTable('platform_settings', {
  signupOpen: boolean('signup_open').notNull(),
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
  request: jsonb('request').$type<NewOrganization>().notNull(),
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
  details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
  ipAddress: text('ip_address'),
  requestId: text('request_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

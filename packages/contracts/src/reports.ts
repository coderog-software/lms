import { z } from 'zod';
import { attendanceCountsSchema, attendanceStatusSchema } from './classes.js';

const personSchema = z.object({ id: z.uuid(), displayName: z.string() });
const percentSchema = z.number().min(0).max(100);

// --- Settings -----------------------------------------------------------------------

export const gradeStepSchema = z.object({
  grade: z.string().trim().min(1).max(10),
  from: z.number().min(0).max(100),
});
export type GradeStep = z.infer<typeof gradeStepSchema>;

export const reportSettingsSchema = z.object({
  /** Highest first, and the last one starts at zero, so that every result has a grade. */
  grades: z
    .array(gradeStepSchema)
    .min(1)
    .max(20)
    .refine(
      (steps) =>
        steps.at(-1)?.from === 0 &&
        steps.every((step, i) => i === 0 || step.from < steps[i - 1]!.from),
      'Go from the highest grade to one that starts at zero',
    ),
  /** Empty: the text that comes with the system, in the reader's language. */
  certificateTitle: z.string().trim().max(100),
  certificateText: z.string().trim().max(500),
  signerName: z.string().trim().max(100),
  signerRole: z.string().trim().max(100),
});
export type ReportSettings = z.infer<typeof reportSettingsSchema>;

/** The grade for a percentage. */
export const gradeFor = (steps: readonly GradeStep[], percent: number): string =>
  steps.find((step) => percent >= step.from)?.grade ?? '';

// --- Terms --------------------------------------------------------------------------

const DAY = 86_400_000;
const termFields = {
  title: z.string().trim().min(1).max(100),
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
};
const inOrder = ({ startsOn, endsOn }: { startsOn: string; endsOn: string }) =>
  startsOn <= endsOn && Date.parse(endsOn) - Date.parse(startsOn) <= 731 * DAY;
const order = { path: ['endsOn'], message: 'The last day must follow within two years' };
export const termInputSchema = z.object(termFields).refine(inOrder, order);
export type TermInput = z.infer<typeof termInputSchema>;
export const newTermSchema = z
  .object({ ...termFields, orgUnitId: z.uuid().nullable().default(null) })
  .refine(inOrder, order);
export type NewTerm = z.output<typeof newTermSchema>;

export const termSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  startsOn: z.iso.date(),
  endsOn: z.iso.date(),
  orgUnitId: z.uuid().nullable(),
  orgUnitName: z.string().nullable(),
  status: z.enum(['open', 'publishing', 'published']),
  publishedAt: z.iso.datetime().nullable(),
  /** I may change and publish it. */
  canManage: z.boolean(),
});
export type Term = z.infer<typeof termSchema>;
export const termListSchema = z.object({ items: z.array(termSchema) });
export type TermList = z.infer<typeof termListSchema>;

// --- Report cards ---------------------------------------------------------------------

/** What a report card says. A copy, which stays as it is when marks change later. */
export const reportContentSchema = z.object({
  studentName: z.string(),
  courses: z.array(
    z.object({
      courseId: z.uuid(),
      title: z.string(),
      /** Null: nothing was marked in this term. */
      percent: percentSchema.nullable(),
      grade: z.string().nullable(),
      items: z.array(z.object({ title: z.string(), points: z.number(), maxPoints: z.number() })),
      attendance: attendanceCountsSchema,
      comment: z.string(),
      commentBy: z.string(),
    }),
  ),
  average: percentSchema.nullable(),
  grade: z.string().nullable(),
});
export type ReportContent = z.infer<typeof reportContentSchema>;

export const reportCardSchema = z.object({
  /** Null while the term is open, when this is only a look at how it stands now. */
  id: z.uuid().nullable(),
  term: termSchema.pick({ title: true, startsOn: true, endsOn: true, publishedAt: true }),
  content: reportContentSchema,
});
export type ReportCard = z.infer<typeof reportCardSchema>;

export const reportCardSummarySchema = z.object({
  id: z.uuid(),
  termTitle: z.string(),
  publishedAt: z.iso.datetime(),
  average: percentSchema.nullable(),
  grade: z.string().nullable(),
});
export const reportCardListSchema = z.object({ items: z.array(reportCardSummarySchema) });
export type ReportCardList = z.infer<typeof reportCardListSchema>;

export const studentQuerySchema = z.object({ studentId: z.uuid().optional() });
export type StudentQuery = z.infer<typeof studentQuerySchema>;

export const termStudentsQuerySchema = z.object({
  search: z.string().trim().max(100).default(''),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type TermStudentsQuery = z.infer<typeof termStudentsQuerySchema>;
export const termStudentListSchema = z.object({
  items: z.array(
    personSchema.extend({ average: percentSchema.nullable(), grade: z.string().nullable() }),
  ),
  nextCursor: z.uuid().nullable(),
});
export type TermStudentList = z.infer<typeof termStudentListSchema>;

/** The students that a teacher writes about: of a course, or of one class. */
export const courseReportQuerySchema = z.object({
  courseId: z.uuid(),
  classId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type CourseReportQuery = z.infer<typeof courseReportQuerySchema>;
export const courseReportSchema = z.object({
  items: z.array(
    personSchema.extend({
      percent: percentSchema.nullable(),
      grade: z.string().nullable(),
      attendance: attendanceCountsSchema,
      comment: z.string(),
    }),
  ),
  nextCursor: z.uuid().nullable(),
});
export type CourseReport = z.infer<typeof courseReportSchema>;
export const reportCommentSchema = z.object({
  courseId: z.uuid(),
  studentId: z.uuid(),
  /** Empty: takes it away. */
  comment: z.string().trim().max(1000),
});
export type ReportComment = z.infer<typeof reportCommentSchema>;

// --- Attendance of one student --------------------------------------------------------

export const attendanceHistoryQuerySchema = studentQuerySchema.extend({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type AttendanceHistoryQuery = z.infer<typeof attendanceHistoryQuerySchema>;
export const attendanceHistorySchema = z.object({
  /** Over all lessons, not only the ones in this answer. */
  totals: attendanceCountsSchema,
  items: z.array(
    z.object({
      id: z.uuid(),
      className: z.string(),
      courseTitle: z.string(),
      startsAt: z.iso.datetime(),
      status: attendanceStatusSchema,
    }),
  ),
  nextCursor: z.uuid().nullable(),
});
export type AttendanceHistory = z.infer<typeof attendanceHistorySchema>;

// --- Certificates ---------------------------------------------------------------------

export const newCertificatesSchema = z.object({
  courseId: z.uuid(),
  studentIds: z.array(z.uuid()).min(1).max(200),
});
export type NewCertificates = z.infer<typeof newCertificatesSchema>;
export const certificateQuerySchema = z.object({ courseId: z.uuid() });
export type CertificateQuery = z.infer<typeof certificateQuerySchema>;
export const revocationSchema = z.object({ reason: z.string().trim().min(1).max(300) });
export type Revocation = z.infer<typeof revocationSchema>;

export const certificateSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  studentId: z.uuid().nullable(),
  studentName: z.string(),
  courseTitle: z.string(),
  issuedOn: z.iso.date(),
  revoked: z.boolean(),
});
export type Certificate = z.infer<typeof certificateSchema>;
export const certificateListSchema = z.object({ items: z.array(certificateSchema) });
export type CertificateList = z.infer<typeof certificateListSchema>;

/** For anyone who has the code, such as an employer. */
export const publicCertificateSchema = certificateSchema
  .omit({ id: true, studentId: true })
  .extend({
    title: z.string(),
    text: z.string(),
    signerName: z.string(),
    signerRole: z.string(),
  });
export type PublicCertificate = z.infer<typeof publicCertificateSchema>;

// --- Analytics ------------------------------------------------------------------------

const periodFields = { from: z.iso.date(), to: z.iso.date() };
const oneYear = ({ from, to }: { from: string; to: string }) =>
  from <= to && Date.parse(to) - Date.parse(from) <= 366 * DAY;
const yearOnly = { path: ['to'], message: 'Ask for at most a year' };
export const analyticsQuerySchema = z
  .object({ ...periodFields, orgUnitId: z.uuid().optional() })
  .refine(oneYear, yearOnly);
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

export const analyticsSchema = z.object({
  totals: z.object({
    students: z.number().int(),
    newEnrollments: z.number().int(),
    lessonsHeld: z.number().int(),
    /** Percent of present and late, without the excused. Null: nothing to count. */
    attendance: percentSchema.nullable(),
    result: percentSchema.nullable(),
  }),
  months: z.array(
    z.object({
      /** Such as 2027-03. */
      month: z.string(),
      newEnrollments: z.number().int(),
      attendance: percentSchema.nullable(),
      result: percentSchema.nullable(),
    }),
  ),
  courses: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      students: z.number().int(),
      attendance: percentSchema.nullable(),
      result: percentSchema.nullable(),
      /** Finished lessons of all lessons of all students. */
      progress: percentSchema.nullable(),
    }),
  ),
  /** Students who miss many lessons or have low results in this period. */
  needHelp: z.array(
    personSchema.extend({
      attendance: percentSchema.nullable(),
      result: percentSchema.nullable(),
    }),
  ),
});
export type Analytics = z.infer<typeof analyticsSchema>;

export const exportPeriodSchema = z.object(periodFields).refine(oneYear, yearOnly);
export type ExportPeriod = z.infer<typeof exportPeriodSchema>;
export const classExportSchema = z
  .object({ ...periodFields, classId: z.uuid() })
  .refine(oneYear, yearOnly);
export type ClassExport = z.infer<typeof classExportSchema>;
export const gradesExportSchema = z.object({
  courseId: z.uuid(),
  classId: z.uuid().optional(),
});
export type GradesExport = z.infer<typeof gradesExportSchema>;

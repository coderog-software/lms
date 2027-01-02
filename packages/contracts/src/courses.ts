import { z } from 'zod';
import { fileExtension, videoEmbedUrl } from './files.js';

const titleSchema = z.string().trim().min(1).max(200);
const personSchema = z.object({ id: z.uuid(), displayName: z.string() });
export type PersonName = z.infer<typeof personSchema>;

export const courseStatusSchema = z.enum(['draft', 'published', 'archived']);
export type CourseStatus = z.infer<typeof courseStatusSchema>;

export const newCourseSchema = z.object({
  title: titleSchema,
  subject: z.string().trim().max(100).default(''),
  summary: z.string().trim().max(2000).default(''),
  /** Null: a course of the whole organization. */
  orgUnitId: z.uuid().nullable().default(null),
});
export type NewCourse = z.infer<typeof newCourseSchema>;

export const courseUpdateSchema = z.object({
  title: titleSchema.optional(),
  subject: z.string().trim().max(100).optional(),
  summary: z.string().trim().max(2000).optional(),
  orgUnitId: z.uuid().nullable().optional(),
  status: courseStatusSchema.optional(),
  listed: z.boolean().optional(),
  selfEnroll: z.boolean().optional(),
});
export type CourseUpdate = z.infer<typeof courseUpdateSchema>;

export const courseSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  subject: z.string(),
  summary: z.string(),
  status: courseStatusSchema,
  orgUnitId: z.uuid().nullable(),
  orgUnitName: z.string().nullable(),
  listed: z.boolean(),
  selfEnroll: z.boolean(),
  studentCount: z.number().int(),
});
export type Course = z.infer<typeof courseSchema>;

export const courseListQuerySchema = z.object({
  search: z.string().trim().max(100).default(''),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type CourseListQuery = z.infer<typeof courseListQuerySchema>;
export const courseListSchema = z.object({
  items: z.array(courseSchema),
  nextCursor: z.uuid().nullable(),
});
export type CourseList = z.infer<typeof courseListSchema>;

/** Places where I may open a course. */
export const coursePlacesSchema = z.object({
  wholeOrganization: z.boolean(),
  orgUnits: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type CoursePlaces = z.infer<typeof coursePlacesSchema>;

export const lessonSummarySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  published: z.boolean(),
});
export const courseModuleSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  lessons: z.array(lessonSummarySchema),
});
export type CourseModule = z.infer<typeof courseModuleSchema>;

/** For the people who run the course. `can` is what I may do with it. */
export const courseDetailSchema = courseSchema.extend({
  modules: z.array(courseModuleSchema),
  teachers: z.array(personSchema),
  can: z.object({ edit: z.boolean(), manage: z.boolean(), enroll: z.boolean() }),
});
export type CourseDetail = z.infer<typeof courseDetailSchema>;

export const moduleInputSchema = z.object({ title: titleSchema });
export type ModuleInput = z.infer<typeof moduleInputSchema>;

/** The complete new order. It must name every section and lesson of the course exactly once. */
export const outlineSchema = z.object({
  modules: z.array(z.object({ id: z.uuid(), lessonIds: z.array(z.uuid()).max(500) })).max(200),
});
export type Outline = z.infer<typeof outlineSchema>;

export const newLessonSchema = z.object({ moduleId: z.uuid(), title: titleSchema });
export type NewLesson = z.infer<typeof newLessonSchema>;
export const lessonUpdateSchema = z.object({
  title: titleSchema.optional(),
  body: z.string().max(100_000).optional(),
  videoUrl: z
    .string()
    .trim()
    .max(500)
    .refine((link) => videoEmbedUrl(link) !== null, 'Use a YouTube or Vimeo link')
    .nullable()
    .optional(),
  published: z.boolean().optional(),
});
export type LessonUpdate = z.infer<typeof lessonUpdateSchema>;

export const fileInfoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
});
export type FileInfo = z.infer<typeof fileInfoSchema>;
export const lessonSchema = lessonSummarySchema.extend({
  courseId: z.uuid(),
  body: z.string(),
  videoUrl: z.string().nullable(),
  files: z.array(fileInfoSchema),
});
export type Lesson = z.infer<typeof lessonSchema>;

export const newFileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    // Control characters and slashes have no place in a file name.
    .regex(/^[^\p{Cc}/\\]+$/u)
    .refine((name) => fileExtension(name) !== null, 'Files of this kind are not accepted'),
  size: z.number().int().min(1),
});
export type NewFile = z.infer<typeof newFileSchema>;
/** Send the content to `url`, then call `complete`. */
export const fileUploadSchema = z.object({
  id: z.uuid(),
  method: z.literal('PUT'),
  url: z.string(),
  headers: z.record(z.string(), z.string()),
});
export type FileUpload = z.infer<typeof fileUploadSchema>;

export const candidateQuerySchema = z.object({
  kind: z.enum(['student', 'teacher']),
  search: z.string().trim().max(100).default(''),
});
export type CandidateQuery = z.infer<typeof candidateQuerySchema>;
export const candidateSchema = personSchema.extend({
  /** An email address or username, to tell people with the same name apart. */
  contact: z.string(),
});
export const candidateListSchema = z.object({ items: z.array(candidateSchema) });
export type CandidateList = z.infer<typeof candidateListSchema>;

export const peopleIdsSchema = z.object({ userIds: z.array(z.uuid()).min(1).max(100) });
export type PeopleIds = z.infer<typeof peopleIdsSchema>;

export const courseStudentListQuerySchema = courseListQuerySchema;
export const courseStudentSchema = candidateSchema.extend({
  enrolledAt: z.iso.datetime(),
  completed: z.number().int(),
  lessons: z.number().int(),
});
export type CourseStudent = z.infer<typeof courseStudentSchema>;
export const courseStudentListSchema = z.object({
  items: z.array(courseStudentSchema),
  nextCursor: z.uuid().nullable(),
});
export type CourseStudentList = z.infer<typeof courseStudentListSchema>;

// --- For students ---------------------------------------------------------------

export const myCourseSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  subject: z.string(),
  completed: z.number().int(),
  lessons: z.number().int(),
  /** The lessons are closed until the fees are paid. */
  locked: z.boolean(),
});
export type MyCourse = z.infer<typeof myCourseSchema>;
export const myCourseListSchema = z.object({ items: z.array(myCourseSchema) });
export type MyCourseList = z.infer<typeof myCourseListSchema>;

export const childListSchema = z.object({
  items: z.array(personSchema.extend({ courses: z.array(myCourseSchema) })),
});
export type ChildList = z.infer<typeof childListSchema>;

export const learnCourseSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  subject: z.string(),
  summary: z.string(),
  /** False when someone who runs the course looks at it as a student would. */
  enrolled: z.boolean(),
  /** My unpaid invoices that close the lessons. Empty: the lessons are open. */
  lockedBy: z.array(z.uuid()),
  modules: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      lessons: z.array(z.object({ id: z.uuid(), title: z.string(), completed: z.boolean() })),
    }),
  ),
});
export type LearnCourse = z.infer<typeof learnCourseSchema>;

export const learnLessonSchema = lessonSchema.omit({ published: true });
export type LearnLesson = z.infer<typeof learnLessonSchema>;

/** Safe to show to visitors who are not signed in. */
export const publicCourseSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  subject: z.string(),
  summary: z.string(),
  lessons: z.number().int(),
  selfEnroll: z.boolean(),
});
export type PublicCourse = z.infer<typeof publicCourseSchema>;
export const publicCourseListSchema = z.object({ items: z.array(publicCourseSchema) });
export type PublicCourseList = z.infer<typeof publicCourseListSchema>;

// --- Details about people ---------------------------------------------------------

const short = (max: number) => z.string().trim().max(max).default('');
export const profileSchema = z.object({
  phone: short(40),
  birthDate: z.iso.date().nullable().default(null),
  school: short(200),
  grade: short(100),
  guardianName: short(200),
  guardianPhone: short(40),
  notes: short(2000),
});
export type Profile = z.infer<typeof profileSchema>;

export const guardianListSchema = z.object({ items: z.array(candidateSchema) });
export type GuardianList = z.infer<typeof guardianListSchema>;

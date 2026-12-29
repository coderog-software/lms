import { z } from 'zod';
import { candidateSchema } from './courses.js';
import { ATTENDANCE_STATUSES } from './limits.js';
import { timeZoneSchema } from './site.js';

const nameSchema = z.string().trim().min(1).max(200);
const personSchema = z.object({ id: z.uuid(), displayName: z.string() });

/** A time on the wall clock of the class, such as 09:30. */
const clockTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const durationSchema = z.number().int().min(5).max(720);

/** One line of a weekly timetable. Monday is 1 and Sunday is 7. */
export const weeklySlotSchema = z.object({
  weekday: z.number().int().min(1).max(7),
  startTime: clockTimeSchema,
  durationMinutes: durationSchema,
});
export type WeeklySlot = z.infer<typeof weeklySlotSchema>;
const slotsSchema = z
  .array(weeklySlotSchema)
  .max(21)
  .refine(
    (slots) => new Set(slots.map((s) => `${s.weekday} ${s.startTime}`)).size === slots.length,
    'Two lessons start at the same time',
  );

/** Where the class meets online. `jitsi`: this system makes a private room by itself. */
export const meetingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('jitsi') }),
  z.object({
    kind: z.literal('link'),
    /** From Zoom, Google Meet, Microsoft Teams or anything else. */
    url: z
      .string()
      .trim()
      .max(1000)
      .pipe(z.url({ protocol: /^https$/, hostname: z.regexes.domain })),
  }),
  z.object({
    kind: z.literal('provider'),
    /** Zoom, Google Meet or a plugin, which makes one lasting meeting for the class. */
    provider: z.string().min(1).max(60),
    /** The account there that holds the lessons. Null: the usual one of the organization. */
    host: z.email().max(254).nullable().default(null),
  }),
]);
export type Meeting = z.infer<typeof meetingSchema>;

const datesInOrder = (value: {
  startsOn?: string | undefined;
  endsOn?: string | null | undefined;
}) => !value.startsOn || !value.endsOn || value.startsOn <= value.endsOn;

export const newClassSchema = z
  .object({
    courseId: z.uuid(),
    name: nameSchema,
    /** Null: a class of the whole organization. */
    orgUnitId: z.uuid().nullable().default(null),
    /** Null: the time zone of its branch. */
    timeZone: timeZoneSchema.nullable().default(null),
    startsOn: z.iso.date(),
    endsOn: z.iso.date().nullable().default(null),
    slots: slotsSchema.default([]),
    meeting: meetingSchema.default({ kind: 'none' }),
  })
  .refine(datesInOrder, { path: ['endsOn'], message: 'The last day is before the first day' });
export type NewClass = z.infer<typeof newClassSchema>;

export const classStatusSchema = z.enum(['active', 'ended']);
export const classUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    status: classStatusSchema.optional(),
    timeZone: timeZoneSchema.optional(),
    startsOn: z.iso.date().optional(),
    endsOn: z.iso.date().nullable().optional(),
    slots: slotsSchema.optional(),
    meeting: meetingSchema.optional(),
  })
  .refine(datesInOrder, { path: ['endsOn'], message: 'The last day is before the first day' });
export type ClassUpdate = z.infer<typeof classUpdateSchema>;

export const classSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  courseId: z.uuid(),
  courseTitle: z.string(),
  status: classStatusSchema,
  orgUnitId: z.uuid().nullable(),
  orgUnitName: z.string().nullable(),
  timeZone: z.string(),
  studentCount: z.number().int(),
});
export type ClassSummary = z.infer<typeof classSummarySchema>;

export const classListQuerySchema = z.object({
  courseId: z.uuid().optional(),
  search: z.string().trim().max(100).default(''),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ClassListQuery = z.infer<typeof classListQuerySchema>;
export const classListSchema = z.object({
  items: z.array(classSummarySchema),
  nextCursor: z.uuid().nullable(),
});
export type ClassList = z.infer<typeof classListSchema>;

/** For the people who run the class. `can` is what I may do with it. */
export const classDetailSchema = classSummarySchema.extend({
  startsOn: z.iso.date(),
  endsOn: z.iso.date().nullable(),
  slots: z.array(weeklySlotSchema),
  meeting: meetingSchema,
  /** Only for a meeting that a service makes: whether it is there, or why not. */
  meetingState: z.object({ name: z.string(), ready: z.boolean(), error: z.string() }).nullable(),
  teachers: z.array(personSchema),
  can: z.object({
    /** Hold lessons: attendance, cancelling, moving and announcements. */
    run: z.boolean(),
    /** Change the class and its timetable. */
    edit: z.boolean(),
    /** Choose its teachers. */
    manage: z.boolean(),
    enroll: z.boolean(),
  }),
});
export type ClassDetail = z.infer<typeof classDetailSchema>;

export const attendanceStatusSchema = z.enum(ATTENDANCE_STATUSES);
export type AttendanceStatus = z.infer<typeof attendanceStatusSchema>;
export const attendanceCountsSchema = z.object({
  present: z.number().int(),
  late: z.number().int(),
  absent: z.number().int(),
  excused: z.number().int(),
});
export type AttendanceCounts = z.infer<typeof attendanceCountsSchema>;

export const classStudentSchema = candidateSchema.extend({ attendance: attendanceCountsSchema });
export type ClassStudent = z.infer<typeof classStudentSchema>;
export const classStudentListSchema = z.object({
  items: z.array(classStudentSchema),
  nextCursor: z.uuid().nullable(),
});

/** Services that can make meetings here, for the people who set up classes. */
export const meetingProviderListSchema = z.object({
  items: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      /** Another account than the usual one can hold a class. */
      hosts: z.boolean(),
    }),
  ),
});
export type MeetingProviderList = z.infer<typeof meetingProviderListSchema>;

// --- Lessons on the timetable -----------------------------------------------------

/** One dated lesson of a class. Times are exact moments, shown in the reader's time zone. */
export const classSessionSchema = z.object({
  id: z.uuid(),
  classId: z.uuid(),
  className: z.string(),
  courseTitle: z.string(),
  /** Of the class, which can differ from the reader's. */
  timeZone: z.string(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(['scheduled', 'cancelled']),
  /** No longer at the time that the weekly timetable gives. */
  moved: z.boolean(),
  /** Added by hand, so not part of the weekly timetable. */
  extra: z.boolean(),
  note: z.string(),
  online: z.boolean(),
  /** I may hold this lesson, take attendance and change it. */
  staff: z.boolean(),
  /** My own attendance, or that of the student I follow. */
  attendance: attendanceStatusSchema.nullable(),
});
export type ClassSession = z.infer<typeof classSessionSchema>;

const MAX_DAYS = 62;
export const timetableQuerySchema = z
  .object({
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    classId: z.uuid().optional(),
    /** For parents: the student whose timetable to show. */
    studentId: z.uuid().optional(),
  })
  .refine(
    ({ from, to }) => {
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      return days > 0 && days <= MAX_DAYS;
    },
    { path: ['to'], message: `Ask for at most ${MAX_DAYS} days` },
  );
export type TimetableQuery = z.infer<typeof timetableQuerySchema>;
export const timetableSchema = z.object({
  items: z.array(classSessionSchema),
  /** There are more lessons than fit in one answer. Ask for one class or a shorter period. */
  more: z.boolean(),
});
export type Timetable = z.infer<typeof timetableSchema>;

/** A date and time on the wall clock of the class. */
export const sessionTimeSchema = z.object({
  date: z.iso.date(),
  startTime: clockTimeSchema,
  durationMinutes: durationSchema,
});
export type SessionTime = z.infer<typeof sessionTimeSchema>;
export const cancellationSchema = z.object({ note: z.string().trim().max(500).default('') });

/** A lesson for the people who hold it, with everyone who should be there. */
export const sessionDetailSchema = classSessionSchema.extend({
  students: z.array(personSchema.extend({ status: attendanceStatusSchema.nullable() })),
});
export type SessionDetail = z.infer<typeof sessionDetailSchema>;

export const attendanceInputSchema = z.object({
  records: z
    .array(z.object({ userId: z.uuid(), status: attendanceStatusSchema.nullable() }))
    .min(1)
    .max(1000),
});
export type AttendanceInput = z.infer<typeof attendanceInputSchema>;

/** The classes of a student, with their attendance. */
export const myClassSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  courseTitle: z.string(),
  teachers: z.array(z.string()),
  attendance: attendanceCountsSchema,
});
export type MyClass = z.infer<typeof myClassSchema>;
export const myClassListSchema = z.object({ items: z.array(myClassSchema) });
export type MyClassList = z.infer<typeof myClassListSchema>;

// --- Announcements ----------------------------------------------------------------

const audienceSchema = z.union([
  z.object({ classId: z.uuid() }).strict(),
  /** Null: everyone in the organization. */
  z.object({ orgUnitId: z.uuid().nullable() }).strict(),
]);
export const newAnnouncementSchema = z.object({
  title: nameSchema,
  body: z.string().trim().min(1).max(10_000),
  audience: audienceSchema,
});
export type NewAnnouncement = z.infer<typeof newAnnouncementSchema>;

export const announcementSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  body: z.string(),
  authorName: z.string().nullable(),
  /** The class or branch it is for. Null: everyone. */
  audienceName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  canDelete: z.boolean(),
});
export type Announcement = z.infer<typeof announcementSchema>;
export const announcementListQuerySchema = z.object({
  classId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type AnnouncementListQuery = z.infer<typeof announcementListQuerySchema>;
export const announcementListSchema = z.object({
  items: z.array(announcementSchema),
  nextCursor: z.uuid().nullable(),
});
export type AnnouncementList = z.infer<typeof announcementListSchema>;

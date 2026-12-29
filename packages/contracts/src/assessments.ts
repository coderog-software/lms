import { z } from 'zod';
import { fileInfoSchema } from './courses.js';
import { QUESTION_KINDS } from './limits.js';

const titleSchema = z.string().trim().min(1).max(200);
const personSchema = z.object({ id: z.uuid(), displayName: z.string() });
/** Half points and quarter points are common. */
const pointsSchema = z.number().min(0).max(1000).multipleOf(0.25);

// --- Questions --------------------------------------------------------------------

export const questionKindSchema = z.enum(QUESTION_KINDS);
export type QuestionKind = z.infer<typeof questionKindSchema>;

const optionSchema = z.object({
  /** Leave it out for a new option. */
  id: z.string().max(20).optional(),
  text: z.string().trim().min(1).max(1000),
  correct: z.boolean(),
});
const optionsSchema = z.array(optionSchema).min(2).max(10);
const correctCount = (options: { correct: boolean }[]) => options.filter((o) => o.correct).length;
const questionBase = {
  text: z.string().trim().min(1).max(5000),
  points: pointsSchema.default(1),
  /** Shown together with the right answers. */
  explanation: z.string().trim().max(2000).default(''),
};

/** A question as its writer sees it, with the right answers. */
export const questionInputSchema = z.discriminatedUnion('kind', [
  z.object({
    ...questionBase,
    kind: z.literal('single'),
    options: optionsSchema.refine((o) => correctCount(o) === 1, 'Mark one option as correct'),
  }),
  z.object({
    ...questionBase,
    kind: z.literal('multiple'),
    options: optionsSchema.refine((o) => correctCount(o) > 0, 'Mark a correct option'),
  }),
  z.object({ ...questionBase, kind: z.literal('true_false'), correct: z.boolean() }),
  z.object({
    ...questionBase,
    kind: z.literal('short'),
    /** Any of these is right. Capitals and extra spaces do not matter. */
    accepted: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
  }),
  /** A person marks this one. */
  z.object({ ...questionBase, kind: z.literal('essay') }),
]);
export type QuestionInput = z.infer<typeof questionInputSchema>;

export const questionSchema = z.object({ id: z.uuid(), question: questionInputSchema });
export type Question = z.infer<typeof questionSchema>;
export const questionListQuerySchema = z.object({
  search: z.string().trim().max(100).default(''),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type QuestionListQuery = z.infer<typeof questionListQuerySchema>;
export const questionListSchema = z.object({
  items: z.array(questionSchema),
  nextCursor: z.uuid().nullable(),
});
export type QuestionList = z.infer<typeof questionListSchema>;

export const newQuizQuestionSchema = z.object({
  question: questionInputSchema,
  /** Also put a copy in the question bank of the course. */
  keep: z.boolean().default(false),
});
export type NewQuizQuestion = z.infer<typeof newQuizQuestionSchema>;
/** What an assistant suggests. Nothing is saved until a teacher adds it. */
export const suggestedQuestionsSchema = z.object({ items: z.array(questionInputSchema) });
export type SuggestedQuestions = z.infer<typeof suggestedQuestionsSchema>;
export const questionAssistantSchema = z.object({
  /** Null: the organization did not turn one on. */
  assistant: z
    .object({ name: z.string(), dataNotice: z.record(z.string(), z.string()) })
    .nullable(),
});
export type QuestionAssistantInfo = z.infer<typeof questionAssistantSchema>;
export const questionIdsSchema = z.object({ questionIds: z.array(z.uuid()).min(1).max(200) });
export type QuestionIds = z.infer<typeof questionIdsSchema>;

// --- Assignments, quizzes and exams, for the people who run them --------------------

export const assessmentKindSchema = z.enum(['assignment', 'quiz']);
export type AssessmentKind = z.infer<typeof assessmentKindSchema>;

export const newAssessmentSchema = z.object({
  courseId: z.uuid(),
  /** Null: for everyone in the course. */
  classId: z.uuid().nullable().default(null),
  kind: assessmentKindSchema,
  title: titleSchema,
});
export type NewAssessment = z.infer<typeof newAssessmentSchema>;

const settings = {
  title: titleSchema,
  body: z.string().max(20_000),
  published: z.boolean(),
  /** Null: from the moment it is published. */
  opensAt: z.iso.datetime().nullable(),
  /** Null: no last moment. */
  dueAt: z.iso.datetime().nullable(),
  /** Assignments: work is still accepted after the last moment, and marked as late. */
  acceptLate: z.boolean(),
  /** Assignments. The points of a quiz come from its questions. */
  maxPoints: pointsSchema,
  /** Quizzes. Null: no limit. */
  timeLimitMinutes: z.number().int().min(1).max(1440).nullable(),
  maxAttempts: z.number().int().min(1).max(20),
  shuffle: z.boolean(),
  /** Quizzes: when students see their result. */
  showResults: z.enum(['at_once', 'after_due']),
  /** Quizzes: the result includes the right answers. */
  showAnswers: z.boolean(),
};
export const assessmentUpdateSchema = z.object(settings).partial();
export type AssessmentUpdate = z.infer<typeof assessmentUpdateSchema>;

export const assessmentSummarySchema = z.object({
  id: z.uuid(),
  courseId: z.uuid(),
  courseTitle: z.string(),
  classId: z.uuid().nullable(),
  className: z.string().nullable(),
  kind: assessmentKindSchema,
  title: z.string(),
  published: z.boolean(),
  opensAt: z.iso.datetime().nullable(),
  dueAt: z.iso.datetime().nullable(),
  maxPoints: z.number(),
  /** Finished work that waits for a person to mark it. */
  toMark: z.number().int(),
});
export type AssessmentSummary = z.infer<typeof assessmentSummarySchema>;
export const assessmentListQuerySchema = z.object({
  courseId: z.uuid().optional(),
  classId: z.uuid().optional(),
  /** Only those with work to mark. */
  toMark: z.stringbool().default(false),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AssessmentListQuery = z.infer<typeof assessmentListQuerySchema>;
export const assessmentListSchema = z.object({
  items: z.array(assessmentSummarySchema),
  nextCursor: z.uuid().nullable(),
});
export type AssessmentList = z.infer<typeof assessmentListSchema>;

export const assessmentDetailSchema = z.object({
  ...assessmentSummarySchema.shape,
  ...settings,
  files: z.array(fileInfoSchema),
  questions: z.array(questionSchema),
  /** Someone has started, so questions can be corrected but not added or removed. */
  started: z.boolean(),
  /** I may use the question bank of the course. */
  canUseBank: z.boolean(),
});
export type AssessmentDetail = z.infer<typeof assessmentDetailSchema>;

// --- Answers ----------------------------------------------------------------------

/** An option, several options, true or false, or text. Null: no answer. */
export const answerValueSchema = z.union([
  z.string().max(20_000),
  z.array(z.string().max(20)).max(10),
  z.boolean(),
  z.null(),
]);
export type AnswerValue = z.infer<typeof answerValueSchema>;

export const workSchema = z.object({
  /** Only the answers that changed. */
  answers: z
    .array(
      z.object({
        questionId: z.uuid(),
        value: answerValueSchema,
        /** When it was given, in milliseconds on the server's clock. An older one never wins. */
        at: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      }),
    )
    .max(200)
    .default([]),
  /** Assignments: the text. */
  body: z.string().max(50_000).optional(),
});
export type Work = z.infer<typeof workSchema>;
/** The answer to a save. Time can end later than it did at the start. */
export const savedSchema = z.object({
  serverTime: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
});
export type Saved = z.infer<typeof savedSchema>;

/** `active`: the student is working on it. `submitted`: it waits for marking. */
export const submissionStatusSchema = z.enum(['active', 'submitted', 'marked']);
export type SubmissionStatus = z.infer<typeof submissionStatusSchema>;

/** A question as a student sees it. */
export const paperQuestionSchema = z.object({
  id: z.uuid(),
  kind: questionKindSchema,
  text: z.string(),
  points: z.number(),
  options: z.array(z.object({ id: z.string(), text: z.string() })),
  answer: answerValueSchema,
  /** Only once the result may be seen. */
  result: z
    .object({
      points: z.number().nullable(),
      feedback: z.string(),
      /** Only when the right answers are shown too. */
      solution: z.object({ correct: z.array(z.string()), explanation: z.string() }).nullable(),
    })
    .nullable(),
});
export type PaperQuestion = z.infer<typeof paperQuestionSchema>;

/** The work of one student. For the student, or for the person who marks it. */
export const submissionSchema = z.object({
  id: z.uuid(),
  assessmentId: z.uuid(),
  kind: assessmentKindSchema,
  title: z.string(),
  number: z.number().int(),
  status: submissionStatusSchema,
  startedAt: z.iso.datetime(),
  /** When time is up. */
  endsAt: z.iso.datetime().nullable(),
  submittedAt: z.iso.datetime().nullable(),
  late: z.boolean(),
  body: z.string(),
  files: z.array(fileInfoSchema),
  questions: z.array(paperQuestionSchema),
  /** Null: not marked, or not to be seen yet. */
  points: z.number().nullable(),
  maxPoints: z.number(),
  feedback: z.string(),
  /** The clock of the student's device can be wrong. */
  serverTime: z.iso.datetime(),
});
export type Submission = z.infer<typeof submissionSchema>;
export const reviewSchema = submissionSchema.extend({ student: personSchema });
export type Review = z.infer<typeof reviewSchema>;

/** In marks, null puts an answer back to not marked. */
export const marksSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.uuid(),
        points: pointsSchema.nullable(),
        feedback: z.string().trim().max(5000).default(''),
      }),
    )
    .max(200)
    .default([]),
  /** Assignments. */
  points: pointsSchema.optional(),
  feedback: z.string().trim().max(5000).optional(),
});
export type Marks = z.infer<typeof marksSchema>;
/** At most 30 days. */
export const extensionSchema = z.object({ minutes: z.number().int().min(1).max(43_200) });
export type Extension = z.infer<typeof extensionSchema>;

export const attemptSchema = z.object({
  id: z.uuid(),
  number: z.number().int(),
  status: submissionStatusSchema,
  submittedAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  late: z.boolean(),
  points: z.number().nullable(),
});
export type Attempt = z.infer<typeof attemptSchema>;
export const resultListSchema = z.object({
  items: z.array(personSchema.extend({ attempts: z.array(attemptSchema) })),
  nextCursor: z.uuid().nullable(),
});
export type ResultList = z.infer<typeof resultListSchema>;
export type StudentResult = ResultList['items'][number];

/** A course, or one class of it. */
export const gradesQuerySchema = z.object({
  courseId: z.uuid(),
  classId: z.uuid().optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type GradesQuery = z.infer<typeof gradesQuerySchema>;

/** Every student of a course with their best result in each assessment. */
export const gradebookSchema = z.object({
  assessments: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      className: z.string().nullable(),
      maxPoints: z.number(),
    }),
  ),
  items: z.array(personSchema.extend({ points: z.record(z.uuid(), z.number()) })),
  nextCursor: z.uuid().nullable(),
});
export type Gradebook = z.infer<typeof gradebookSchema>;

// --- For students and their parents -------------------------------------------------

/**
 * `upcoming`: not open yet. `open`: can be started. `active`: started. `submitted`: handed in, and
 * the result is not known yet. `marked`: the result is there. `missed`: closed without any work.
 */
export const taskStateSchema = z.enum([
  'upcoming',
  'open',
  'active',
  'submitted',
  'marked',
  'missed',
]);
export type TaskState = z.infer<typeof taskStateSchema>;
export const taskSchema = z.object({
  id: z.uuid(),
  kind: assessmentKindSchema,
  title: z.string(),
  courseId: z.uuid(),
  courseTitle: z.string(),
  className: z.string().nullable(),
  opensAt: z.iso.datetime().nullable(),
  dueAt: z.iso.datetime().nullable(),
  timeLimitMinutes: z.number().int().nullable(),
  state: taskStateSchema,
  /** The best result so far. */
  points: z.number().nullable(),
  maxPoints: z.number(),
});
export type Task = z.infer<typeof taskSchema>;
export const taskListQuerySchema = z.object({ courseId: z.uuid().optional() });
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;
export const taskListSchema = z.object({ items: z.array(taskSchema) });
export type TaskList = z.infer<typeof taskListSchema>;

export const taskDetailSchema = taskSchema.extend({
  body: z.string(),
  files: z.array(fileInfoSchema),
  questionCount: z.number().int(),
  acceptLate: z.boolean(),
  maxAttempts: z.number().int(),
  showResults: z.enum(['at_once', 'after_due']),
  attempts: z.array(attemptSchema),
  /** I can start now, or start once more. */
  canStart: z.boolean(),
  /**
   * When thousands start the same exam, each begins at a random moment in this time after it opens.
   * Zero for groups of an ordinary size.
   */
  startSpreadSeconds: z.number().int(),
  serverTime: z.iso.datetime(),
});
export type TaskDetail = z.infer<typeof taskDetailSchema>;

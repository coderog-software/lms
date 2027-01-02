import { z } from 'zod';
import { fileInfoSchema } from './courses.js';
import { GAP, isReservedName } from './formula.js';
import {
  DIFFICULTIES,
  GRADE_FROM,
  MAX_QUIZ_QUESTIONS,
  MAX_QUIZ_SECTIONS,
  QUESTION_KINDS,
  WATCH_KINDS,
} from './limits.js';

const titleSchema = z.string().trim().min(1).max(200);
const personSchema = z.object({ id: z.uuid(), displayName: z.string() });
/** Half points and quarter points are common. */
const pointsSchema = z.number().min(0).max(1000).multipleOf(0.25);
/** Partly right and wrong answers can give any fraction, also one below zero. */
const givenPointsSchema = z.number().min(-1000).max(1000).multipleOf(0.01);
const percentSchema = z.number().min(0).max(100).multipleOf(0.01);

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
const unique = (values: string[]) => new Set(values).size === values.length;
export const difficultySchema = z.enum(DIFFICULTIES);
export type Difficulty = z.infer<typeof difficultySchema>;
const pictureSchema = z.object({
  /** A file from `POST /courses/:id/pictures/files`. */
  fileId: z.uuid(),
  /** What it shows, for people who cannot see it. */
  alt: z.string().trim().max(500).default(''),
});
const questionBase = {
  text: z.string().trim().min(1).max(5000),
  points: pointsSchema.default(1),
  /** Shown together with the right answers. */
  explanation: z.string().trim().max(2000).default(''),
  topic: z.string().trim().max(100).default(''),
  difficulty: difficultySchema.default('medium'),
  picture: pictureSchema.nullable().default(null),
};
/** Points for the right part of an answer. Without it, only a completely right answer counts. */
const partial = z.boolean().default(false);
const shortText = z.string().trim().min(1).max(200);

const variableSchema = z
  .object({
    name: z
      .string()
      .regex(/^[a-z][a-z0-9]{0,9}$/)
      .refine((name) => !isReservedName(name), 'This name has a meaning in formulas'),
    min: z.number().min(-1e9).max(1e9),
    max: z.number().min(-1e9).max(1e9),
    step: z.number().min(1e-6).max(1e9),
  })
  .refine(({ min, max }) => min < max, 'The largest value must be above the smallest');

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
    /** Each wrong choice takes away what a right one gives. */
    partial,
  }),
  z.object({ ...questionBase, kind: z.literal('true_false'), correct: z.boolean() }),
  z.object({
    ...questionBase,
    kind: z.literal('short'),
    /** Any of these is right. Capitals and extra spaces do not matter. */
    accepted: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
  }),
  z.object({
    ...questionBase,
    kind: z.literal('numeric'),
    /** A number, or a formula with the variables, such as `a * b / 2`. */
    answer: z.string().trim().min(1).max(300),
    /** How far away an answer can be. */
    tolerance: z.number().min(0).max(1e9).default(0),
    toleranceIn: z.enum(['number', 'percent']).default('number'),
    /** Shown behind the answer. */
    unit: z.string().trim().max(30).default(''),
    /** Every attempt gets other values. The text shows them where it has `[a]`. */
    variables: z
      .array(variableSchema)
      .max(10)
      .refine((all) => unique(all.map(({ name }) => name)), 'Each name can be there once')
      .default([]),
  }),
  z.object({
    ...questionBase,
    kind: z.literal('matching'),
    pairs: z
      .array(
        z.object({
          id: z.string().max(20).optional(),
          left: shortText,
          /** Leave it out for a new one. */
          rightId: z.string().max(20).optional(),
          right: shortText,
        }),
      )
      .min(2)
      .max(20),
    /** More choices, which fit nowhere. */
    extras: z
      .array(z.object({ id: z.string().max(20).optional(), text: shortText }))
      .max(10)
      .default([]),
    partial,
  }),
  z.object({
    ...questionBase,
    kind: z.literal('ordering'),
    /** In the right order. */
    items: z
      .array(z.object({ id: z.string().max(20).optional(), text: shortText }))
      .min(2)
      .max(20)
      .refine((items) => unique(items.map(({ text }) => text)), 'Two are the same'),
    partial,
  }),
  z.object({
    ...questionBase,
    kind: z.literal('blanks'),
    /** With the answers in it: `The capital of France is [[Paris|paris city]].` */
    text: questionBase.text.refine((text) => {
      const gaps = [...text.matchAll(GAP)].map(([, inside]) => inside!.split('|'));
      return (
        gaps.length > 0 &&
        gaps.length <= 20 &&
        gaps.flat().every((answer) => answer.trim() !== '' && answer.length <= 200)
      );
    }, 'Write each gap as [[answer]]'),
    /** Students choose from the answers of all gaps and these, instead of typing. */
    fromList: z.boolean().default(false),
    extras: z.array(shortText).max(20).default([]),
    partial,
  }),
  /** A person marks this one. */
  z.object({ ...questionBase, kind: z.literal('essay') }),
]);
export type QuestionInput = z.infer<typeof questionInputSchema>;
/** With everything left out that has a default. */
export type NewQuestion = z.input<typeof questionInputSchema>;

export const questionSchema = z.object({
  id: z.uuid(),
  question: questionInputSchema,
  /** Null: in the bank, or in a quiz before its first section. */
  sectionId: z.uuid().nullable(),
  /** Everyone has the points of this question, whatever they answered. */
  cancelled: z.boolean(),
});
export type Question = z.infer<typeof questionSchema>;
export const questionListQuerySchema = z.object({
  search: z.string().trim().max(100).default(''),
  topic: z.string().trim().max(100).optional(),
  difficulty: difficultySchema.optional(),
  kind: questionKindSchema.optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type QuestionListQuery = z.infer<typeof questionListQuerySchema>;
export const questionListSchema = z.object({
  items: z.array(questionSchema),
  nextCursor: z.uuid().nullable(),
});
export type QuestionList = z.infer<typeof questionListSchema>;

export const topicListSchema = z.object({
  items: z.array(z.object({ topic: z.string(), total: z.number().int() })),
});
export type TopicList = z.infer<typeof topicListSchema>;
export const newQuestionsSchema = z.object({
  questions: z.array(questionInputSchema).min(1).max(100),
});
export type NewQuestions = z.infer<typeof newQuestionsSchema>;
export const newQuizQuestionsSchema = newQuestionsSchema.extend({
  sectionId: z.uuid().nullable().default(null),
});
export type NewQuizQuestions = z.infer<typeof newQuizQuestionsSchema>;

export const newQuizQuestionSchema = z.object({
  question: questionInputSchema,
  sectionId: z.uuid().nullable().default(null),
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
export const questionIdsSchema = z.object({
  questionIds: z.array(z.uuid()).min(1).max(MAX_QUIZ_QUESTIONS),
});
export type QuestionIds = z.infer<typeof questionIdsSchema>;
export const fromBankSchema = questionIdsSchema.extend({
  sectionId: z.uuid().nullable().default(null),
});
export type FromBank = z.infer<typeof fromBankSchema>;
export const questionPlaceSchema = z.object({ sectionId: z.uuid().nullable() });
export type QuestionPlace = z.infer<typeof questionPlaceSchema>;
export const cancelQuestionSchema = z.object({ cancelled: z.boolean() });
export type CancelQuestion = z.infer<typeof cancelQuestionSchema>;

/** A part of a quiz, with its own text and rules. */
export const sectionInputSchema = z
  .object({
    title: titleSchema,
    /** Instructions, or a text that the questions are about. */
    body: z.string().max(20_000).default(''),
    /** Each student gets this many of its questions, chosen at random. Null: all. */
    draw: z.number().int().min(1).max(MAX_QUIZ_QUESTIONS).nullable().default(null),
    /** Needed with `draw`: what each of its questions is worth. */
    pointsEach: pointsSchema.nullable().default(null),
    /** Null: as in the rest of the quiz. */
    penaltyPercent: percentSchema.nullable().default(null),
  })
  .refine(({ draw, pointsEach }) => (draw === null) === (pointsEach === null), {
    path: ['pointsEach'],
  });
export type SectionInput = z.infer<typeof sectionInputSchema>;
export const quizSectionSchema = z.object({ id: z.uuid(), ...sectionInputSchema.shape });
export type QuizSection = z.infer<typeof quizSectionSchema>;
export const sectionIdsSchema = z.object({
  sectionIds: z.array(z.uuid()).min(1).max(MAX_QUIZ_SECTIONS),
});
export type SectionIds = z.infer<typeof sectionIdsSchema>;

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
  /** In practice, students can check each answer at once. */
  mode: z.enum(['exam', 'practice']),
  /** Students need it to start. Empty: none. */
  accessCode: z.string().trim().max(50),
  oneAtATime: z.boolean(),
  /** Notes when students leave the page, copy or paste. They are told before they start. */
  watch: z.boolean(),
  /** Which attempt counts. */
  gradeFrom: z.enum(GRADE_FROM),
  passPercent: z.number().int().min(1).max(100).nullable(),
  /** What a wrong answer costs, in percent of the points of the question. */
  penaltyPercent: percentSchema,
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
  sections: z.array(quizSectionSchema),
  questions: z.array(questionSchema),
  /** Someone has started, so questions can be corrected but not added or removed. */
  started: z.boolean(),
  /** I may use the question bank of the course. */
  canUseBank: z.boolean(),
});
export type AssessmentDetail = z.infer<typeof assessmentDetailSchema>;

// --- Answers ----------------------------------------------------------------------

/**
 * An option, several options, true or false, or text. For an order all items, for pairs and gaps an
 * object with the answer to each of them. Null: no answer.
 */
export const answerValueSchema = z.union([
  z.string().max(20_000),
  z.array(z.string().max(20)).max(20),
  z
    .record(z.string().max(20), z.string().max(200))
    .refine((value) => Object.keys(value).length <= 20),
  z.boolean(),
  z.null(),
]);
export type AnswerValue = z.infer<typeof answerValueSchema>;

const givenAtSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const watchEventSchema = z.object({
  kind: z.enum(WATCH_KINDS),
  at: givenAtSchema,
  /** How long the student was away. */
  seconds: z.number().int().min(0).max(86_400).default(0),
});
export type WatchEvent = z.infer<typeof watchEventSchema>;
export const startSchema = z.object({ accessCode: z.string().trim().max(50).default('') });
export type Start = z.infer<typeof startSchema>;
/** Practice: my answer, which stays as it is from then on. */
export const checkAnswerSchema = z.object({ value: answerValueSchema });
export type CheckAnswer = z.infer<typeof checkAnswerSchema>;

export const workSchema = z.object({
  /** Only the answers that changed. */
  answers: z
    .array(
      z.object({
        questionId: z.uuid(),
        value: answerValueSchema,
        /** When it was given, in milliseconds on the server's clock. An older one never wins. */
        at: givenAtSchema,
      }),
    )
    .max(MAX_QUIZ_QUESTIONS)
    .default([]),
  /** Assignments: the text. */
  body: z.string().max(50_000).optional(),
  /** Quizzes that watch for it. */
  events: z.array(watchEventSchema).max(50).default([]),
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

const choiceSchema = z.object({ id: z.string(), text: z.string() });
/** A question as a student sees it. */
export const paperQuestionSchema = z.object({
  id: z.uuid(),
  sectionId: z.uuid().nullable(),
  kind: questionKindSchema,
  /** Gaps look like `[[1]]`, with their number. */
  text: z.string(),
  points: z.number(),
  /** What a wrong answer costs. */
  penalty: z.number(),
  picture: pictureSchema.nullable(),
  /** To choose from, to put in order, or the left side of pairs. */
  options: z.array(choiceSchema),
  /** The right side of pairs, or the words for gaps. */
  choices: z.array(choiceSchema),
  unit: z.string(),
  answer: answerValueSchema,
  /** Practice: the answer is final. */
  checked: z.boolean(),
  /** Only once the result may be seen. */
  result: z
    .object({
      points: z.number().nullable(),
      feedback: z.string(),
      /** Only when the right answers are shown too. */
      solution: z
        .object({
          correct: z.array(z.string()),
          /** For each pair or gap. */
          matches: z.record(z.string(), z.string()),
          explanation: z.string(),
        })
        .nullable(),
      cancelled: z.boolean(),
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
  mode: settings.mode,
  oneAtATime: z.boolean(),
  watch: z.boolean(),
  sections: z.array(z.object({ id: z.uuid(), title: z.string(), body: z.string() })),
  questions: z.array(paperQuestionSchema),
  /** Null: not marked, or not to be seen yet. */
  points: z.number().nullable(),
  maxPoints: z.number(),
  passPercent: z.number().nullable(),
  feedback: z.string(),
  /** The clock of the student's device can be wrong. */
  serverTime: z.iso.datetime(),
});
export type Submission = z.infer<typeof submissionSchema>;
export const reviewSchema = submissionSchema.extend({
  student: personSchema,
  events: z.array(watchEventSchema),
});
export type Review = z.infer<typeof reviewSchema>;

/** In marks, null puts an answer back to not marked. */
export const marksSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.uuid(),
        points: givenPointsSchema.nullable(),
        feedback: z.string().trim().max(5000).default(''),
      }),
    )
    .max(MAX_QUIZ_QUESTIONS)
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
/** Null: the same as for everyone. */
export const exceptionSchema = z.object({
  opensAt: z.iso.datetime().nullable().default(null),
  dueAt: z.iso.datetime().nullable().default(null),
  timeLimitMinutes: settings.timeLimitMinutes.default(null),
  maxAttempts: settings.maxAttempts.nullable().default(null),
});
export type Exception = z.infer<typeof exceptionSchema>;
/** What a teacher sees of an attempt, also while it runs. */
export const staffAttemptSchema = attemptSchema.extend({
  answered: z.number().int(),
  questions: z.number().int(),
  /** How often the student left the page. Null: nobody watched. */
  timesAway: z.number().int().nullable(),
});
export const resultListSchema = z.object({
  items: z.array(
    personSchema.extend({
      attempts: z.array(staffAttemptSchema),
      exception: exceptionSchema.nullable(),
    }),
  ),
  nextCursor: z.uuid().nullable(),
});
export type ResultList = z.infer<typeof resultListSchema>;
export type StudentResult = ResultList['items'][number];

/** All answers to one question, to mark them one after the other. */
export const questionAnswersQuerySchema = z.object({
  /** Only those that wait for marks. */
  toMark: z.stringbool().default(false),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type QuestionAnswersQuery = z.infer<typeof questionAnswersQuerySchema>;
export const questionAnswersSchema = z.object({
  items: z.array(z.object({ submissionId: z.uuid(), question: paperQuestionSchema })),
  nextCursor: z.uuid().nullable(),
});
export type QuestionAnswers = z.infer<typeof questionAnswersSchema>;

/** How a quiz went. Only the first attempt of each student counts, and only once it is marked. */
export const quizStatisticsSchema = z.object({
  attempts: z.number().int(),
  /** In percent of the points. Null without attempts. */
  average: z.number().nullable(),
  median: z.number().nullable(),
  lowest: z.number().nullable(),
  highest: z.number().nullable(),
  /** Percent of the students. Null without a pass mark. */
  passed: z.number().nullable(),
  /** Students with 0 to 9 percent, 10 to 19, and so on. The last one includes 100. */
  spread: z.array(z.number().int()).length(10),
  /** Cronbach's alpha. Null when students had different questions, or too few of them. */
  reliability: z.number().nullable(),
  questions: z.array(
    z.object({
      id: z.uuid(),
      text: z.string(),
      kind: questionKindSchema,
      cancelled: z.boolean(),
      /** Students who got this question. */
      given: z.number().int(),
      blank: z.number().int(),
      /** Average percent of its points. A low one means that it is difficult. */
      average: z.number().nullable(),
      /**
       * From -1 to 1: whether students who did well in the rest also did well here. Null with too
       * few students.
       */
      discrimination: z.number().nullable(),
      options: z.array(
        z.object({ text: z.string(), correct: z.boolean(), chosen: z.number().int() }),
      ),
    }),
  ),
});
export type QuizStatistics = z.infer<typeof quizStatisticsSchema>;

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
  mode: settings.mode,
  needsCode: z.boolean(),
  watch: z.boolean(),
  gradeFrom: settings.gradeFrom,
  passPercent: z.number().nullable(),
  /** Some wrong answers cost points. */
  hasPenalty: z.boolean(),
  serverTime: z.iso.datetime(),
});
export type TaskDetail = z.infer<typeof taskDetailSchema>;

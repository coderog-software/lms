import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  GRACE_SECONDS,
  MAX_SUBMISSION_FILES,
  type AnswerValue,
  type PaperQuestion,
  type Saved,
  type Start,
  type Submission,
  type Task,
  type TaskDetail,
  type TaskList,
  type TaskState,
  type Work,
} from '@coderog/contracts';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  answers,
  assessmentExceptions,
  assessments,
  classes,
  courses,
  enrollments,
  submissionEvents,
  submissions,
} from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { ClassAccess } from '../classes/index.js';
import { type FileRules, FileService } from '../files/index.js';
import { countAttempts } from '../identity/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import {
  AssessmentAccess,
  type AssessmentRow,
  exceptionOf,
  submissionNotFound,
  type SubmissionRow,
  withException,
} from './assessment-access.js';
import { canStart, endOf, hasClosed, hasOpened, inTime, isLate, showsResults } from './clock.js';
import {
  type AnswerRow,
  fitsQuestion,
  markAnswer,
  penaltyOf,
  type Shown,
  toPaperQuestion,
} from './marking.js';
import { draw, Papers, questionCount, questionsOf, toPaper } from './papers.js';

/**
 * Someone else is still working on it, or can still start it, so results that come at the end have to
 * wait.
 */
export const running = sql<boolean>`(${assessments.showResults} = 'after_due' AND (EXISTS (
  SELECT 1 FROM ${submissions} o WHERE o.assessment_id = ${assessments}.id AND o.status = 'active'
    AND o.ends_at > now() - ${GRACE_SECONDS} * interval '1 second')
  OR EXISTS (SELECT 1 FROM ${assessmentExceptions} x WHERE x.assessment_id = ${assessments}.id
    AND x.due_at > now() - ${GRACE_SECONDS} * interval '1 second')
  OR ${assessments.dueAt} > now()))`;
/** More would only fill the database. */
const MAX_EVENTS = 300;
const CODE_TRIES = { max: 10, minutes: 10 };
const MAX_TASKS = 200;
/** The load test shows that one small server can take this many while others save answers. */
const STARTS_PER_SECOND = 150;

/** Assignments and quizzes for the students who do them. */
@Injectable()
export class WorkService implements OnModuleInit, FileRules {
  readonly max = MAX_SUBMISSION_FILES;

  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AssessmentAccess) private readonly access: AssessmentAccess,
    @Inject(ClassAccess) private readonly classAccess: ClassAccess,
    @Inject(Papers) private readonly papers: Papers,
    @Inject(FileService) private readonly files: FileService,
  ) {}

  onModuleInit(): void {
    this.files.register('submission', this);
  }

  /** The student, and the people who mark it once it is handed in. */
  async read(tx: TenantTransaction, auth: Auth, id: string): Promise<void> {
    const [row] = await tx.select().from(submissions).where(eq(submissions.id, id));
    if (!row) throw submissionNotFound();
    if (row.userId === auth.userId) await this.access.forStudent(tx, auth, row.assessmentId);
    else if (row.status === 'active') throw submissionNotFound();
    else await this.access.forStaff(tx, auth, row.assessmentId);
  }

  async write(tx: TenantTransaction, auth: Auth, id: string): Promise<void> {
    const { work, rules } = await this.own(tx, auth, id, 'share');
    if (rules.kind !== 'assignment') throw submissionNotFound();
    refuseUnlessOpen(rules, work);
  }

  // --- Lists --------------------------------------------------------------------------

  /** My own, or those of a student whose guardian I am. */
  async tasks(
    auth: Auth,
    { studentId, courseId }: { studentId?: string; courseId?: string },
  ): Promise<TaskList> {
    return this.db.run(async (tx) => {
      const userId = await this.classAccess.student(tx, auth, studentId);
      await this.papers.settle(tx, eq(submissions.userId, userId));
      const rows = await tx
        .select({
          row: assessments,
          exception: assessmentExceptions,
          courseTitle: courses.title,
          className: classes.name,
          running,
        })
        .from(assessments)
        .innerJoin(courses, eq(courses.id, assessments.courseId))
        .leftJoin(classes, eq(classes.id, assessments.classId))
        .leftJoin(assessmentExceptions, exceptionOf(userId))
        .where(
          and(
            this.access.meantFor(userId),
            courseId ? eq(assessments.courseId, courseId) : undefined,
          ),
        )
        .orderBy(desc(assessments.id))
        .limit(MAX_TASKS);
      const work = rows.length
        ? await tx
            .select()
            .from(submissions)
            .where(
              and(
                eq(submissions.userId, userId),
                inArray(
                  submissions.assessmentId,
                  rows.map(({ row }) => row.id),
                ),
              ),
            )
            .orderBy(asc(submissions.number))
        : [];
      const now = new Date();
      const items = rows.map(({ exception, ...found }) =>
        toTask(
          { ...found, row: withException(found.row, exception) },
          work.filter((one) => one.assessmentId === found.row.id),
          now,
        ),
      );
      return { items: items.sort(byUrgency) };
    });
  }

  async task(auth: Auth, id: string): Promise<TaskDetail> {
    return this.db.run((tx) => this.detail(tx, auth, id));
  }

  // --- Doing it -----------------------------------------------------------------------

  /** Begins, or goes on with what I began, on this device or another one. */
  async start(auth: Auth, assessmentId: string, { accessCode }: Start): Promise<Submission> {
    await this.checkCode(auth, assessmentId, accessCode);
    return this.db.run(async (tx) => {
      const { row } = await this.access.forStudent(tx, auth, assessmentId);
      const work = await this.workOf(tx, auth.userId, row);
      const active = work.find(({ status }) => status === 'active');
      if (active) return this.toSubmission(tx, row, active, work);
      const now = new Date();
      if (!hasOpened(row, now)) {
        throw new ProblemException(409, 'not_open_yet', 'This has not opened yet');
      }
      if (hasClosed(row, now)) throw timeOver();
      if (!canStart(row, work, now)) {
        throw new ProblemException(409, 'no_attempts_left', 'You have handed this in already');
      }
      // Two clicks at the same time make one attempt.
      const [begun] = await tx
        .insert(submissions)
        .values({
          tenantId: currentTenant().id,
          assessmentId,
          userId: auth.userId,
          number: work.length + 1,
          startedAt: now,
          endsAt: row.kind === 'quiz' ? endOf(row, now) : null,
          questionIds: row.kind === 'quiz' ? draw(await this.papers.cached(tx, row), work) : null,
        })
        .onConflictDoNothing()
        .returning();
      const all = begun ? [...work, begun] : await this.workOf(tx, auth.userId, row);
      const mine = begun ?? all.find(({ status }) => status === 'active');
      if (!mine) throw notActive();
      return this.toSubmission(tx, row, mine, all, begun ? new Map() : undefined);
    });
  }

  /** In a transaction of its own, so that wrong tries are counted. Going on needs no code. */
  private async checkCode(auth: Auth, assessmentId: string, given: string): Promise<void> {
    const check = await this.db.run(async (tx) => {
      const { row } = await this.access.forStudent(tx, auth, assessmentId);
      if (row.accessCode === '' || !hasOpened(row, new Date())) return null;
      const [active] = await tx
        .select({ id: submissions.id })
        .from(submissions)
        .where(
          and(
            eq(submissions.assessmentId, assessmentId),
            eq(submissions.userId, auth.userId),
            eq(submissions.status, 'active'),
          ),
        );
      const same = (code: string) => code.normalize('NFKC').trim().toLowerCase();
      if (active || same(given) === same(row.accessCode)) return null;
      if (given === '') return () => undefined;
      const key = `exam-code:${assessmentId}:${auth.userId}`;
      return countAttempts(tx, [{ key, ...CODE_TRIES }], currentTenant().id);
    });
    if (!check) return;
    check();
    throw new ProblemException(403, 'wrong_access_code', 'This is not the code of the quiz');
  }

  async get(auth: Auth, id: string): Promise<Submission> {
    return this.db.run((tx) => this.show(tx, auth, id));
  }

  /**
   * Saves answers. During an exam this runs hundreds of times a second, so it does as little as
   * possible. A save that arrives twice or out of order does no harm.
   */
  async save(auth: Auth, id: string, { answers: given, body, events }: Work): Promise<Saved> {
    return this.db.run(async (tx) => {
      const { work, rules } = await this.own(tx, auth, id, given.length > 0 ? 'share' : 'update');
      refuseUnlessOpen(rules, work);
      if (rules.kind === 'assignment') {
        if (body !== undefined) {
          await tx.update(submissions).set({ body }).where(eq(submissions.id, id));
        }
      } else if (given.length > 0) {
        const paper = new Map(
          questionsOf(await this.papers.cached(tx, rules), work).map((one) => [one.id, one]),
        );
        const now = Date.now();
        const latest = new Map(
          [...given].sort((a, b) => a.at - b.at).map((a) => [a.questionId, a]),
        );
        const rows = [...latest.values()].map(({ questionId, value, at }) => {
          const question = paper.get(questionId);
          if (!question || !fitsQuestion(question, value)) {
            throw wrongKind();
          }
          return {
            tenantId: currentTenant().id,
            submissionId: id,
            questionId,
            value,
            // A clock that is ahead must not block answers from another device.
            givenAt: Math.min(at, now),
            points: markAnswer(question, value, id),
          };
        });
        await tx
          .insert(answers)
          .values(rows)
          .onConflictDoUpdate({
            target: [answers.tenantId, answers.submissionId, answers.questionId],
            set: {
              value: sql`excluded.value`,
              givenAt: sql`excluded.given_at`,
              points: sql`excluded.points`,
              markedBy: null,
              feedback: '',
            },
            setWhere: sql`${answers.givenAt} < excluded.given_at AND NOT ${answers.checked}`,
          });
      }
      if (rules.watch && rules.kind === 'quiz' && events.length > 0) {
        await this.keepEvents(tx, id, events);
      }
      return {
        serverTime: new Date().toISOString(),
        endsAt: work.endsAt?.toISOString() ?? null,
      };
    });
  }

  /** Practice: shows whether an answer is right. It stays as it is from then on. */
  async check(
    auth: Auth,
    id: string,
    questionId: string,
    value: AnswerValue,
  ): Promise<PaperQuestion> {
    return this.db.run(async (tx) => {
      const { work, rules } = await this.own(tx, auth, id, 'update');
      if (rules.kind !== 'quiz' || rules.mode !== 'practice') {
        throw new ProblemException(409, 'not_practice', 'Answers are only shown at the end');
      }
      refuseUnlessOpen(rules, work);
      const question = questionsOf(await this.papers.cached(tx, rules), work).find(
        (one) => one.id === questionId,
      );
      if (!question || !fitsQuestion(question, value)) throw wrongKind();
      const row = {
        value,
        givenAt: Date.now(),
        points: markAnswer(question, value, id),
        checked: true,
      };
      await tx
        .insert(answers)
        .values({ tenantId: currentTenant().id, submissionId: id, questionId, ...row })
        .onConflictDoUpdate({
          target: [answers.tenantId, answers.submissionId, answers.questionId],
          set: { ...row, markedBy: null, feedback: '' },
          // The first check counts, also when the button is pressed twice.
          setWhere: sql`NOT ${answers.checked}`,
        });
      return toPaperQuestion(question, (await answersOf(tx, id)).get(questionId), {
        seed: id,
        shuffle: rules.shuffle,
        show: 'solutions',
      });
    });
  }

  private async keepEvents(
    tx: TenantTransaction,
    id: string,
    events: Work['events'],
  ): Promise<void> {
    const [found] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(submissionEvents)
      .where(eq(submissionEvents.submissionId, id));
    if (found!.total >= MAX_EVENTS) return;
    await tx
      .insert(submissionEvents)
      .values(
        events.map(({ at, kind, seconds }) => ({
          tenantId: currentTenant().id,
          submissionId: id,
          at: Math.min(at, Date.now()),
          kind,
          seconds,
        })),
      )
      // The answer to the first try may have been lost.
      .onConflictDoNothing();
  }

  /** Doing it twice is not an error: the answer to the first time may have been lost. */
  async handIn(auth: Auth, id: string): Promise<Submission> {
    return this.db.run(async (tx) => {
      const { work, rules } = await this.own(tx, auth, id, 'update');
      if (work.status === 'active') {
        if (rules.kind === 'quiz') {
          await this.papers.total(tx, [id]);
        } else {
          refuseUnlessOpen(rules, work);
          const files = await this.files.list(tx, 'submission', id);
          if (work.body.trim() === '' && files.length === 0) {
            throw new ProblemException(422, 'work_empty', 'Write something or add a file first');
          }
          await tx
            .update(submissions)
            .set({ status: 'submitted', submittedAt: new Date() })
            .where(eq(submissions.id, id));
        }
        await this.papers.announce(tx, [{ ...work, studentId: work.userId }]);
      }
      return this.show(tx, auth, id);
    });
  }

  /** An assignment can be taken back until it closes or someone marks it. */
  async takeBack(auth: Auth, id: string): Promise<Submission> {
    return this.db.run(async (tx) => {
      const { work, rules } = await this.own(tx, auth, id, 'update');
      if (rules.kind !== 'assignment' || work.status !== 'submitted') throw notActive();
      if (!inTime(rules, work, new Date())) throw timeOver();
      await tx
        .update(submissions)
        .set({ status: 'active', submittedAt: null })
        .where(eq(submissions.id, id));
      return this.show(tx, auth, id);
    });
  }

  // --- Helpers ------------------------------------------------------------------------

  /**
   * My own work, locked. The rules are read behind the lock, so that answers which waited for a
   * correction of the quiz are marked with the new solution.
   */
  private async own(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    lock: 'share' | 'update',
  ): Promise<{ work: SubmissionRow; rules: AssessmentRow }> {
    const [work] = await tx
      .select()
      .from(submissions)
      .where(and(eq(submissions.id, id), eq(submissions.userId, auth.userId)))
      .for(lock);
    if (!work) throw submissionNotFound();
    const [found] = await tx
      .select({ rules: assessments, exception: assessmentExceptions })
      .from(assessments)
      .leftJoin(assessmentExceptions, exceptionOf(auth.userId))
      .where(eq(assessments.id, work.assessmentId));
    return { work, rules: withException(found!.rules, found!.exception) };
  }

  /** All attempts of one student. An attempt whose time is over is handed in first. */
  private async workOf(
    tx: TenantTransaction,
    userId: string,
    row: AssessmentRow,
  ): Promise<SubmissionRow[]> {
    const read = () =>
      tx
        .select()
        .from(submissions)
        .where(and(eq(submissions.assessmentId, row.id), eq(submissions.userId, userId)))
        .orderBy(asc(submissions.number));
    const work = await read();
    const over = work.find((one) => one.status === 'active' && !inTime(row, one, new Date()));
    if (!over || row.kind !== 'quiz') return work;
    await this.papers.settle(tx, eq(submissions.id, over.id));
    return read();
  }

  private async detail(tx: TenantTransaction, auth: Auth, id: string): Promise<TaskDetail> {
    const found = await this.access.forStudent(tx, auth, id);
    const { row } = found;
    const work = await this.workOf(tx, auth.userId, row);
    const now = new Date();
    const isRunning = await this.isRunning(tx, row);
    const visible = showsResults(row, isRunning, now);
    const open = hasOpened(row, now);
    const paper =
      row.kind === 'quiz' ? await this.papers.cached(tx, row) : { sections: [], questions: [] };
    return {
      ...toTask({ ...found, running: isRunning }, work, now),
      // What an exam is about stays unknown until it opens.
      body: open ? row.body : '',
      files: open ? await this.files.list(tx, 'assessment', id) : [],
      questionCount: questionCount(paper),
      mode: row.mode,
      needsCode: row.accessCode !== '',
      watch: row.watch,
      gradeFrom: row.gradeFrom,
      passPercent: row.passPercent,
      hasPenalty: paper.questions.some((question) => penaltyOf(question) > 0),
      acceptLate: row.acceptLate,
      maxAttempts: row.kind === 'quiz' ? row.maxAttempts : 1,
      showResults: row.showResults,
      attempts: work.map((one) => toAttempt(row, one, visible)),
      canStart: canStart(row, work, now),
      startSpreadSeconds: await this.startSpread(tx, row, now),
      serverTime: now.toISOString(),
    };
  }

  private async show(tx: TenantTransaction, auth: Auth, id: string): Promise<Submission> {
    const [mine] = await tx
      .select({ assessmentId: submissions.assessmentId })
      .from(submissions)
      .where(and(eq(submissions.id, id), eq(submissions.userId, auth.userId)));
    if (!mine) throw submissionNotFound();
    const { row } = await this.access.forStudent(tx, auth, mine.assessmentId);
    const work = await this.workOf(tx, auth.userId, row);
    return this.toSubmission(
      tx,
      row,
      work.find((one) => one.id === id)!,
      work,
    );
  }

  /** `work`: all of this student. `given`: when the answers are known already. */
  private async toSubmission(
    tx: TenantTransaction,
    row: AssessmentRow,
    one: SubmissionRow,
    work: SubmissionRow[],
    given?: Map<string, AnswerRow>,
  ): Promise<Submission> {
    const { id } = one;
    const now = new Date();
    const visible =
      one.status !== 'active' && showsResults(row, await this.isRunning(tx, row), now);
    // The right answers wait until I cannot try again.
    const solutions = visible && row.showAnswers && !canStart(row, work, now) && !isBusy(work);
    const paper =
      row.kind === 'quiz' && (one.status === 'active' || visible)
        ? await this.papers.cached(tx, row)
        : null;
    // In practice, each answer that was checked shows its solution at once.
    const show = (answer: AnswerRow | undefined): Shown =>
      solutions || answer?.checked ? 'solutions' : visible ? 'points' : 'nothing';
    return {
      ...toSubmission(row, one, visible, now),
      files: row.kind === 'assignment' ? await this.files.list(tx, 'submission', id) : [],
      sections: (paper?.sections ?? []).map(({ id, title, body }) => ({ id, title, body })),
      questions: paper
        ? toPaper(paper, one, given ?? (await answersOf(tx, id)), { shuffle: row.shuffle, show })
        : [],
    };
  }

  /** Only exams with an opening moment make everyone start together. */
  private async startSpread(tx: TenantTransaction, row: AssessmentRow, now: Date): Promise<number> {
    if (!row.opensAt || Math.abs(row.opensAt.getTime() - now.getTime()) > 3_600_000) return 0;
    const [students] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(enrollments)
      .where(and(eq(enrollments.courseId, row.courseId), eq(enrollments.status, 'active')));
    return Math.min(60, Math.floor(students!.total / STARTS_PER_SECOND));
  }

  private async isRunning(tx: TenantTransaction, row: AssessmentRow): Promise<boolean> {
    if (row.showResults === 'at_once') return false;
    const [found] = await tx
      .select({ running })
      .from(assessments)
      .where(eq(assessments.id, row.id));
    return found!.running;
  }
}

const isBusy = (work: SubmissionRow[]) => work.some(({ status }) => status === 'active');

export async function answersOf(tx: TenantTransaction, submissionId: string) {
  const rows = await tx.select().from(answers).where(eq(answers.submissionId, submissionId));
  return new Map(rows.map((row) => [row.questionId, row]));
}

/** `visible`: whoever asks may see the result. */
export function toSubmission(row: AssessmentRow, one: SubmissionRow, visible: boolean, now: Date) {
  const marked = visible && one.status === 'marked';
  return {
    ...toAttempt(row, one, visible),
    assessmentId: row.id,
    kind: row.kind,
    title: row.title,
    startedAt: one.startedAt.toISOString(),
    body: one.body,
    maxPoints: row.maxPoints,
    mode: row.mode,
    oneAtATime: row.oneAtATime,
    watch: row.watch && row.kind === 'quiz',
    passPercent: row.passPercent,
    feedback: marked ? one.feedback : '',
    serverTime: now.toISOString(),
  };
}

export function toAttempt(row: AssessmentRow, one: SubmissionRow, visible: boolean) {
  const hidden = one.status === 'marked' && !visible;
  return {
    id: one.id,
    number: one.number,
    status: hidden ? ('submitted' as const) : one.status,
    submittedAt: one.submittedAt?.toISOString() ?? null,
    endsAt: one.endsAt?.toISOString() ?? null,
    late: isLate(row, one),
    points: one.status === 'marked' && visible ? one.points : null,
  };
}

/** The result that counts. `points`: of the marked attempts, the first one first. */
function resultFrom(which: AssessmentRow['gradeFrom'], points: number[]): number | null {
  if (points.length === 0) return null;
  switch (which) {
    case 'best':
      return Math.max(...points);
    case 'first':
      return points[0]!;
    case 'last':
      return points.at(-1)!;
    case 'average':
      return Math.round((points.reduce((sum, one) => sum + one, 0) / points.length) * 100) / 100;
  }
}

function toTask(
  found: { row: AssessmentRow; courseTitle: string; className: string | null; running: boolean },
  work: SubmissionRow[],
  now: Date,
): Task {
  const { row, courseTitle, className } = found;
  const visible = showsResults(row, found.running, now);
  const points = visible
    ? work.flatMap((one) => (one.status === 'marked' && one.points !== null ? [one.points] : []))
    : [];
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    courseId: row.courseId,
    courseTitle,
    className,
    opensAt: row.opensAt?.toISOString() ?? null,
    dueAt: row.dueAt?.toISOString() ?? null,
    timeLimitMinutes: row.kind === 'quiz' ? row.timeLimitMinutes : null,
    state: stateOf(row, work, points.length === work.length, now),
    points: resultFrom(row.gradeFrom, points),
    maxPoints: row.maxPoints,
  };
}

function stateOf(row: AssessmentRow, work: SubmissionRow[], known: boolean, now: Date): TaskState {
  const active = work.find(({ status }) => status === 'active');
  if (active) return inTime(row, active, now) ? 'active' : 'missed';
  if (work.length > 0) return known ? 'marked' : 'submitted';
  if (!hasOpened(row, now)) return 'upcoming';
  return hasClosed(row, now) ? 'missed' : 'open';
}

/** What can still be done comes first, and of that the most urgent. */
function byUrgency(a: Task, b: Task): number {
  const todo = ({ state }: Task) => ['active', 'open', 'upcoming'].includes(state);
  if (todo(a) !== todo(b)) return todo(a) ? -1 : 1;
  const due = ({ dueAt }: Task) => (dueAt ? Date.parse(dueAt) : Infinity);
  if (due(a) === due(b)) return 0;
  return todo(a) ? due(a) - due(b) : due(b) - due(a);
}

function refuseUnlessOpen(rules: AssessmentRow, work: SubmissionRow): void {
  if (work.status !== 'active') throw notActive();
  if (!inTime(rules, work, new Date())) throw timeOver();
}

const wrongKind = () =>
  new ProblemException(422, 'wrong_answer_kind', 'This is not an answer to it');
const timeOver = () => new ProblemException(409, 'time_over', 'The time for this is over');
const notActive = () =>
  new ProblemException(409, 'handed_in_already', 'This has been handed in already');

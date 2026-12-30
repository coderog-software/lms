import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { MAX_EXPORT_ROWS } from '@coderog/contracts';
import type {
  Attempt,
  Exception,
  Extension,
  Gradebook,
  GradesExport,
  GradesQuery,
  Marks,
  QuestionAnswers,
  QuestionAnswersQuery,
  CourseListQuery,
  ResultList,
  Review,
} from '@coderog/contracts';
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import {
  answers,
  assessmentExceptions,
  assessments,
  classes,
  classStudents,
  courses,
  enrollments,
  submissionEvents,
  submissions,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import type { CsvRow } from '../../http/csv.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { matchesPerson } from '../courses/index.js';
import { Events } from '../events/index.js';
import { FileService } from '../files/index.js';
import { type Composer, Messages } from '../messages/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import {
  AssessmentAccess,
  type AssessmentRow,
  type ExceptionRow,
  exceptionOf,
  submissionNotFound,
  type SubmissionRow,
  withException,
} from './assessment-access.js';
import { showsResults } from './clock.js';
import { moveEnds, tooManyPoints } from './assessments.service.js';
import { gradeOf } from './grade.js';
import { markAnswer, toPaperQuestion } from './marking.js';
import { Papers, questionCount, questionsOf, toPaper } from './papers.js';
import { answersOf, running, toAttempt, toSubmission } from './work.service.js';

/** Marking and grades, for the people who run an assignment or a quiz. */
@Injectable()
export class ResultsService implements OnModuleInit {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AssessmentAccess) private readonly access: AssessmentAccess,
    @Inject(Papers) private readonly papers: Papers,
    @Inject(FileService) private readonly files: FileService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(Events) private readonly events: Events,
  ) {}

  onModuleInit(): void {
    this.messages.register('result', this.compose);
  }

  /** Tells the student and the guardians, if they may see the result by now. */
  private readonly compose: Composer = async (tx, ids) => {
    const rows = await tx
      .select({
        id: submissions.id,
        studentId: users.id,
        student: users.displayName,
        rules: assessments,
        exception: assessmentExceptions,
        running,
        course: courses.title,
      })
      .from(submissions)
      .innerJoin(assessments, eq(assessments.id, submissions.assessmentId))
      .innerJoin(courses, eq(courses.id, assessments.courseId))
      .innerJoin(users, eq(users.id, submissions.userId))
      .leftJoin(assessmentExceptions, exceptionOf(sql`${submissions.userId}`))
      .where(and(inArray(submissions.id, ids), eq(submissions.status, 'marked')));
    const ready = rows.filter(
      ({ rules, exception, running }) =>
        rules.published && showsResults(withException(rules, exception), running, new Date()),
    );
    const family = await this.messages.families(
      tx,
      ready.map(({ studentId }) => studentId),
    );
    return {
      notes: ready.flatMap((row) =>
        family(row.studentId).map((userId) => ({
          about: row.id,
          userId,
          path: userId === row.studentId ? `/tasks/${row.rules.id}` : `/children/${row.studentId}`,
          values: () => ({ student: row.student, title: row.rules.title, course: row.course }),
        })),
      ),
    };
  };

  /** Everyone it is meant for, also those who did nothing, and those who left after starting. */
  async results(
    auth: Auth,
    id: string,
    { search, cursor, limit }: CourseListQuery,
  ): Promise<ResultList> {
    return this.db.run(async (tx) => {
      const row = await this.access.forStaff(tx, auth, id);
      await this.papers.settle(tx, eq(submissions.assessmentId, id));
      const people = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(
          and(
            or(
              studentsOf(row),
              sql`EXISTS (SELECT 1 FROM ${submissions} WHERE ${submissions.assessmentId} = ${id}
                AND ${submissions.userId} = ${users}.id)`,
            ),
            matchesPerson(search),
            cursor ? lt(users.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(users.id))
        .limit(limit + 1);
      const page = people.slice(0, limit);
      const work = page.length
        ? await tx
            .select()
            .from(submissions)
            .where(
              and(
                eq(submissions.assessmentId, id),
                inArray(
                  submissions.userId,
                  page.map((person) => person.id),
                ),
              ),
            )
            .orderBy(asc(submissions.number))
        : [];
      const exceptions = page.length
        ? await tx
            .select()
            .from(assessmentExceptions)
            .where(
              and(
                eq(assessmentExceptions.assessmentId, id),
                inArray(
                  assessmentExceptions.userId,
                  page.map((person) => person.id),
                ),
              ),
            )
        : [];
      const exceptionFor = new Map(exceptions.map((one) => [one.userId, one]));
      const progress = await this.progress(tx, row, work);
      return {
        items: page.map((person) => {
          const exception = exceptionFor.get(person.id) ?? null;
          return {
            ...person,
            exception: exception && toException(exception),
            attempts: work
              .filter(({ userId }) => userId === person.id)
              .map((one) => ({
                ...toAttempt(withException(row, exception), one, true),
                ...progress(one.id),
              })),
          };
        }),
        nextCursor: people.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  /** How far each attempt is, and how often the student left the page. */
  private async progress(tx: TenantTransaction, row: AssessmentRow, work: SubmissionRow[]) {
    const ids = work.map(({ id }) => id);
    const quiz = row.kind === 'quiz' && ids.length > 0;
    const questions = quiz ? questionCount(await this.papers.cached(tx, row)) : 0;
    const count = sql<number>`count(*)::int`;
    const answered = quiz
      ? await tx
          .select({ id: answers.submissionId, total: count })
          .from(answers)
          .where(
            and(
              inArray(answers.submissionId, ids),
              // Nothing, and what is left of an answer that was taken back.
              sql`${answers.value} IS NOT NULL
                AND ${answers.value} NOT IN ('null', '""', '[]', '{}')`,
            ),
          )
          .groupBy(answers.submissionId)
      : [];
    const away =
      quiz && row.watch
        ? await tx
            .select({ id: submissionEvents.submissionId, total: count })
            .from(submissionEvents)
            .where(
              and(inArray(submissionEvents.submissionId, ids), eq(submissionEvents.kind, 'left')),
            )
            .groupBy(submissionEvents.submissionId)
        : [];
    const answeredIn = new Map(answered.map(({ id, total }) => [id, total]));
    const awayIn = new Map(away.map(({ id, total }) => [id, total]));
    return (id: string) => ({
      answered: answeredIn.get(id) ?? 0,
      questions,
      timesAway: row.watch ? (awayIn.get(id) ?? 0) : null,
    });
  }

  // --- Rules for one student ------------------------------------------------------------

  /** Null: from now on, the same rules as for everyone. */
  async setException(
    auth: Auth,
    id: string,
    userId: string,
    input: Exception | null,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const row = await this.access.forStaff(tx, auth, id, 'update');
      const [student] = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(and(eq(users.id, userId), studentsOf(row)));
      if (!student) throw new ProblemException(404, 'user_not_found', 'This person does not exist');
      if (input && Object.values(input).some((value) => value !== null)) {
        const values = {
          ...input,
          opensAt: input.opensAt ? new Date(input.opensAt) : null,
          dueAt: input.dueAt ? new Date(input.dueAt) : null,
        };
        const key = { tenantId: currentTenant().id, assessmentId: id, userId };
        const { opensAt, dueAt } = withException(row, { ...key, ...values });
        if (opensAt && dueAt && opensAt >= dueAt) {
          throw new ProblemException(422, 'closes_before_opening', 'It must close after it opens');
        }
        await tx
          .insert(assessmentExceptions)
          .values({ ...key, ...values })
          .onConflictDoUpdate({
            target: [
              assessmentExceptions.tenantId,
              assessmentExceptions.assessmentId,
              assessmentExceptions.userId,
            ],
            set: values,
          });
      } else {
        await tx
          .delete(assessmentExceptions)
          .where(
            and(eq(assessmentExceptions.assessmentId, id), eq(assessmentExceptions.userId, userId)),
          );
      }
      await moveEnds(tx, id);
      await this.record(tx, auth, client, 'assessment.exception', row, { student }, { ...input });
    });
  }

  // --- Marking --------------------------------------------------------------------------

  /** All answers to one question that were handed in. Names are left out, so that marks are fair. */
  async answersTo(
    auth: Auth,
    id: string,
    questionId: string,
    { toMark, cursor, limit }: QuestionAnswersQuery,
  ): Promise<QuestionAnswers> {
    return this.db.run(async (tx) => {
      const row = await this.access.forStaff(tx, auth, id);
      await this.papers.settle(tx, eq(submissions.assessmentId, id));
      const question = (await this.papers.read(tx, id)).questions.find(
        (one) => one.id === questionId,
      );
      if (!question) {
        throw new ProblemException(404, 'question_not_found', 'This question does not exist');
      }
      const rows = await tx
        .select({ answer: answers })
        .from(answers)
        .innerJoin(submissions, eq(submissions.id, answers.submissionId))
        .where(
          and(
            eq(answers.questionId, questionId),
            eq(submissions.assessmentId, id),
            sql`${submissions.status} <> 'active'`,
            toMark ? isNull(answers.points) : undefined,
            cursor ? lt(answers.submissionId, cursor) : undefined,
          ),
        )
        .orderBy(desc(answers.submissionId))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        items: page.map(({ answer }) => ({
          submissionId: answer.submissionId,
          question: toPaperQuestion(question, answer, {
            seed: answer.submissionId,
            shuffle: row.shuffle,
            show: 'solutions',
          }),
        })),
        nextCursor: rows.length > limit ? (page.at(-1)?.answer.submissionId ?? null) : null,
      };
    });
  }

  async review(auth: Auth, id: string): Promise<Review> {
    return this.db.run(async (tx) => {
      const { row, one } = await this.find(tx, auth, id);
      return this.show(tx, row, one);
    });
  }

  async mark(auth: Auth, id: string, input: Marks, client: ClientInfo): Promise<Review> {
    return this.db.run(async (tx) => {
      const { row, one } = await this.find(tx, auth, id, true);
      const { feedback, points } = input;
      if (row.kind === 'quiz') {
        await this.markAnswers(tx, auth, row, one, input.answers);
        await tx
          .update(submissions)
          .set({ ...(feedback !== undefined && { feedback }), markedBy: auth.userId })
          .where(eq(submissions.id, id));
        await this.papers.total(tx, [id]);
      } else {
        if (points !== undefined && points > row.maxPoints) throw tooManyPoints();
        await tx
          .update(submissions)
          .set({
            ...(feedback !== undefined && { feedback }),
            // Feedback without points is a draft, which the student does not see yet.
            ...(points !== undefined && {
              points,
              status: 'marked' as const,
              markedBy: auth.userId,
              markedAt: new Date(),
            }),
          })
          .where(eq(submissions.id, id));
      }
      const [now] = await tx.select().from(submissions).where(eq(submissions.id, id));
      const review = await this.show(tx, row, now!);
      if (now!.status === 'marked') {
        // Some minutes to correct a slip. Some results also wait until the work is due.
        const wait = row.showResults === 'after_due' && row.dueAt ? row.dueAt.getTime() : 0;
        const seconds = Math.max(0, (wait - Date.now()) / 1000) + RESULT_AFTER_SECONDS;
        await this.messages.notify(tx, 'result', [id], seconds);
        await this.events.emit(tx, 'submission.marked', [
          { submissionId: id, assessmentId: row.id, studentId: now!.userId },
        ]);
      }
      await this.record(tx, auth, client, 'submission.marked', row, review, {
        points: review.points,
      });
      return review;
    });
  }

  /** More time for one student. Work that was handed in goes back to the student. */
  async extend(
    auth: Auth,
    id: string,
    { minutes }: Extension,
    client: ClientInfo,
  ): Promise<Attempt> {
    return this.db.run(async (tx) => {
      const { row, one } = await this.find(tx, auth, id, true, true);
      if (one.status === 'active' && row.kind === 'quiz' && !one.endsAt) {
        throw new ProblemException(409, 'no_time_limit', 'There is no time limit to extend');
      }
      const [other] = await tx
        .select({ id: submissions.id })
        .from(submissions)
        .where(
          and(
            eq(submissions.assessmentId, row.id),
            eq(submissions.userId, one.userId),
            eq(submissions.status, 'active'),
            sql`${submissions.id} <> ${id}`,
          ),
        );
      if (other) {
        throw new ProblemException(409, 'attempt_active', 'The student is on another attempt');
      }
      // Time that is left is kept.
      const left = [Date.now()];
      if (one.status === 'active') {
        left.push(one.endsAt?.getTime() ?? 0);
        if (row.kind === 'assignment') left.push(row.dueAt?.getTime() ?? 0);
      }
      const [now] = await tx
        .update(submissions)
        .set({
          status: 'active',
          submittedAt: null,
          points: null,
          markedAt: null,
          markedBy: null,
          endsAt: new Date(Math.max(...left) + minutes * 60_000),
        })
        .where(eq(submissions.id, id))
        .returning();
      const student = await personOf(tx, one.userId);
      await this.record(tx, auth, client, 'submission.extended', row, { student }, { minutes });
      return toAttempt(row, now!, true);
    });
  }

  /** The students of a course or a class, with their best result in everything that is published. */
  async grades(auth: Auth, { courseId, cursor, limit, ...query }: GradesQuery): Promise<Gradebook> {
    const classId = query.classId ?? null;
    return this.db.run(async (tx) => {
      await this.access.place(tx, auth, { courseId, classId });
      // A teacher of one class sees what belongs to that class.
      const all = await this.access.editsCourse(tx, auth, courseId);
      const columns = await tx
        .select({
          id: assessments.id,
          title: assessments.title,
          className: classes.name,
          maxPoints: assessments.maxPoints,
        })
        .from(assessments)
        .leftJoin(classes, eq(classes.id, assessments.classId))
        .where(
          and(
            eq(assessments.courseId, courseId),
            assessments.published,
            classId
              ? or(eq(assessments.classId, classId), all ? isNull(assessments.classId) : undefined)
              : undefined,
          ),
        )
        .orderBy(asc(assessments.id))
        .limit(MAX_COLUMNS);
      const ids = columns.map(({ id }) => id);
      if (ids.length > 0) await this.papers.settle(tx, inArray(submissions.assessmentId, ids));
      const people = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(and(studentsOf({ courseId, classId }), cursor ? lt(users.id, cursor) : undefined))
        .orderBy(desc(users.id))
        .limit(limit + 1);
      const page = people.slice(0, limit);
      const best =
        page.length && ids.length
          ? await tx
              .select({
                userId: submissions.userId,
                assessmentId: submissions.assessmentId,
                points: gradeOf,
              })
              .from(submissions)
              .innerJoin(assessments, eq(assessments.id, submissions.assessmentId))
              .where(
                and(
                  inArray(submissions.assessmentId, ids),
                  inArray(
                    submissions.userId,
                    page.map(({ id }) => id),
                  ),
                  eq(submissions.status, 'marked'),
                ),
              )
              .groupBy(submissions.userId, submissions.assessmentId, assessments.gradeFrom)
          : [];
      return {
        assessments: columns,
        items: page.map((person) => ({
          ...person,
          points: Object.fromEntries(
            best
              .filter(({ userId }) => userId === person.id)
              .map(({ assessmentId, points }) => [assessmentId, points]),
          ),
        })),
        nextCursor: people.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  /** All grades of a course or a class: one line for each student, one column for each work. */
  async export(auth: Auth, query: GradesExport, client: ClientInfo): Promise<CsvRow[]> {
    return this.db.run(async (tx) => {
      const rows: CsvRow[] = [];
      let cursor: string | undefined;
      let columns: Gradebook['assessments'];
      do {
        const page = await this.grades(auth, { ...query, cursor, limit: 100 });
        columns = page.assessments;
        for (const { displayName, points } of page.items) {
          rows.push([displayName, ...columns.map(({ id }) => points[id] ?? null)]);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor && rows.length <= MAX_EXPORT_ROWS);
      const [course] = await tx
        .select({ title: courses.title })
        .from(courses)
        .where(eq(courses.id, query.courseId));
      await this.audit.recordExport(tx, client, auth, 'grades', course!.title, rows.length);
      return [
        [
          'Student',
          ...columns.map(({ title, className }) => [title, className].filter(Boolean).join(' · ')),
        ],
        ['Out of', ...columns.map(({ maxPoints }) => maxPoints)],
        ...rows,
      ];
    });
  }

  // --- Helpers ------------------------------------------------------------------------

  private async find(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    lock = false,
    evenActive = false,
  ): Promise<{ row: AssessmentRow; one: SubmissionRow }> {
    const [place] = await tx
      .select({ assessmentId: submissions.assessmentId })
      .from(submissions)
      .where(eq(submissions.id, id));
    if (!place) throw submissionNotFound();
    let row: AssessmentRow;
    try {
      // Questions must not change while someone marks them.
      row = await this.access.forStaff(
        tx,
        auth,
        place.assessmentId,
        lock ? 'key share' : undefined,
      );
    } catch (error) {
      if (error instanceof ProblemException && error.getStatus() === 404)
        throw submissionNotFound();
      throw error;
    }
    if (row.kind === 'quiz') await this.papers.settle(tx, eq(submissions.id, id));
    const query = tx.select().from(submissions).where(eq(submissions.id, id));
    const [one] = await (lock ? query.for('update') : query);
    if (!one) throw submissionNotFound();
    if (one.status === 'active' && !evenActive) {
      throw new ProblemException(409, 'not_handed_in', 'The student is still working on it');
    }
    const [exception] = await tx
      .select()
      .from(assessmentExceptions)
      .where(
        and(
          eq(assessmentExceptions.assessmentId, row.id),
          eq(assessmentExceptions.userId, one.userId),
        ),
      );
    return { row: withException(row, exception ?? null), one };
  }

  private async markAnswers(
    tx: TenantTransaction,
    auth: Auth,
    row: AssessmentRow,
    one: SubmissionRow,
    given: Marks['answers'],
  ): Promise<void> {
    if (given.length === 0) return;
    const paper = new Map(
      questionsOf(await this.papers.read(tx, row.id), one).map((question) => [
        question.id,
        question,
      ]),
    );
    const before = await answersOf(tx, one.id);
    const rows = new Map(
      given.map(({ questionId, points, feedback }) => {
        const question = paper.get(questionId);
        if (!question) {
          throw new ProblemException(422, 'question_not_found', 'This question does not exist');
        }
        if (points !== null && Math.abs(points) > question.points) throw tooManyPoints();
        const value = before.get(questionId)?.value ?? null;
        return [
          questionId,
          {
            tenantId: currentTenant().id,
            submissionId: one.id,
            questionId,
            value,
            givenAt: 0,
            points: points ?? markAnswer(question, value, one.id),
            feedback,
            markedBy: points === null ? null : auth.userId,
          },
        ];
      }),
    );
    await tx
      .insert(answers)
      .values([...rows.values()])
      .onConflictDoUpdate({
        target: [answers.tenantId, answers.submissionId, answers.questionId],
        set: {
          points: sql`excluded.points`,
          feedback: sql`excluded.feedback`,
          markedBy: sql`excluded.marked_by`,
        },
      });
  }

  private async show(
    tx: TenantTransaction,
    row: AssessmentRow,
    one: SubmissionRow,
  ): Promise<Review> {
    const paper = await this.papers.read(tx, row.id);
    const events = await tx
      .select({
        kind: submissionEvents.kind,
        at: submissionEvents.at,
        seconds: submissionEvents.seconds,
      })
      .from(submissionEvents)
      .where(eq(submissionEvents.submissionId, one.id))
      .orderBy(asc(submissionEvents.at));
    return {
      ...toSubmission(row, one, true, new Date()),
      // Also before it is marked, so that a draft can be finished.
      feedback: one.feedback,
      student: await personOf(tx, one.userId),
      files: await this.files.list(tx, 'submission', one.id),
      events,
      sections: paper.sections.map(({ id, title, body }) => ({ id, title, body })),
      questions: toPaper(paper, one, await answersOf(tx, one.id), {
        shuffle: false,
        show: () => 'solutions',
      }),
    };
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action: 'submission.marked' | 'submission.extended' | 'assessment.exception',
    row: AssessmentRow,
    { student }: Pick<Review, 'student'>,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id: student.id, name: student.displayName },
      details: { assessmentId: row.id, title: row.title, ...details },
    });
  }
}

const toException = ({ opensAt, dueAt, timeLimitMinutes, maxAttempts }: ExceptionRow) => ({
  opensAt: opensAt?.toISOString() ?? null,
  dueAt: dueAt?.toISOString() ?? null,
  timeLimitMinutes,
  maxAttempts,
});

const MAX_COLUMNS = 200;
const RESULT_AFTER_SECONDS = 600;

/** Active students of the course, or of the class. */
const studentsOf = ({ courseId, classId }: { courseId: string; classId: string | null }) =>
  and(
    sql`EXISTS (SELECT 1 FROM ${enrollments} WHERE ${enrollments.courseId} = ${courseId}
    AND ${enrollments.userId} = ${users}.id AND ${enrollments.status} = 'active')`,
    classId
      ? sql`EXISTS (SELECT 1 FROM ${classStudents} WHERE ${classStudents.classId} = ${classId}
    AND ${classStudents.userId} = ${users}.id)`
      : undefined,
  );

async function personOf(tx: TenantTransaction, id: string) {
  const [person] = await tx
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, id));
  return person!;
}

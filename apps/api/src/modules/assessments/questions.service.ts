import { Inject, Injectable } from '@nestjs/common';
import type {
  AssessmentDetail,
  NewQuizQuestion,
  Question,
  QuestionInput,
  QuestionList,
  QuestionListQuery,
} from '@coderog/contracts';
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { answers, assessments, questions, submissions } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { CourseAccess } from '../courses/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { AssessmentAccess, type AssessmentRow } from './assessment-access.js';
import { AssessmentsService, isStarted } from './assessments.service.js';
import { markAnswer, type QuestionRow, sameShape, toColumns, toInput } from './marking.js';
import { Papers } from './papers.js';

const MAX_QUESTIONS = 200;

/**
 * Questions of quizzes, and the question bank of each course. A quiz has copies of its own. Once a
 * student has started, questions can be corrected, and then all answers are marked again.
 */
@Injectable()
export class QuestionsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AssessmentAccess) private readonly access: AssessmentAccess,
    @Inject(CourseAccess) private readonly courseAccess: CourseAccess,
    @Inject(AssessmentsService) private readonly assessments: AssessmentsService,
    @Inject(Papers) private readonly papers: Papers,
  ) {}

  // --- The bank of a course ---------------------------------------------------------

  async bank(
    auth: Auth,
    courseId: string,
    { search, cursor, limit }: QuestionListQuery,
  ): Promise<QuestionList> {
    return this.db.run(async (tx) => {
      await this.courseAccess.forStaff(tx, auth, courseId, 'edit');
      const rows = await tx
        .select()
        .from(questions)
        .where(
          and(
            eq(questions.courseId, courseId),
            isNull(questions.assessmentId),
            search ? sql`strpos(lower(${questions.text}), lower(${search})) > 0` : undefined,
            cursor ? lt(questions.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(questions.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        items: page.map(toQuestion),
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  async addToBank(auth: Auth, courseId: string, input: QuestionInput): Promise<Question> {
    return this.db.run(async (tx) => {
      await this.courseAccess.forStaff(tx, auth, courseId, 'edit');
      return toQuestion(await this.insertInBank(tx, courseId, input));
    });
  }

  // --- The questions of a quiz ------------------------------------------------------

  async add(
    auth: Auth,
    assessmentId: string,
    { question, keep }: NewQuizQuestion,
  ): Promise<AssessmentDetail> {
    return this.changeSet(auth, assessmentId, async (tx, quiz, paper) => {
      if (keep) {
        await this.courseAccess.forStaff(tx, auth, quiz.courseId, 'edit');
        await this.insertInBank(tx, quiz.courseId, question);
      }
      await this.append(tx, quiz, paper, [toColumns(question)]);
    });
  }

  async addFromBank(
    auth: Auth,
    assessmentId: string,
    questionIds: string[],
  ): Promise<AssessmentDetail> {
    return this.changeSet(auth, assessmentId, async (tx, quiz, paper) => {
      await this.courseAccess.forStaff(tx, auth, quiz.courseId, 'edit');
      const wanted = [...new Set(questionIds)];
      const rows = await tx
        .select()
        .from(questions)
        .where(
          and(
            inArray(questions.id, wanted),
            eq(questions.courseId, quiz.courseId),
            isNull(questions.assessmentId),
          ),
        );
      if (rows.length < wanted.length) throw questionNotFound();
      const byId = new Map(rows.map((row) => [row.id, row]));
      await this.append(
        tx,
        quiz,
        paper,
        wanted.map((id) => {
          const { kind, text, points, explanation, content } = byId.get(id)!;
          return { kind, text, points, explanation, content };
        }),
      );
    });
  }

  async reorder(auth: Auth, assessmentId: string, ids: string[]): Promise<AssessmentDetail> {
    return this.changeSet(auth, assessmentId, async (tx, _quiz, paper) => {
      const now = paper.map(({ id }) => id);
      if ([...now].sort().join() !== [...ids].sort().join()) {
        // Someone else added or removed something in the meantime.
        throw new ProblemException(409, 'questions_changed', 'The quiz has changed. Load it again');
      }
      await tx.execute(sql`
        UPDATE ${questions} q SET position = o.position
        FROM unnest(${sql.param(ids)}::uuid[]) WITH ORDINALITY AS o (id, position)
        WHERE q.id = o.id`);
    });
  }

  // --- One question, in a bank or in a quiz -------------------------------------------

  async update(auth: Auth, id: string, input: QuestionInput): Promise<void> {
    await this.db.run(async (tx) => {
      const { old, quiz } = await this.editable(tx, auth, id);
      const columns = toColumns(input);
      if (quiz && !sameShape(old, columns) && (await isStarted(tx, quiz.id))) throw quizStarted();
      const [row] = await tx.update(questions).set(columns).where(eq(questions.id, id)).returning();
      if (!quiz) return;
      await this.newVersion(tx, quiz);
      const same =
        old.points === row!.points && JSON.stringify(old.content) === JSON.stringify(row!.content);
      if (!same) await this.markAgain(tx, row!);
    });
  }

  async delete(auth: Auth, id: string): Promise<void> {
    await this.db.run(async (tx) => {
      const { quiz } = await this.editable(tx, auth, id);
      if (quiz) {
        if (await isStarted(tx, quiz.id)) throw quizStarted();
        if (quiz.published && (await this.papers.read(tx, quiz.id)).length === 1) {
          throw new ProblemException(409, 'last_question', 'A published quiz needs a question');
        }
      }
      await tx.delete(questions).where(eq(questions.id, id));
      if (quiz) await this.newVersion(tx, quiz);
    });
  }

  // --- Helpers ----------------------------------------------------------------------

  private async editable(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
  ): Promise<{ old: QuestionRow; quiz: AssessmentRow | null }> {
    const [place] = await tx
      .select({ courseId: questions.courseId, assessmentId: questions.assessmentId })
      .from(questions)
      .where(eq(questions.id, id));
    if (!place) throw questionNotFound();
    let quiz: AssessmentRow | null = null;
    try {
      if (place.assessmentId) {
        quiz = await this.access.forStaff(tx, auth, place.assessmentId, 'update');
      } else {
        await this.courseAccess.forStaff(tx, auth, place.courseId, 'edit');
      }
    } catch (error) {
      if (error instanceof ProblemException && error.getStatus() === 404) throw questionNotFound();
      throw error;
    }
    // Read behind the lock, because someone else may just have changed it. The weaker lock lets
    // answers to this question be saved. A full one would block them while we wait for them.
    const [old] = await tx
      .select()
      .from(questions)
      .where(eq(questions.id, id))
      .for('no key update');
    if (!old) throw questionNotFound();
    return { old, quiz };
  }

  /** Adding and moving questions is over once a student has started. */
  private async changeSet(
    auth: Auth,
    assessmentId: string,
    work: (tx: TenantTransaction, quiz: AssessmentRow, paper: QuestionRow[]) => Promise<void>,
  ): Promise<AssessmentDetail> {
    return this.db.run(async (tx) => {
      const quiz = await this.access.forStaff(tx, auth, assessmentId, 'update');
      if (quiz.kind !== 'quiz') {
        throw new ProblemException(409, 'not_a_quiz', 'An assignment has no questions');
      }
      if (await isStarted(tx, assessmentId)) throw quizStarted();
      await work(tx, quiz, await this.papers.read(tx, assessmentId));
      await this.newVersion(tx, quiz);
      return this.assessments.detail(tx, auth, assessmentId);
    });
  }

  private async append(
    tx: TenantTransaction,
    quiz: AssessmentRow,
    paper: QuestionRow[],
    added: ReturnType<typeof toColumns>[],
  ): Promise<void> {
    if (paper.length + added.length > MAX_QUESTIONS) {
      throw new ProblemException(409, 'too_many_questions', 'A quiz has at most 200 questions');
    }
    const next = Math.max(0, ...paper.map(({ position }) => position)) + 1;
    await tx.insert(questions).values(
      added.map((columns, index) => ({
        tenantId: currentTenant().id,
        courseId: quiz.courseId,
        assessmentId: quiz.id,
        position: next + index,
        ...columns,
      })),
    );
  }

  private async insertInBank(
    tx: TenantTransaction,
    courseId: string,
    input: QuestionInput,
  ): Promise<QuestionRow> {
    const [row] = await tx
      .insert(questions)
      .values({ tenantId: currentTenant().id, courseId, ...toColumns(input) })
      .returning();
    return row!;
  }

  private async newVersion(tx: TenantTransaction, quiz: AssessmentRow): Promise<void> {
    await tx
      .update(assessments)
      .set({
        paperVersion: sql`${assessments.paperVersion} + 1`,
        maxPoints: sql`(SELECT coalesce(sum(${questions.points}), 0) FROM ${questions}
          WHERE ${questions.assessmentId} = ${quiz.id})`,
        updatedAt: new Date(),
      })
      .where(eq(assessments.id, quiz.id));
  }

  /** Marks that a person gave stay, unless the question is now worth less. */
  private async markAgain(tx: TenantTransaction, question: QuestionRow): Promise<void> {
    // Waits for answers that are being saved, and makes later ones wait for the new solution.
    const attempts = await tx
      .select({ id: submissions.id, status: submissions.status })
      .from(submissions)
      .where(eq(submissions.assessmentId, question.assessmentId!))
      .orderBy(submissions.id)
      .for('update');
    await tx
      .update(answers)
      .set({ points: question.points })
      .where(
        and(
          eq(answers.questionId, question.id),
          sql`${answers.markedBy} IS NOT NULL AND ${answers.points} > ${question.points}::numeric`,
        ),
      );
    if (question.kind !== 'essay') {
      const given = await tx
        .select({ id: answers.submissionId, value: answers.value })
        .from(answers)
        .where(and(eq(answers.questionId, question.id), isNull(answers.markedBy)));
      await tx.execute(sql`
        UPDATE ${answers} a SET points = n.points
        FROM unnest(${sql.param(given.map(({ id }) => id))}::uuid[],
          ${sql.param(given.map(({ value }) => markAnswer(question, value)))}::numeric[]) AS n (id, points)
        WHERE a.submission_id = n.id AND a.question_id = ${question.id}`);
    }
    await this.papers.total(
      tx,
      attempts.filter(({ status }) => status !== 'active').map(({ id }) => id),
    );
  }
}

const questionNotFound = () =>
  new ProblemException(404, 'question_not_found', 'This question does not exist');
const quizStarted = () =>
  new ProblemException(409, 'quiz_started', 'Students have started. Only corrections are possible');
const toQuestion = (row: QuestionRow): Question => ({ id: row.id, question: toInput(row) });

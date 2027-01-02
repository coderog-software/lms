import { Inject, Injectable } from '@nestjs/common';
import {
  type AssessmentDetail,
  type FromBank,
  MAX_QUIZ_QUESTIONS,
  type NewQuizQuestion,
  type NewQuizQuestions,
  type Question,
  type QuestionInput,
  type QuestionList,
  type QuestionListQuery,
  type TopicList,
} from '@coderog/contracts';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { assessments, files, questions, quizSections } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { CourseAccess } from '../courses/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { AssessmentAccess, type AssessmentRow } from './assessment-access.js';
import { AssessmentsService, isStarted, refuseUnlessReady } from './assessments.service.js';
import { checkFormula, type QuestionColumns, sameShape, toColumns, toInput } from './marking.js';
import { type Paper, Papers } from './papers.js';

type StoredQuestion = typeof questions.$inferSelect;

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
    { search, topic, difficulty, kind, cursor, limit }: QuestionListQuery,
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
            topic ? eq(questions.topic, topic) : undefined,
            difficulty ? eq(questions.difficulty, difficulty) : undefined,
            kind ? eq(questions.kind, kind) : undefined,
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

  async topics(auth: Auth, courseId: string): Promise<TopicList> {
    return this.db.run(async (tx) => {
      await this.courseAccess.forStaff(tx, auth, courseId, 'edit');
      const items = await tx
        .select({ topic: questions.topic, total: sql<number>`count(*)::int` })
        .from(questions)
        .where(
          and(
            eq(questions.courseId, courseId),
            isNull(questions.assessmentId),
            sql`${questions.topic} <> ''`,
          ),
        )
        .groupBy(questions.topic)
        .orderBy(asc(questions.topic))
        .limit(500);
      return { items };
    });
  }

  async addToBank(auth: Auth, courseId: string, input: QuestionInput[]): Promise<Question[]> {
    return this.db.run(async (tx) => {
      await this.courseAccess.forStaff(tx, auth, courseId, 'edit');
      return (await this.insertInBank(tx, courseId, input)).map(toQuestion);
    });
  }

  // --- The questions of a quiz ------------------------------------------------------

  async add(
    auth: Auth,
    assessmentId: string,
    { question, keep, sectionId }: NewQuizQuestion,
  ): Promise<AssessmentDetail> {
    return this.changeSet(auth, assessmentId, async (tx, quiz, paper) => {
      if (keep) {
        await this.courseAccess.forStaff(tx, auth, quiz.courseId, 'edit');
        await this.insertInBank(tx, quiz.courseId, [question]);
      }
      await this.append(
        tx,
        quiz,
        paper,
        sectionId,
        await this.columns(tx, quiz.courseId, [question]),
      );
    });
  }

  async addMany(
    auth: Auth,
    assessmentId: string,
    { questions: input, sectionId }: NewQuizQuestions,
  ): Promise<AssessmentDetail> {
    return this.changeSet(auth, assessmentId, async (tx, quiz, paper) =>
      this.append(tx, quiz, paper, sectionId, await this.columns(tx, quiz.courseId, input)),
    );
  }

  async addFromBank(
    auth: Auth,
    assessmentId: string,
    { questionIds, sectionId }: FromBank,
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
      const copies = wanted.map((id): QuestionColumns => {
        const row = byId.get(id)!;
        const { kind, text, points, explanation, topic, difficulty } = row;
        const { pictureId, pictureAlt, content } = row;
        return {
          kind,
          text,
          points,
          explanation,
          topic,
          difficulty,
          pictureId,
          pictureAlt,
          content,
        };
      });
      await this.append(tx, quiz, paper, sectionId, copies);
    });
  }

  async reorder(auth: Auth, assessmentId: string, ids: string[]): Promise<AssessmentDetail> {
    return this.changeSet(auth, assessmentId, async (tx, _quiz, paper) => {
      const now = paper.questions.map(({ id }) => id);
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

  async move(auth: Auth, id: string, sectionId: string | null): Promise<AssessmentDetail> {
    const assessmentId = await this.db.run(async (tx) => {
      const { quiz } = await this.editable(tx, auth, id);
      if (!quiz) throw questionNotFound();
      return quiz.id;
    });
    return this.changeSet(auth, assessmentId, async (tx, _quiz, paper) => {
      if (!paper.questions.some((question) => question.id === id)) throw questionNotFound();
      const section = sectionOf(paper, sectionId);
      await tx
        .update(questions)
        .set({
          sectionId,
          position: nextPosition(paper),
          ...(section?.pointsEach != null && { points: section.pointsEach }),
        })
        .where(eq(questions.id, id));
    });
  }

  // --- One question, in a bank or in a quiz -------------------------------------------

  async update(auth: Auth, id: string, input: QuestionInput): Promise<void> {
    await this.db.run(async (tx) => {
      const { old, quiz } = await this.editable(tx, auth, id);
      const [columns] = await this.columns(tx, old.courseId, [input]);
      if (quiz && !sameShape(old, columns!) && (await isStarted(tx, quiz.id))) throw quizStarted();
      if (old.sectionId) {
        const [section] = await tx
          .select({ pointsEach: quizSections.pointsEach })
          .from(quizSections)
          .where(eq(quizSections.id, old.sectionId));
        // All questions of such a section are worth the same.
        if (section?.pointsEach != null) columns!.points = section.pointsEach;
      }
      const [row] = await tx
        .update(questions)
        .set(columns!)
        .where(eq(questions.id, id))
        .returning();
      if (!quiz) return;
      await this.newVersion(tx, quiz.id);
      const same =
        old.points === row!.points && JSON.stringify(old.content) === JSON.stringify(row!.content);
      if (!same) await this.papers.markAgain(tx, quiz.id, [id]);
    });
  }

  /** For a question that turns out to be wrong: everyone who got it has its points. */
  async cancel(auth: Auth, id: string, cancelled: boolean): Promise<void> {
    await this.db.run(async (tx) => {
      const { quiz } = await this.editable(tx, auth, id);
      if (!quiz) throw questionNotFound();
      await tx.update(questions).set({ cancelled }).where(eq(questions.id, id));
      await this.newVersion(tx, quiz.id);
      // Only adds up again: no other question has changed.
      await this.papers.markAgain(tx, quiz.id, []);
    });
  }

  async delete(auth: Auth, id: string): Promise<void> {
    await this.db.run(async (tx) => {
      const { quiz } = await this.editable(tx, auth, id);
      if (quiz && (await isStarted(tx, quiz.id))) throw quizStarted();
      await tx.delete(questions).where(eq(questions.id, id));
      if (!quiz) return;
      const paper = await this.papers.read(tx, quiz.id);
      if (quiz.published) {
        if (paper.questions.length === 0) {
          throw new ProblemException(409, 'last_question', 'A published quiz needs a question');
        }
        refuseUnlessReady(paper);
      }
      await this.newVersion(tx, quiz.id);
    });
  }

  // --- Helpers ----------------------------------------------------------------------

  private async editable(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
  ): Promise<{ old: StoredQuestion; quiz: AssessmentRow | null }> {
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

  /** Adding and moving questions and sections is over once a student has started. */
  async changeSet(
    auth: Auth,
    assessmentId: string,
    work: (tx: TenantTransaction, quiz: AssessmentRow, paper: Paper) => Promise<void>,
    /** For changes that are also possible later. */
    evenStarted = false,
  ): Promise<AssessmentDetail> {
    return this.db.run(async (tx) => {
      const quiz = await this.access.forStaff(tx, auth, assessmentId, 'update');
      if (quiz.kind !== 'quiz') {
        throw new ProblemException(409, 'not_a_quiz', 'An assignment has no questions');
      }
      if (!evenStarted && (await isStarted(tx, assessmentId))) throw quizStarted();
      await work(tx, quiz, await this.papers.read(tx, assessmentId));
      if (quiz.published) refuseUnlessReady(await this.papers.read(tx, assessmentId));
      await this.newVersion(tx, assessmentId);
      return this.assessments.detail(tx, auth, assessmentId);
    });
  }

  private async append(
    tx: TenantTransaction,
    quiz: AssessmentRow,
    paper: Paper,
    sectionId: string | null,
    added: QuestionColumns[],
  ): Promise<void> {
    if (paper.questions.length + added.length > MAX_QUIZ_QUESTIONS) {
      throw new ProblemException(409, 'too_many_questions', 'A quiz has at most 200 questions');
    }
    const section = sectionOf(paper, sectionId);
    const next = nextPosition(paper);
    await tx.insert(questions).values(
      added.map((columns, index) => ({
        tenantId: currentTenant().id,
        courseId: quiz.courseId,
        assessmentId: quiz.id,
        position: next + index,
        ...columns,
        sectionId,
        points: section?.pointsEach ?? columns.points,
      })),
    );
  }

  private async insertInBank(
    tx: TenantTransaction,
    courseId: string,
    input: QuestionInput[],
  ): Promise<StoredQuestion[]> {
    const added = await this.columns(tx, courseId, input);
    return tx
      .insert(questions)
      .values(added.map((columns) => ({ tenantId: currentTenant().id, courseId, ...columns })))
      .returning();
  }

  /** Checks what the shape of a question alone does not tell. */
  private async columns(
    tx: TenantTransaction,
    courseId: string,
    input: QuestionInput[],
  ): Promise<QuestionColumns[]> {
    input.forEach(checkFormula);
    const pictures = [
      ...new Set(input.flatMap(({ picture }) => (picture ? [picture.fileId] : []))),
    ];
    if (pictures.length > 0) {
      const found = await tx
        .select({ id: files.id })
        .from(files)
        .where(
          and(
            inArray(files.id, pictures),
            eq(files.courseId, courseId),
            files.ready,
            sql`${files.mimeType} LIKE 'image/%'`,
          ),
        );
      if (found.length < pictures.length) {
        throw new ProblemException(422, 'picture_not_found', 'This picture does not exist');
      }
    }
    return input.map(toColumns);
  }

  /** After a change to the questions: servers load them again, and the quiz has other points. */
  async newVersion(tx: TenantTransaction, assessmentId: string): Promise<void> {
    await tx
      .update(assessments)
      .set({
        paperVersion: sql`${assessments.paperVersion} + 1`,
        // Of a section that draws questions, each student gets only some.
        maxPoints: sql`(SELECT coalesce(sum(q.points), 0) FROM ${questions} q
            WHERE q.assessment_id = ${assessmentId} AND NOT EXISTS (SELECT 1 FROM ${quizSections} s
              WHERE s.id = q.section_id AND s.draw IS NOT NULL))
          + (SELECT coalesce(sum(s.draw * s.points_each), 0) FROM ${quizSections} s
            WHERE s.assessment_id = ${assessmentId})`,
        updatedAt: new Date(),
      })
      .where(eq(assessments.id, assessmentId));
  }
}

const nextPosition = ({ questions }: Paper) =>
  Math.max(0, ...questions.map(({ position }) => position)) + 1;
function sectionOf({ sections }: Paper, id: string | null) {
  if (id === null) return null;
  const section = sections.find((one) => one.id === id);
  if (!section) throw sectionNotFound();
  return section;
}
export const sectionNotFound = () =>
  new ProblemException(404, 'section_not_found', 'This section does not exist');
const questionNotFound = () =>
  new ProblemException(404, 'question_not_found', 'This question does not exist');
export const quizStarted = () =>
  new ProblemException(409, 'quiz_started', 'Students have started. Only corrections are possible');
const toQuestion = (row: StoredQuestion): Question => ({
  id: row.id,
  question: toInput(row),
  sectionId: row.sectionId,
  cancelled: row.cancelled,
});

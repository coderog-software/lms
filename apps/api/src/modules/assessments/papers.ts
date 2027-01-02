import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, getTableColumns, isNull, sql, type SQL } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { GRACE_SECONDS, type PaperQuestion } from '@coderog/contracts';
import {
  answers,
  assessments,
  questions,
  quizSections,
  submissions,
} from '../../database/schema.js';
import { Events } from '../events/index.js';
import { currentTenant, type TenantTransaction } from '../tenancy/index.js';
import type { AssessmentRow, SubmissionRow } from './assessment-access.js';
import {
  type AnswerRow,
  drawQuestions,
  markAnswer,
  type QuestionRow,
  type Shown,
  shuffled,
  toPaperQuestion,
} from './marking.js';

export type SectionRow = typeof quizSections.$inferSelect;
/** Sections and questions in their order. Questions without a section come first. */
export interface Paper {
  sections: SectionRow[];
  questions: QuestionRow[];
}

/** The questions of quizzes, and the steps at the end of an attempt. */
@Injectable()
export class Papers {
  constructor(@Inject(Events) private readonly events: Events) {}

  /**
   * Thousands of students open the same exam in the same minute. The key has the version of the
   * paper, so a correction is seen at once on every server.
   */
  private readonly cache = new LRUCache<string, Promise<Paper>>({ max: 200 });

  /** Not for a transaction that changes questions: it could still be undone. */
  async cached(
    tx: TenantTransaction,
    { id, paperVersion }: Pick<AssessmentRow, 'id' | 'paperVersion'>,
  ): Promise<Paper> {
    const key = `${currentTenant().id}:${id}:${paperVersion}`;
    let paper = this.cache.get(key);
    if (!paper) {
      paper = this.read(tx, id);
      this.cache.set(key, paper);
      paper.catch(() => this.cache.delete(key));
    }
    return paper;
  }

  async read(tx: TenantTransaction, assessmentId: string): Promise<Paper> {
    const sections = await tx
      .select()
      .from(quizSections)
      .where(eq(quizSections.assessmentId, assessmentId))
      .orderBy(asc(quizSections.position), asc(quizSections.id));
    const rows = await tx
      .select({
        ...getTableColumns(questions),
        penaltyPercent: sql<number>`coalesce(${quizSections.penaltyPercent},
          ${assessments.penaltyPercent})::float8`,
      })
      .from(questions)
      .innerJoin(assessments, eq(assessments.id, questions.assessmentId))
      .leftJoin(quizSections, eq(quizSections.id, questions.sectionId))
      .where(eq(questions.assessmentId, assessmentId))
      .orderBy(
        sql`${quizSections.position} NULLS FIRST`,
        sql`${quizSections.id} NULLS FIRST`,
        asc(questions.position),
        asc(questions.id),
      );
    return { sections, questions: rows };
  }

  /**
   * Hands in quiz attempts whose time is over. There is no clock that does this: whoever looks at
   * the results first does it, so what people see is always right.
   */
  async settle(tx: TenantTransaction, which?: SQL): Promise<void> {
    const due = await tx
      .select({
        id: submissions.id,
        assessmentId: submissions.assessmentId,
        studentId: submissions.userId,
      })
      .from(submissions)
      .where(
        sql`${submissions.status} = 'active' AND ${submissions.endsAt} < now() - ${GRACE_SECONDS} * interval '1 second'
          AND EXISTS (SELECT 1 FROM assessments a WHERE a.id = ${submissions.assessmentId} AND a.kind = 'quiz')
          ${which ? sql`AND ${which}` : sql``}`,
      )
      .orderBy(asc(submissions.id))
      .for('update');
    await this.total(
      tx,
      due.map(({ id }) => id),
    );
    await this.announce(tx, due);
  }

  /** Tells other systems that work was handed in. */
  async announce(
    tx: TenantTransaction,
    work: { id: string; assessmentId: string; studentId: string }[],
  ): Promise<void> {
    await this.events.emit(
      tx,
      'submission.submitted',
      work.map(({ id, assessmentId, studentId }) => ({
        submissionId: id,
        assessmentId,
        studentId,
      })),
    );
  }

  /**
   * Marks all answers again after a correction, to some questions or to all of them. Marks that a
   * person gave stay, unless the question is now worth less.
   */
  async markAgain(tx: TenantTransaction, assessmentId: string, only?: string[]): Promise<void> {
    // Waits for answers that are being saved, and makes later ones wait for the new solution.
    const attempts = await tx
      .select({ id: submissions.id, status: submissions.status })
      .from(submissions)
      .where(eq(submissions.assessmentId, assessmentId))
      .orderBy(submissions.id)
      .for('update');
    if (attempts.length === 0) return;
    const paper = await this.read(tx, assessmentId);
    for (const question of paper.questions) {
      if (only && !only.includes(question.id)) continue;
      await tx
        .update(answers)
        .set({ points: question.points })
        .where(
          and(
            eq(answers.questionId, question.id),
            sql`${answers.markedBy} IS NOT NULL AND ${answers.points} > ${question.points}::numeric`,
          ),
        );
      const given = await tx
        .select({ id: answers.submissionId, value: answers.value })
        .from(answers)
        .where(and(eq(answers.questionId, question.id), isNull(answers.markedBy)));
      if (given.length === 0) continue;
      await tx.execute(sql`
        UPDATE ${answers} a SET points = n.points
        FROM unnest(${sql.param(given.map(({ id }) => id))}::uuid[],
          ${sql.param(given.map(({ id, value }) => markAnswer(question, value, id)))}::numeric[])
          AS n (id, points)
        WHERE a.submission_id = n.id AND a.question_id = ${question.id}`);
    }
    await this.total(
      tx,
      attempts.filter(({ status }) => status !== 'active').map(({ id }) => id),
    );
  }

  /**
   * Adds up the points of quiz attempts, which never end below zero. Attempts that are still active
   * are handed in by this. The caller has locked them in an earlier statement, so that no answer is
   * missed.
   */
  async total(tx: TenantTransaction, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(sql`
      WITH cancelled AS MATERIALIZED (
        SELECT q.id, q.assessment_id, q.points FROM ${questions} q
        WHERE q.cancelled AND q.assessment_id IN (
          SELECT assessment_id FROM ${submissions} WHERE id = ANY (${sql.param(ids)}::uuid[]))
      )
      UPDATE ${submissions} s SET
        status = CASE WHEN t.waiting THEN 'submitted' ELSE 'marked' END,
        points = CASE WHEN t.waiting THEN NULL ELSE greatest(0, t.points + coalesce((
          SELECT sum(c.points) FROM cancelled c WHERE c.assessment_id = s.assessment_id
            AND (s.question_ids IS NULL OR c.id = ANY (s.question_ids))), 0)) END,
        submitted_at = coalesce(s.submitted_at, least(now(), s.ends_at)),
        marked_at = CASE WHEN t.waiting THEN NULL ELSE now() END
      FROM (
        SELECT i.id, a.points, a.waiting FROM unnest(${sql.param(ids)}::uuid[]) AS i (id),
          -- One attempt at a time, through the index. In a join, PostgreSQL may choose to read all
          -- answers of the tenant, because it does not know yet how many an exam has just added.
          LATERAL (
            SELECT coalesce(sum(points), 0) AS points,
              -- An answer without points waits for a person.
              coalesce(bool_or(points IS NULL), false) AS waiting
            FROM ${answers} WHERE submission_id = i.id
              AND NOT EXISTS (SELECT 1 FROM cancelled c WHERE c.id = question_id)
          ) a
      ) t WHERE t.id = s.id`);
  }
}

/** Null when every student gets all questions. */
export function draw({ sections, questions }: Paper, earlier: SubmissionRow[]): string[] | null {
  if (sections.every((section) => section.draw === null)) return null;
  const seen = new Set(earlier.flatMap(({ questionIds }) => questionIds ?? []));
  const drawn = new Set(
    sections.flatMap((section) =>
      section.draw === null
        ? []
        : drawQuestions(
            questions.filter(({ sectionId }) => sectionId === section.id),
            section.draw,
            seen,
          ),
    ),
  );
  const isPool = new Set(sections.filter((section) => section.draw !== null).map(({ id }) => id));
  return questions
    .filter(({ id, sectionId }) => !isPool.has(sectionId ?? '') || drawn.has(id))
    .map(({ id }) => id);
}

/** The questions of one attempt. */
export function questionsOf(
  { questions }: Paper,
  { questionIds }: Pick<SubmissionRow, 'questionIds'>,
): QuestionRow[] {
  if (!questionIds) return questions;
  const mine = new Set(questionIds);
  return questions.filter(({ id }) => mine.has(id));
}

/** The paper of one attempt. With `shuffle`, questions change places within their section. */
export function toPaper(
  paper: Paper,
  one: Pick<SubmissionRow, 'id' | 'questionIds'>,
  given: Map<string, AnswerRow>,
  { shuffle, show }: { shuffle: boolean; show: (answer: AnswerRow | undefined) => Shown },
): PaperQuestion[] {
  const mine = questionsOf(paper, one).map((question) => {
    const answer = given.get(question.id);
    return toPaperQuestion(question, answer, { seed: one.id, shuffle, show: show(answer) });
  });
  if (!shuffle) return mine;
  const place = (id: string | null) => paper.sections.findIndex((section) => section.id === id);
  return shuffled(mine, one.id).sort((a, b) => place(a.sectionId) - place(b.sectionId));
}

/** The number of questions that each student gets. */
export function questionCount({ sections, questions }: Paper): number {
  const pools = sections.filter((section) => section.draw !== null);
  const isPool = new Set(pools.map(({ id }) => id));
  return (
    questions.filter(({ sectionId }) => !isPool.has(sectionId ?? '')).length +
    pools.reduce((sum, section) => sum + section.draw!, 0)
  );
}

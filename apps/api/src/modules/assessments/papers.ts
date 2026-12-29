import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, type SQL, sql } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { GRACE_SECONDS } from '@coderog/contracts';
import { answers, questions, submissions } from '../../database/schema.js';
import { Events } from '../events/index.js';
import { currentTenant, type TenantTransaction } from '../tenancy/index.js';
import type { AssessmentRow } from './assessment-access.js';
import type { QuestionRow } from './marking.js';

/** The questions of quizzes, and the steps at the end of an attempt. */
@Injectable()
export class Papers {
  constructor(@Inject(Events) private readonly events: Events) {}

  /**
   * Thousands of students open the same exam in the same minute. The key has the version of the
   * paper, so a correction is seen at once on every server.
   */
  private readonly cache = new LRUCache<string, Promise<QuestionRow[]>>({ max: 200 });

  /** Not for a transaction that changes questions: it could still be undone. */
  async cached(
    tx: TenantTransaction,
    { id, paperVersion }: Pick<AssessmentRow, 'id' | 'paperVersion'>,
  ): Promise<QuestionRow[]> {
    const key = `${currentTenant().id}:${id}:${paperVersion}`;
    let paper = this.cache.get(key);
    if (!paper) {
      paper = this.read(tx, id);
      this.cache.set(key, paper);
      paper.catch(() => this.cache.delete(key));
    }
    return paper;
  }

  async read(tx: TenantTransaction, assessmentId: string): Promise<QuestionRow[]> {
    return tx
      .select()
      .from(questions)
      .where(eq(questions.assessmentId, assessmentId))
      .orderBy(asc(questions.position), asc(questions.id));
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
   * Adds up the points of quiz attempts. Attempts that are still active are handed in by this. The
   * caller has locked them in an earlier statement, so that no answer is missed.
   */
  async total(tx: TenantTransaction, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.execute(sql`
      UPDATE ${submissions} s SET
        status = CASE WHEN t.waiting THEN 'submitted' ELSE 'marked' END,
        points = CASE WHEN t.waiting THEN NULL ELSE t.points END,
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
          ) a
      ) t WHERE t.id = s.id`);
  }
}

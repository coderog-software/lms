import { Inject, Injectable } from '@nestjs/common';
import { hasPassed, MIN_ATTEMPTS_FOR_STATISTICS, type QuizStatistics } from '@coderog/contracts';
import { eq, sql } from 'drizzle-orm';
import { answers, questions, submissions } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { TenantDb } from '../tenancy/index.js';
import { AssessmentAccess } from './assessment-access.js';
import { Papers } from './papers.js';

/** How a quiz went. The database adds everything up, so 10,000 attempts are never read one by one. */
@Injectable()
export class StatisticsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AssessmentAccess) private readonly access: AssessmentAccess,
    @Inject(Papers) private readonly papers: Papers,
  ) {}

  async ofQuiz(auth: Auth, id: string): Promise<QuizStatistics> {
    return this.db.run(async (tx) => {
      const row = await this.access.forStaff(tx, auth, id);
      if (row.kind !== 'quiz') {
        throw new ProblemException(409, 'not_a_quiz', 'An assignment has no questions');
      }
      await this.papers.settle(tx, eq(submissions.assessmentId, id));
      const paper = await this.papers.read(tx, id);
      const max = row.maxPoints;

      // Later attempts are better because students know the questions, so they would hide problems.
      const first = sql`first AS MATERIALIZED (
        SELECT DISTINCT ON (user_id) id, points, question_ids FROM ${submissions}
        WHERE assessment_id = ${id} AND status = 'marked' ORDER BY user_id, number)`;
      const { rows: results } = await tx.execute<{ points: number; total: number }>(sql`
        WITH ${first} SELECT points::float8 AS points, count(*)::int AS total
        FROM first GROUP BY points ORDER BY points`);
      const attempts = results.reduce((sum, { total }) => sum + total, 0);
      const percent = (points: number) => (max > 0 ? round((points / max) * 100, 1) : 0);
      const spread = Array.from({ length: 10 }, () => 0);
      for (const { points, total } of results) {
        spread[Math.min(9, Math.floor(percent(points) / 10))]! += total;
      }
      /** The middle one, or between the two in the middle. */
      const nth = (place: number) => {
        let left = place;
        return results.find(({ total }) => (left -= total) < 0)!.points;
      };
      const passed =
        row.passPercent === null
          ? null
          : results.reduce(
              (sum, { points, total }) =>
                sum + (hasPassed(points, max, row.passPercent!) ? total : 0),
              0,
            );

      const { rows: found } = await tx.execute<{
        id: string;
        given: number;
        blank: number;
        average: number | null;
        variance: number | null;
        discrimination: number | null;
      }>(sql`
        WITH ${first}, one AS (
          SELECT q.id, a.submission_id IS NULL
              OR a.value IS NULL OR a.value IN ('null', '""', '[]', '{}') AS blank,
            coalesce(a.points, 0) AS points, f.points - coalesce(a.points, 0) AS rest
          FROM first f JOIN ${questions} q ON q.assessment_id = ${id} AND NOT q.cancelled
            AND (f.question_ids IS NULL OR q.id = ANY (f.question_ids))
          LEFT JOIN ${answers} a ON a.submission_id = f.id AND a.question_id = q.id
        )
        SELECT id, count(*)::int AS given, (count(*) FILTER (WHERE blank))::int AS blank,
          avg(points)::float8 AS average, var_samp(points)::float8 AS variance,
          corr(points, rest)::float8 AS discrimination
        FROM one GROUP BY id`);
      const { rows: chosen } = await tx.execute<{ id: string; option: string; total: number }>(sql`
        WITH ${first}
        SELECT q.id, o.option, count(*)::int AS total
        FROM first f JOIN ${answers} a ON a.submission_id = f.id
          JOIN ${questions} q ON q.id = a.question_id AND q.kind IN ('single', 'multiple', 'true_false'),
          LATERAL jsonb_array_elements_text(CASE jsonb_typeof(a.value)
            WHEN 'array' THEN a.value WHEN 'null' THEN '[]' ELSE jsonb_build_array(a.value) END) o (option)
        GROUP BY q.id, o.option`);

      const byId = new Map(found.map((one) => [one.id, one]));
      const times = new Map(chosen.map((one) => [`${one.id} ${one.option}`, one.total]));
      return {
        attempts,
        average: attempts
          ? percent(results.reduce((sum, one) => sum + one.points * one.total, 0) / attempts)
          : null,
        median: attempts
          ? percent((nth(Math.floor((attempts - 1) / 2)) + nth(Math.floor(attempts / 2))) / 2)
          : null,
        lowest: attempts ? percent(results[0]!.points) : null,
        highest: attempts ? percent(results.at(-1)!.points) : null,
        passed: passed === null || attempts === 0 ? null : round((passed / attempts) * 100, 1),
        spread,
        reliability: paper.sections.some(({ draw }) => draw !== null)
          ? null
          : reliability(results, attempts, found),
        questions: paper.questions.map((question) => {
          const { id, kind, text, points, cancelled, content } = question;
          const one = byId.get(id);
          const enough = one !== undefined && one.given >= MIN_ATTEMPTS_FOR_STATISTICS;
          const options =
            kind === 'true_false'
              ? [true, false].map((value) => ({
                  id: String(value),
                  text: String(value),
                  correct: content.correct === value,
                }))
              : (content.options ?? []);
          return {
            id,
            text,
            kind,
            cancelled,
            given: one?.given ?? 0,
            blank: one?.blank ?? 0,
            average:
              one?.average == null || points === 0 ? null : round((one.average / points) * 100, 1),
            discrimination:
              enough && one.discrimination !== null ? round(one.discrimination, 2) : null,
            options: options.map((option) => ({
              text: option.text,
              correct: option.correct,
              chosen: times.get(`${id} ${option.id}`) ?? 0,
            })),
          };
        }),
      };
    });
  }
}

const round = (value: number, places: number) => Number(value.toFixed(places));

/** Cronbach's alpha: whether all questions measure the same thing. */
function reliability(
  results: { points: number; total: number }[],
  attempts: number,
  found: { variance: number | null }[],
): number | null {
  if (attempts < MIN_ATTEMPTS_FOR_STATISTICS || found.length < 2) return null;
  const mean = results.reduce((sum, one) => sum + one.points * one.total, 0) / attempts;
  const variance =
    results.reduce((sum, one) => sum + (one.points - mean) ** 2 * one.total, 0) / (attempts - 1);
  if (variance === 0) return null;
  const single = found.reduce((sum, one) => sum + (one.variance ?? 0), 0);
  return round((found.length / (found.length - 1)) * (1 - single / variance), 2);
}

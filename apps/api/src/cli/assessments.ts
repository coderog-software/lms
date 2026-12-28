import type pg from 'pg';
import { asTenant } from './people.js';

/** An assignment and a short quiz for the demo course of each organization. */
const DEMO: Record<string, { assignment: [string, string]; quiz: string; questions: object[] }> = {
  nimali: {
    assignment: ['Homework 1', 'Solve **5x - 4 = 21** and show each step. A photo is fine.'],
    quiz: 'Algebra quiz',
    questions: [
      {
        kind: 'single',
        text: 'What is x in 2x + 3 = 11?',
        points: 1,
        explanation: 'Subtract 3 from both sides, then divide by 2.',
        content: {
          options: [
            { id: 'a', text: '4', correct: true },
            { id: 'b', text: '7', correct: false },
            { id: 'c', text: '8', correct: false },
          ],
        },
      },
      {
        kind: 'true_false',
        text: 'x² + 5x + 6 is the same as (x + 2)(x + 3).',
        points: 1,
        explanation: '',
        content: { correct: true },
      },
    ],
  },
  brightpath: {
    assignment: ['About me', 'Write five sentences about yourself.'],
    quiz: 'Greetings quiz',
    questions: [
      {
        kind: 'short',
        text: 'Complete the sentence: Nice to … you.',
        points: 1,
        explanation: '',
        content: { accepted: ['meet'] },
      },
    ],
  },
};

export async function seedDemoAssessments(client: pg.Client): Promise<void> {
  for (const [slug, { assignment, quiz, questions }] of Object.entries(DEMO)) {
    await asTenant(client, slug, async () => {
      const add = async (kind: string, title: string, body: string, points: number) =>
        (
          await client.query<{ id: string }>(
            `INSERT INTO assessments (tenant_id, course_id, kind, title, body, max_points, published,
               time_limit_minutes)
             SELECT tenant_id, id, $1, $2, $3, $4, true, CASE WHEN $1 = 'quiz' THEN 10 END
             FROM courses ORDER BY id LIMIT 1 RETURNING id`,
            [kind, title, body, points],
          )
        ).rows[0]?.id;
      if ((await client.query('SELECT 1 FROM assessments LIMIT 1')).rows.length > 0) return;
      await add('assignment', ...assignment, 10);
      const quizId = await add('quiz', quiz, '', questions.length);
      await client.query(
        `INSERT INTO questions (tenant_id, course_id, assessment_id, position, kind, text, points,
           explanation, content)
         SELECT a.tenant_id, a.course_id, a.id, q.position, q.value->>'kind', q.value->>'text',
           (q.value->>'points')::numeric, q.value->>'explanation', q.value->'content'
         FROM assessments a, jsonb_array_elements($2::jsonb) WITH ORDINALITY AS q (value, position)
         WHERE a.id = $1`,
        [quizId, JSON.stringify(questions)],
      );
    });
  }
}

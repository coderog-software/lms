import { sql } from 'drizzle-orm';
import { assessments, submissions } from '../../database/schema.js';

const marked = sql`FILTER (WHERE ${submissions.status} = 'marked')`;

/**
 * The points that count for one student in one assessment, by its rule for several attempts. For
 * queries that join assessments and group by student, assessment and `grade_from`. Null: nothing is
 * marked yet.
 */
export const gradeOf = sql<number>`CASE ${assessments.gradeFrom}
  WHEN 'average' THEN round(avg(${submissions.points}) ${marked}, 2)
  WHEN 'first' THEN (array_agg(${submissions.points} ORDER BY ${submissions.number}) ${marked})[1]
  WHEN 'last' THEN (array_agg(${submissions.points} ORDER BY ${submissions.number} DESC) ${marked})[1]
  ELSE max(${submissions.points}) ${marked} END::float8`;

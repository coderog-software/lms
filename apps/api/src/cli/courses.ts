import type pg from 'pg';
import { asTenant } from './people.js';

interface DemoCourse {
  title: string;
  subject: string;
  summary: string;
  listed: boolean;
  teacher: string;
  modules: Record<string, [title: string, body: string][]>;
}

/** One course for each demo organization, with its student enrolled. */
const DEMO_COURSES: Record<string, DemoCourse> = {
  nimali: {
    title: 'Grade 10 Mathematics',
    subject: 'Mathematics',
    summary: 'Algebra and geometry for the O/L syllabus.',
    listed: true,
    teacher: 'assistant_teacher',
    modules: {
      Algebra: [
        [
          'Linear equations',
          'A linear equation has one unknown, such as **2x + 3 = 11**.\n\n1. Subtract 3 from both sides: 2x = 8\n2. Divide both sides by 2: x = 4\n\nTry it yourself: 5x - 4 = 21.',
        ],
        [
          'Factors',
          'To factor **x² + 5x + 6**, look for two numbers with the sum 5 and the product 6.\n\nThey are 2 and 3, so the answer is (x + 2)(x + 3).',
        ],
      ],
      Geometry: [
        ['Angles in a triangle', 'The three angles of a triangle always add up to **180°**.'],
      ],
    },
  },
  brightpath: {
    title: 'Everyday English',
    subject: 'English',
    summary: 'Speaking and writing for daily life.',
    listed: false,
    teacher: 'teacher',
    modules: {
      Greetings: [
        [
          'Meeting someone new',
          '## Useful phrases\n\n- Nice to meet you.\n- Where are you from?\n- What do you do?',
        ],
      ],
    },
  },
};

export async function seedDemoCourses(client: pg.Client): Promise<void> {
  for (const [slug, course] of Object.entries(DEMO_COURSES)) {
    await asTenant(client, slug, async (tenantId) => {
      const existing = await client.query('SELECT 1 FROM courses LIMIT 1');
      if (existing.rows.length > 0) return;
      const id = async (text: string, values: unknown[]): Promise<string> =>
        (await client.query<{ id: string }>(text, values)).rows[0]!.id;
      const courseId = await id(
        `INSERT INTO courses (tenant_id, title, subject, summary, listed, status)
         VALUES ($1, $2, $3, $4, $5, 'published') RETURNING id`,
        [tenantId, course.title, course.subject, course.summary, course.listed],
      );
      let position = 0;
      for (const [title, lessons] of Object.entries(course.modules)) {
        const moduleId = await id(
          `INSERT INTO course_modules (tenant_id, course_id, title, position)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [tenantId, courseId, title, position],
        );
        for (const [name, body] of lessons) {
          await client.query(
            `INSERT INTO lessons (tenant_id, course_id, module_id, title, body, published, position)
             VALUES ($1, $2, $3, $4, $5, true, $6)`,
            [tenantId, courseId, moduleId, name, body, position++],
          );
        }
      }
      await client.query(
        `INSERT INTO course_teachers (tenant_id, course_id, user_id)
         SELECT tenant_id, $1, id FROM users WHERE username = $2`,
        [courseId, course.teacher],
      );
      await client.query(
        `INSERT INTO enrollments (tenant_id, course_id, user_id)
         SELECT tenant_id, $1, id FROM users WHERE username = 'student'`,
        [courseId],
      );
      await client.query(
        `INSERT INTO guardianships (tenant_id, guardian_id, student_id)
         SELECT p.tenant_id, p.id, s.id FROM users p, users s
         WHERE p.username = 'parent' AND s.username = 'student' ON CONFLICT DO NOTHING`,
      );
    });
  }
}

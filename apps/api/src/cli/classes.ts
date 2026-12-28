import type pg from 'pg';
import { asTenant } from './people.js';

interface DemoClass {
  name: string;
  timeZone: string;
  teacher: string;
  /** Monday is 1. */
  days: number[];
  startTime: string;
  minutes: number;
  announcement: [title: string, body: string];
}

/** One class with a weekly timetable for each demo organization, for the course that it has. */
const DEMO_CLASSES: Record<string, DemoClass> = {
  nimali: {
    name: 'Saturday group',
    timeZone: 'Asia/Colombo',
    teacher: 'assistant_teacher',
    days: [6],
    startTime: '09:00',
    minutes: 120,
    announcement: ['Welcome', 'Bring your **exercise book** to the first class.'],
  },
  // Taught in Melbourne and followed in other countries, each on its own clock.
  brightpath: {
    name: 'Evening group',
    timeZone: 'Australia/Melbourne',
    teacher: 'teacher',
    days: [2, 4],
    startTime: '18:00',
    minutes: 90,
    announcement: ['A new term', 'The timetable shows every class in **your own** time zone.'],
  },
};

export async function seedDemoClasses(client: pg.Client): Promise<void> {
  for (const [slug, demo] of Object.entries(DEMO_CLASSES)) {
    await asTenant(client, slug, async (tenantId) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO classes (tenant_id, course_id, name, time_zone, starts_on)
         SELECT tenant_id, id, $1, $2, current_date FROM courses
         WHERE NOT EXISTS (SELECT 1 FROM classes) ORDER BY id LIMIT 1 RETURNING id`,
        [demo.name, demo.timeZone],
      );
      const classId = rows[0]?.id;
      if (!classId) return;
      await client.query(
        `INSERT INTO class_schedules (tenant_id, class_id, weekday, start_time, duration_minutes)
         SELECT $1, $2, unnest($3::int[]), $4, $5`,
        [tenantId, classId, demo.days, demo.startTime, demo.minutes],
      );
      await client.query(
        `INSERT INTO class_teachers (tenant_id, class_id, user_id)
         SELECT tenant_id, $1, id FROM users WHERE username = $2`,
        [classId, demo.teacher],
      );
      await client.query(
        `INSERT INTO class_students (tenant_id, class_id, course_id, user_id)
         SELECT c.tenant_id, c.id, c.course_id, e.user_id FROM classes c
         JOIN enrollments e ON e.course_id = c.course_id WHERE c.id = $1`,
        [classId],
      );
      await client.query(
        `INSERT INTO announcements (tenant_id, author_id, title, body)
         SELECT tenant_id, id, $1, $2 FROM users WHERE username = 'owner'`,
        demo.announcement,
      );
    });
  }
}

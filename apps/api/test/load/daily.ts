/**
 * An ordinary busy hour: students and staff of many organizations open pages, finish lessons and
 * look at their timetable. Requests arrive at a fixed rate, whether or not the server keeps up, so a
 * slow server shows as long waiting times. docs/development.md explains how to run it.
 *
 * It makes organizations of its own and deletes them afterwards. Never point it at a server that
 * people use.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { parseArgs } from 'node:util';
import pg from 'pg';

const { values: options } = parseArgs({
  options: {
    /** Requests a second. */
    rate: { type: 'string', default: '50' },
    seconds: { type: 'string', default: '40' },
    /** Not counted: caches fill, connections open and the database plans its queries. */
    'warm-up': { type: 'string', default: '15' },
    tenants: { type: 'string', default: '20' },
    /** Students of each organization. */
    students: { type: 'string', default: '500' },
    url: { type: 'string', default: 'http://127.0.0.1:3000' },
    domain: { type: 'string', default: 'localhost' },
  },
});
const RATE = Number(options.rate);
const SECONDS = Number(options.seconds);
const WARM_UP = Number(options['warm-up']);
const COURSES = 10;
const LESSONS = 12;
const COURSES_PER_STUDENT = 3;

const server = new URL(options.url);
const agent = new http.Agent({ keepAlive: true, maxSockets: 2000 });
const run = `load-${randomBytes(4).toString('hex')}`;

interface Organization {
  id: string;
  host: string;
  courses: { id: string; lessons: string[] }[];
  /** The courses of a student are the ones from `index` on. */
  students: { token: string; index: number }[];
  owner: string;
}

const pick = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)]!;
const week = () => {
  const from = new Date();
  from.setUTCHours(0, 0, 0, 0);
  return `from=${from.toISOString()}&to=${new Date(from.getTime() + 7 * 86_400_000).toISOString()}`;
};

type Call = { method?: string; path: string; token: string };
/** What people do, and how often in a hundred requests. */
const MIX: [number, string, (organization: Organization) => Call][] = [
  [6, 'page', (o) => ({ path: '/', token: pick(o.students).token })],
  [
    20,
    'timetable',
    (o) => ({ path: `/api/v1/timetable?${week()}`, token: pick(o.students).token }),
  ],
  [12, 'news', (o) => ({ path: '/api/v1/announcements?limit=3', token: pick(o.students).token })],
  [12, 'my courses', (o) => ({ path: '/api/v1/learning/courses', token: pick(o.students).token })],
  [15, 'course', (o) => ofStudent(o, ({ id }) => `/api/v1/learning/courses/${id}`)],
  [20, 'lesson', (o) => ofStudent(o, ({ lessons }) => `/api/v1/learning/lessons/${pick(lessons)}`)],
  [
    5,
    'finish a lesson',
    (o) => ({
      method: 'PUT',
      ...ofStudent(o, ({ lessons }) => `/api/v1/learning/lessons/${pick(lessons)}/completion`),
    }),
  ],
  [5, 'tasks', (o) => ({ path: '/api/v1/learning/assessments', token: pick(o.students).token })],
  [2, 'people (office)', (o) => ({ path: '/api/v1/users?search=student-1', token: o.owner })],
  [2, 'classes (office)', (o) => ({ path: '/api/v1/classes', token: o.owner })],
  [
    1,
    'course (office)',
    (o) => ({ path: `/api/v1/courses/${pick(o.courses).id}`, token: o.owner }),
  ],
];
function ofStudent(
  { students, courses }: Organization,
  path: (course: Organization['courses'][number]) => string,
): Call {
  const { token, index } = pick(students);
  const offset = Math.floor(Math.random() * COURSES_PER_STUDENT);
  return { token, path: path(courses[(index + offset) % COURSES]!) };
}

const times = new Map<string, number[]>(MIX.map(([, name]) => [name, []]));
const failures = new Map<string, number>();
const count = (what: string) => failures.set(what, (failures.get(what) ?? 0) + 1);

function send(host: string, { method = 'GET', path, token }: Call): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        agent,
        host: server.hostname,
        port: server.port || 80,
        method,
        path,
        headers: { host, cookie: `coderog=${token}`, 'accept-encoding': 'gzip' },
        timeout: 30_000,
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode!));
        response.on('error', reject);
      },
    );
    request.on('timeout', () => request.destroy(new Error('no answer in 30 seconds')));
    request.on('error', reject);
    request.end();
  });
}

const inDatabase = async <T>(work: (client: pg.Client) => Promise<T>): Promise<T> => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
};

const hash = (token: string) => createHash('sha256').update(token).digest();
const newToken = () => randomBytes(32).toString('base64url');

async function prepare(client: pg.Client, number: number): Promise<Organization> {
  const slug = `${run}-${number}`;
  const many = async (text: string, values: unknown[]) =>
    (await client.query<{ id: string }>(text, values)).rows.map(({ id }) => id);
  const [id] = await many(
    `INSERT INTO tenants (cell_id, slug, name, type)
     VALUES ('main', $1, 'Load test', 'institute') RETURNING id`,
    [slug],
  );
  await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [id]);
  await client.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1)', [id]);
  const courses = await many(
    `INSERT INTO courses (tenant_id, title, status)
     SELECT $1, 'Course ' || n, 'published' FROM generate_series(1, $2::int) n RETURNING id`,
    [id, COURSES],
  );
  await client.query(
    `INSERT INTO course_modules (tenant_id, course_id, title, position)
     SELECT $1, course, 'Part ' || n, n FROM unnest($2::uuid[]) course, generate_series(1, 3) n`,
    [id, courses],
  );
  const lessons = (
    await client.query<{ id: string; course_id: string }>(
      `INSERT INTO lessons (tenant_id, course_id, module_id, title, body, published, position)
       SELECT $1, course_id, id, 'Lesson ' || n, repeat('Something worth learning. ', 100), true, n
       FROM course_modules, generate_series(1, $2::int) n RETURNING id, course_id`,
      [id, LESSONS / 3],
    )
  ).rows;
  const people = Array.from({ length: Number(options.students) + 1 }, (_, index) => ({
    id: randomUUID(),
    token: newToken(),
    index,
  }));
  const ids = people.map((person) => person.id);
  const [owner, ...students] = people;
  await client.query(
    `INSERT INTO users (id, tenant_id, display_name, username, status, password_hash)
     SELECT id, $2, 'Student ' || n, 'student-' || n, 'active', 'nobody signs in'
     FROM unnest($1::uuid[]) WITH ORDINALITY AS s (id, n)`,
    [ids, id],
  );
  await client.query(
    `INSERT INTO role_assignments (tenant_id, user_id, preset)
     SELECT $2, id, CASE id WHEN $3 THEN 'owner' ELSE 'student' END FROM unnest($1::uuid[]) id`,
    [ids, id, owner!.id],
  );
  await client.query(
    `INSERT INTO sessions (tenant_id, user_id, token_hash, ip_address, user_agent, expires_at)
     SELECT $3, unnest($1::uuid[]), unnest($2::bytea[]), '192.0.2.1', 'load test',
       now() + interval '1 day'`,
    [ids, people.map(({ token }) => hash(token)), id],
  );
  await client.query(
    `INSERT INTO enrollments (tenant_id, course_id, user_id)
     SELECT $1, ($2::uuid[])[(n + k) % $4::int + 1], student
     FROM unnest($3::uuid[]) WITH ORDINALITY AS s (student, n), generate_series(0, $5::int - 1) k`,
    [id, courses, students.map((student) => student.id), COURSES, COURSES_PER_STUDENT],
  );
  await client.query(
    `WITH made AS (
       INSERT INTO classes (tenant_id, course_id, name, time_zone, starts_on)
       SELECT $1, id, 'Group A', 'Asia/Colombo', current_date - 60 FROM courses
       RETURNING id, tenant_id, course_id
     ), schedule AS (
       INSERT INTO class_schedules (tenant_id, class_id, weekday, start_time, duration_minutes)
       SELECT tenant_id, id, day, '16:00', 90 FROM made, unnest(ARRAY[2, 5]) day
     )
     INSERT INTO class_students (tenant_id, class_id, course_id, user_id)
     SELECT made.tenant_id, made.id, made.course_id, user_id
     FROM made JOIN enrollments USING (course_id)`,
    [id],
  );
  await client.query(
    `INSERT INTO announcements (tenant_id, title, body)
     SELECT $1, 'News ' || n, repeat('Something new. ', 20) FROM generate_series(1, 30) n`,
    [id],
  );
  return {
    id: id!,
    host: `${slug}.${options.domain}`,
    courses: courses.map((course) => ({
      id: course,
      lessons: lessons.filter((lesson) => lesson.course_id === course).map((lesson) => lesson.id),
    })),
    students,
    owner: owner!.token,
  };
}

/** Starts requests at random moments that add up to the rate, like independent people do. */
async function load(organizations: Organization[]): Promise<number> {
  const deck = MIX.flatMap((kind) => Array.from({ length: kind[0] }, () => kind));
  const open = new Set<Promise<void>>();
  const from = performance.now();
  const until = from + (WARM_UP + SECONDS) * 1000;
  let counted = 0;
  for (let next = from; next < until; next += (-Math.log(1 - Math.random()) * 1000) / RATE) {
    const wait = next - performance.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const [, name, make] = pick(deck);
    const organization = pick(organizations);
    const counts = next - from > WARM_UP * 1000;
    if (counts) counted++;
    const work = send(organization.host, make(organization))
      .then(
        (status) => {
          if (status >= 400) count(`${name}: ${status}`);
        },
        (error: Error) => count(`${name}: ${error.message}`),
      )
      .then(() => {
        // From the moment it should have started.
        if (counts) times.get(name)!.push(performance.now() - next);
        open.delete(work);
      });
    open.add(work);
  }
  await Promise.all(open);
  return counted;
}

function report(name: string, list: number[]) {
  const sorted = list.sort((a, b) => a - b);
  const share = (part: number) =>
    String(Math.round(sorted[Math.floor(sorted.length * part)] ?? 0)).padStart(6);
  console.log(
    `${name.padEnd(18)}${String(sorted.length).padStart(7)}${share(0.5)}${share(0.95)}${share(0.99)}`,
  );
  return sorted[Math.floor(sorted.length * 0.95)] ?? 0;
}

try {
  const organizations = await inDatabase(async (client) => {
    const made: Organization[] = [];
    for (let i = 0; i < Number(options.tenants); i++) made.push(await prepare(client, i));
    await client.query('ANALYZE');
    return made;
  });
  console.log(
    `${options.tenants} organizations with ${options.students} students each, ${RATE} requests a second`,
  );
  const counted = await load(organizations);
  console.log(`${'Milliseconds'.padEnd(18)}  count   50%   95%   99%`);
  for (const [name, list] of times) report(name, list);
  const slow = report('everything', [...times.values()].flat());
  console.log(`Sent ${Math.round(counted / SECONDS)} requests a second for ${SECONDS} s`);
  console.log(`Failed requests: ${JSON.stringify(Object.fromEntries(failures))}`);
  if (failures.size > 0 || slow > 500) process.exitCode = 1;
} finally {
  await inDatabase(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM tenants WHERE slug LIKE $1',
      [`${run}-%`],
    );
    for (const { id } of rows) {
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [id]);
      await client.query('DELETE FROM role_assignments');
      await client.query('DELETE FROM tenants WHERE id = $1', [id]);
    }
  });
  agent.destroy();
}

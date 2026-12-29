/**
 * Lets thousands of simulated students take one timed exam together: everyone starts, answers,
 * loses the connection now and then, and hands in. At the end it compares the database with what
 * each student answered. docs/development.md explains how to run it.
 *
 * It makes an organization of its own and deletes it afterwards. Never point it at a server that
 * people use.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { parseArgs } from 'node:util';
import pg from 'pg';

const { values: options } = parseArgs({
  options: {
    students: { type: 'string', default: '10000' },
    /** One address or several, separated by commas. */
    url: { type: 'string', default: 'http://127.0.0.1:3000' },
    domain: { type: 'string', default: 'localhost' },
    /** Seconds. */
    'start-window': { type: 'string', default: '60' },
    'save-every': { type: 'string', default: '30' },
    rounds: { type: 'string', default: '2' },
    /** Tries again for a minute when the server has a problem, as the browser does. */
    retry: { type: 'boolean', default: false },
  },
});
const STUDENTS = Number(options.students);
const START = Number(options['start-window']) * 1000;
const EVERY = Number(options['save-every']) * 1000;
const ROUNDS = Number(options.rounds);
const QUESTIONS = 40;
const ANSWERS_PER_SAVE = 4;
/** Of the saves whose answer never reaches the student, so that they are sent again. */
const LOST = 0.03;

const servers = options.url.split(',').map((url) => new URL(url));
const agents = servers.map(() => new http.Agent({ keepAlive: true, maxSockets: 1000 }));
const slug = `load-${randomBytes(4).toString('hex')}`;
const host = `${slug}.${options.domain}`;

type Kind = 'start' | 'save' | 'hand in';
const times: Record<Kind, number[]> = { start: [], save: [], 'hand in': [] };
const failures = new Map<string, number>();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** When requests failed although they were tried again later. */
const trouble = { first: 0, last: 0, requests: 0 };
async function send(...request: Parameters<typeof sendOnce>): ReturnType<typeof sendOnce> {
  const until = Date.now() + 60_000;
  for (;;) {
    const response = await sendOnce(...request).catch((error: Error) => error);
    const failed = response instanceof Error || (response !== null && response.status >= 500);
    if (failed) {
      trouble.first ||= Date.now();
      trouble.last = Date.now();
      trouble.requests++;
    }
    if (failed && options.retry && Date.now() < until) {
      await pause(500 + Math.random() * 1000);
      continue;
    }
    if (response instanceof Error) throw response;
    return response;
  }
}

/** Null when the connection was lost on purpose. */
function sendOnce(
  student: Student,
  method: string,
  path: string,
  body?: object,
  loseAnswer = false,
): Promise<{ status: number; body: string } | null> {
  const server = servers[student.index % servers.length]!;
  const payload = body && JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        agent: agents[student.index % servers.length],
        host: server.hostname,
        port: server.port || 80,
        method,
        path: `/api/v1/learning${path}`,
        headers: {
          host,
          cookie: `coderog=${student.token}`,
          ...(payload && {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload),
          }),
        },
      },
      (response) => {
        if (loseAnswer) {
          response.destroy();
          resolve(null);
          return;
        }
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (part: string) => (text += part));
        response.on('end', () => resolve({ status: response.statusCode!, body: text }));
        response.on('error', reject);
      },
    );
    request.on('error', reject);
    request.end(payload);
  });
}

/** Counted from the moment the student acts, so waiting for a free connection counts too. */
async function measured<T>(
  kind: Kind,
  work: () => Promise<{ status: number; body: string } | null>,
): Promise<T | null> {
  const from = performance.now();
  try {
    const response = await work();
    if (!response) return null;
    times[kind].push(performance.now() - from);
    if (response.status === 200) return JSON.parse(response.body) as T;
    count(`${kind}: ${response.status}`);
  } catch (error) {
    count(`${kind}: ${(error as Error).message}`);
  }
  return null;
}
const count = (what: string) => failures.set(what, (failures.get(what) ?? 0) + 1);

interface Student {
  index: number;
  id: string;
  token: string;
  attempt?: string;
  answers: Map<string, string>;
}
interface Paper {
  id: string;
  questions: { id: string; options: { id: string }[] }[];
}

async function takeExam(student: Student, exam: string): Promise<void> {
  await pause(Math.random() * START);
  const paper = await measured<Paper>('start', () =>
    send(student, 'POST', `/assessments/${exam}/submissions`),
  );
  if (!paper) return;
  student.attempt = paper.id;
  const path = `/submissions/${paper.id}`;
  await pause(Math.random() * EVERY);
  for (let round = 0; round < ROUNDS; round++) {
    const next = performance.now() + EVERY;
    const answers = Array.from({ length: ANSWERS_PER_SAVE }, () => {
      const question = paper.questions[Math.floor(Math.random() * paper.questions.length)]!;
      const value = question.options[Math.floor(Math.random() * question.options.length)]!.id;
      return { questionId: question.id, value };
    });
    const latest = new Map(answers.map((answer) => [answer.questionId, answer.value]));
    const body = {
      answers: [...latest].map(([questionId, value]) => ({ questionId, value, at: Date.now() })),
    };
    for (const [id, value] of latest) student.answers.set(id, value);
    if (Math.random() < LOST) {
      await send(student, 'PUT', path, body, true).catch(() => null);
      await pause(2000);
    }
    await measured('save', () => send(student, 'PUT', path, body));
    await pause(Math.max(0, next - performance.now()));
  }
  await measured('hand in', () => send(student, 'POST', `${path}/hand-in`));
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

async function prepare(client: pg.Client) {
  const one = async (text: string, values: unknown[]) =>
    (await client.query<{ id: string }>(text, values)).rows[0]!.id;
  const tenant = await one(
    `INSERT INTO tenants (cell_id, slug, name, type)
     VALUES ('main', $1, 'Load test', 'institute') RETURNING id`,
    [slug],
  );
  await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [tenant]);
  await client.query('INSERT INTO tenant_settings (tenant_id) VALUES ($1)', [tenant]);
  const branch = await one(
    `INSERT INTO org_units (tenant_id, kind, name) VALUES ($1, 'branch', 'Main') RETURNING id`,
    [tenant],
  );
  const course = await one(
    `INSERT INTO courses (tenant_id, title, status) VALUES ($1, 'Load', 'published') RETURNING id`,
    [tenant],
  );
  const exam = await one(
    `INSERT INTO assessments (tenant_id, course_id, kind, title, published, time_limit_minutes,
       shuffle, max_points) VALUES ($1, $2, 'quiz', 'Exam', true, 60, true, $3) RETURNING id`,
    [tenant, course, QUESTIONS],
  );
  const content = {
    options: ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      text: `Answer ${id} to this question`,
      correct: id === 'a',
    })),
  };
  await client.query(
    `INSERT INTO questions (tenant_id, course_id, assessment_id, position, kind, text, points, content)
     SELECT $1, $2, $3, n, 'single', 'Question number ' || n || ' ' || repeat('text ', 30), 1, $4
     FROM generate_series(1, $5::int) n`,
    [tenant, course, exam, content, QUESTIONS],
  );
  const students: Student[] = Array.from({ length: STUDENTS }, (_, index) => ({
    index,
    id: randomUUID(),
    token: randomBytes(32).toString('base64url'),
    answers: new Map(),
  }));
  const ids = students.map(({ id }) => id);
  await client.query(
    `INSERT INTO users (id, tenant_id, display_name, username, status, password_hash)
     SELECT id, $2, 'Student ' || n, 'student-' || n, 'active', 'nobody signs in'
     FROM unnest($1::uuid[]) WITH ORDINALITY AS s (id, n)`,
    [ids, tenant],
  );
  await client.query(
    `INSERT INTO role_assignments (tenant_id, user_id, preset, org_unit_id)
     SELECT $2, unnest($1::uuid[]), 'student', $3`,
    [ids, tenant, branch],
  );
  await client.query(
    `INSERT INTO enrollments (tenant_id, course_id, user_id) SELECT $2, $3, unnest($1::uuid[])`,
    [ids, tenant, course],
  );
  await client.query(
    `INSERT INTO sessions (tenant_id, user_id, token_hash, ip_address, user_agent, expires_at)
     SELECT $3, unnest($1::uuid[]), unnest($2::bytea[]), '192.0.2.1', 'load test',
       now() + interval '1 hour'`,
    [ids, students.map(({ token }) => createHash('sha256').update(token).digest()), tenant],
  );
  await client.query('ANALYZE');
  return { tenant, exam, students };
}

/** Every answer that a student gave must be there, with the right points. */
async function check(client: pg.Client, tenant: string, exam: string, students: Student[]) {
  await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [tenant]);
  const { rows } = await client.query<{
    user_id: string;
    status: string;
    points: number;
    answers: Record<string, string> | null;
  }>(
    `SELECT s.user_id, s.status, s.points::float, jsonb_object_agg(a.question_id, a.value)
       FILTER (WHERE a.question_id IS NOT NULL) AS answers
     FROM submissions s LEFT JOIN answers a ON a.submission_id = s.id
     WHERE s.assessment_id = $1 GROUP BY s.id`,
    [exam],
  );
  const stored = new Map(rows.map((row) => [row.user_id, row]));
  const wrong = students.filter(({ id, answers }) => {
    const row = stored.get(id);
    const right = [...answers.values()].filter((value) => value === 'a').length;
    return (
      row?.status !== 'marked' ||
      row.points !== right ||
      Object.keys(row.answers ?? {}).length !== answers.size ||
      [...answers].some(([question, value]) => row.answers![question] !== value)
    );
  });
  return { attempts: rows.length, wrong: wrong.length };
}

function report(kind: Kind) {
  const sorted = times[kind].sort((a, b) => a - b);
  const share = (part: number) => Math.round(sorted[Math.floor(sorted.length * part)] ?? 0);
  console.log(
    `${kind.padEnd(8)} ${String(sorted.length).padStart(6)} requests   half under ${share(0.5)} ms, ` +
      `95% under ${share(0.95)} ms, 99% under ${share(0.99)} ms, slowest ${Math.round(sorted.at(-1) ?? 0)} ms`,
  );
}

try {
  const { tenant, exam, students } = await inDatabase(prepare);
  console.log(
    `${STUDENTS} students start within ${START / 1000} s and save every ${EVERY / 1000} s`,
  );
  await Promise.all(students.map((student) => takeExam(student, exam)));
  const { attempts, wrong } = await inDatabase((client) => check(client, tenant, exam, students));
  (['start', 'save', 'hand in'] as const).forEach(report);
  if (options.retry) {
    console.log(
      `Tried again: ${trouble.requests} requests, during ${(trouble.last - trouble.first) / 1000} s`,
    );
  }
  console.log(`Failed requests: ${JSON.stringify(Object.fromEntries(failures))}`);
  console.log(`Attempts: ${attempts}. Attempts with a missing or wrong answer: ${wrong}`);
  if (failures.size > 0 || wrong > 0 || attempts !== STUDENTS) process.exitCode = 1;
} finally {
  await inDatabase(async (client) => {
    await client.query(
      `SELECT set_config('app.tenant_id', id::text, false) FROM tenants WHERE slug = $1`,
      [slug],
    );
    // Row-level security keeps this to the tenant above. A branch cannot go before its people.
    await client.query('DELETE FROM role_assignments');
    await client.query('DELETE FROM tenants WHERE slug = $1', [slug]);
  });
  agents.forEach((agent) => agent.destroy());
}

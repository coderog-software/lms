-- Assignments, quizzes and exams, the question bank, the work of students and their marks.

CREATE TABLE assessments (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id           uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id           uuid NOT NULL,
  -- Empty: for everyone in the course.
  class_id            uuid,
  kind                text NOT NULL CHECK (kind IN ('assignment', 'quiz')),
  title               text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body                text NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
  published           boolean NOT NULL DEFAULT false,
  opens_at            timestamptz,
  due_at              timestamptz,
  accept_late         boolean NOT NULL DEFAULT true,
  -- For a quiz, always the sum of its questions.
  max_points          numeric(8, 2) NOT NULL DEFAULT 0 CHECK (max_points >= 0),
  time_limit_minutes  integer CHECK (time_limit_minutes BETWEEN 1 AND 1440),
  max_attempts        smallint NOT NULL DEFAULT 1 CHECK (max_attempts BETWEEN 1 AND 20),
  shuffle             boolean NOT NULL DEFAULT false,
  show_results        text NOT NULL DEFAULT 'at_once' CHECK (show_results IN ('at_once', 'after_due')),
  show_answers        boolean NOT NULL DEFAULT true,
  -- Goes up with every change to the questions, so servers know when to load them again.
  paper_version       integer NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (due_at > opens_at),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  -- A class keeps its assessments: it is ended rather than deleted.
  FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes (tenant_id, course_id, id)
);
CREATE INDEX assessments_course_idx ON assessments (tenant_id, course_id);
CREATE INDEX assessments_class_idx ON assessments (tenant_id, class_id) WHERE class_id IS NOT NULL;

-- Without an assessment, a question is in the bank of its course. A quiz has copies of its own, so
-- changing the bank never changes a quiz.
CREATE TABLE questions (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id      uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id      uuid NOT NULL,
  assessment_id  uuid,
  position       integer NOT NULL DEFAULT 0,
  kind           text NOT NULL CHECK (kind IN ('single', 'multiple', 'true_false', 'short', 'essay')),
  text           text NOT NULL CHECK (length(text) BETWEEN 1 AND 5000),
  points         numeric(6, 2) NOT NULL CHECK (points BETWEEN 0 AND 1000),
  explanation    text NOT NULL DEFAULT '' CHECK (length(explanation) <= 2000),
  -- Options and right answers. What is in it depends on the kind.
  content        jsonb NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, assessment_id) REFERENCES assessments (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX questions_bank_idx ON questions (tenant_id, course_id, id) WHERE assessment_id IS NULL;
CREATE INDEX questions_assessment_idx ON questions (tenant_id, assessment_id, position);

-- One student's work: an assignment, or one attempt at a quiz.
CREATE TABLE submissions (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id      uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  assessment_id  uuid NOT NULL,
  user_id        uuid NOT NULL,
  number         smallint NOT NULL DEFAULT 1,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'submitted', 'marked')),
  started_at     timestamptz NOT NULL DEFAULT now(),
  -- When time is up. The server decides, whatever the clock of the student says.
  ends_at        timestamptz,
  submitted_at   timestamptz,
  body           text NOT NULL DEFAULT '' CHECK (length(body) <= 50000),
  points         numeric(8, 2),
  feedback       text NOT NULL DEFAULT '' CHECK (length(feedback) <= 5000),
  marked_by      uuid,
  marked_at      timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, assessment_id, user_id, number),
  CHECK ((status = 'active') = (submitted_at IS NULL)),
  -- No cascade: work that was handed in must not disappear with its assessment.
  FOREIGN KEY (tenant_id, assessment_id) REFERENCES assessments (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, marked_by) REFERENCES users (tenant_id, id) ON DELETE SET NULL (marked_by)
);
CREATE UNIQUE INDEX submissions_one_active_idx ON submissions (tenant_id, assessment_id, user_id)
  WHERE status = 'active';
CREATE INDEX submissions_user_idx ON submissions (tenant_id, user_id);
CREATE INDEX submissions_to_mark_idx ON submissions (tenant_id, assessment_id)
  WHERE status = 'submitted';

CREATE TABLE answers (
  tenant_id      uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  submission_id  uuid NOT NULL,
  question_id    uuid NOT NULL,
  value          jsonb,
  -- When the student gave it, in milliseconds. A save that arrives late cannot undo a newer one.
  given_at       bigint NOT NULL,
  -- Set at once when the system can mark it. Empty: a person has to.
  points         numeric(6, 2),
  feedback       text NOT NULL DEFAULT '' CHECK (length(feedback) <= 5000),
  -- A person marked it, so marking again by the system leaves it alone.
  marked_by      uuid,
  PRIMARY KEY (tenant_id, submission_id, question_id),
  FOREIGN KEY (tenant_id, submission_id) REFERENCES submissions (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, question_id) REFERENCES questions (tenant_id, id),
  FOREIGN KEY (tenant_id, marked_by) REFERENCES users (tenant_id, id) ON DELETE SET NULL (marked_by)
) WITH (fillfactor = 80);
-- Without the tenant first, so that nothing can mistake it for a way to read one attempt.
CREATE INDEX answers_question_idx ON answers (question_id);

-- A file belongs to exactly one thing.
ALTER TABLE files
  ALTER COLUMN lesson_id DROP NOT NULL,
  ADD COLUMN assessment_id uuid,
  ADD COLUMN submission_id uuid,
  ADD CHECK (num_nonnulls(lesson_id, assessment_id, submission_id) = 1),
  ADD FOREIGN KEY (tenant_id, assessment_id) REFERENCES assessments (tenant_id, id),
  ADD FOREIGN KEY (tenant_id, submission_id) REFERENCES submissions (tenant_id, id);
CREATE INDEX files_assessment_idx ON files (tenant_id, assessment_id) WHERE assessment_id IS NOT NULL;
CREATE INDEX files_submission_idx ON files (tenant_id, submission_id) WHERE submission_id IS NOT NULL;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['assessments', 'questions', 'submissions', 'answers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO coderog_app', name);
  END LOOP;
END $$;

-- Exams with sections, questions drawn at random for each student, more kinds of questions, points
-- taken off for wrong answers, rules for single students, practice, and signs of leaving the page.

ALTER TABLE assessments
  -- In practice, students see after each question whether they were right.
  ADD COLUMN mode text NOT NULL DEFAULT 'exam' CHECK (mode IN ('exam', 'practice')),
  -- Empty: anyone it is meant for can start.
  ADD COLUMN access_code text NOT NULL DEFAULT '' CHECK (length(access_code) <= 50),
  ADD COLUMN one_at_a_time boolean NOT NULL DEFAULT false,
  ADD COLUMN watch boolean NOT NULL DEFAULT false,
  ADD COLUMN grade_from text NOT NULL DEFAULT 'best'
    CHECK (grade_from IN ('best', 'last', 'first', 'average')),
  ADD COLUMN pass_percent smallint CHECK (pass_percent BETWEEN 1 AND 100),
  -- What a wrong answer costs, in percent of the points of the question.
  ADD COLUMN penalty_percent numeric(5, 2) NOT NULL DEFAULT 0 CHECK (penalty_percent BETWEEN 0 AND 100);

-- A part of a quiz. Questions without a section come first.
CREATE TABLE quiz_sections (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id        uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  assessment_id    uuid NOT NULL,
  position         integer NOT NULL DEFAULT 0,
  title            text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  -- Also a text that its questions are about.
  body             text NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
  -- How many of its questions each student gets, chosen at random. Empty: all of them.
  draw             smallint CHECK (draw BETWEEN 1 AND 200),
  -- Then all of them are worth the same, so that every student can reach the same points.
  points_each      numeric(6, 2) CHECK (points_each BETWEEN 0 AND 1000),
  -- Empty: as in the rest of the quiz.
  penalty_percent  numeric(5, 2) CHECK (penalty_percent BETWEEN 0 AND 100),
  CHECK ((draw IS NULL) = (points_each IS NULL)),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, assessment_id, id),
  FOREIGN KEY (tenant_id, assessment_id) REFERENCES assessments (tenant_id, id) ON DELETE CASCADE
);

-- Pictures of questions belong to the course, because the bank and many quizzes can show the same one.
ALTER TABLE files
  ADD COLUMN course_id uuid,
  DROP CONSTRAINT files_one_owner,
  ADD CONSTRAINT files_one_owner
    CHECK (num_nonnulls(lesson_id, assessment_id, submission_id, payment_id, course_id) = 1),
  ADD FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id)
    DEFERRABLE INITIALLY IMMEDIATE;
CREATE INDEX files_course_idx ON files (tenant_id, course_id) WHERE course_id IS NOT NULL;

ALTER TABLE questions
  DROP CONSTRAINT questions_kind_check,
  ADD CONSTRAINT questions_kind_check CHECK (kind IN ('single', 'multiple', 'true_false', 'short',
    'numeric', 'matching', 'ordering', 'blanks', 'essay')),
  ADD COLUMN section_id uuid,
  ADD COLUMN topic text NOT NULL DEFAULT '' CHECK (length(topic) <= 100),
  ADD COLUMN difficulty text NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  ADD COLUMN picture_id uuid,
  ADD COLUMN picture_alt text NOT NULL DEFAULT '' CHECK (length(picture_alt) <= 500),
  -- The question was wrong, so everyone who got it has its points.
  ADD COLUMN cancelled boolean NOT NULL DEFAULT false,
  ADD FOREIGN KEY (tenant_id, assessment_id, section_id)
    REFERENCES quiz_sections (tenant_id, assessment_id, id) ON DELETE SET NULL (section_id),
  ADD FOREIGN KEY (tenant_id, picture_id) REFERENCES files (tenant_id, id)
    ON DELETE SET NULL (picture_id);
CREATE INDEX questions_picture_idx ON questions (tenant_id, picture_id) WHERE picture_id IS NOT NULL;
CREATE INDEX questions_section_idx ON questions (tenant_id, section_id) WHERE section_id IS NOT NULL;

-- The questions that were drawn for this attempt. Empty: all questions of the quiz.
ALTER TABLE submissions ADD COLUMN question_ids uuid[];
-- Practice: the student has seen the solution, so the answer stays as it is.
ALTER TABLE answers ADD COLUMN checked boolean NOT NULL DEFAULT false;

-- Other times or more attempts for one student. An empty value means the same as for everyone.
CREATE TABLE assessment_exceptions (
  tenant_id           uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  assessment_id       uuid NOT NULL,
  user_id             uuid NOT NULL,
  opens_at            timestamptz,
  due_at              timestamptz,
  time_limit_minutes  integer CHECK (time_limit_minutes BETWEEN 1 AND 1440),
  max_attempts        smallint CHECK (max_attempts BETWEEN 1 AND 20),
  PRIMARY KEY (tenant_id, assessment_id, user_id),
  FOREIGN KEY (tenant_id, assessment_id) REFERENCES assessments (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX assessment_exceptions_user_idx ON assessment_exceptions (tenant_id, user_id);

-- What the student did beside answering, if the quiz watches for it. A sign, never a proof.
CREATE TABLE submission_events (
  tenant_id      uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  submission_id  uuid NOT NULL,
  -- In milliseconds, as for answers.
  at             bigint NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('left', 'copied', 'pasted')),
  seconds        integer NOT NULL DEFAULT 0 CHECK (seconds >= 0),
  PRIMARY KEY (tenant_id, submission_id, at, kind),
  FOREIGN KEY (tenant_id, submission_id) REFERENCES submissions (tenant_id, id) ON DELETE CASCADE
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['quiz_sections', 'assessment_exceptions', 'submission_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO coderog_app', name);
  END LOOP;
END $$;

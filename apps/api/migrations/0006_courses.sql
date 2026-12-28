-- Courses, lessons, files, enrollment and progress. Every key includes tenant_id.

CREATE TABLE courses (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- Empty: a course of the whole organization.
  org_unit_id  uuid,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  subject      text NOT NULL DEFAULT '' CHECK (length(subject) <= 100),
  summary      text NOT NULL DEFAULT '' CHECK (length(summary) <= 2000),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  -- Shown to visitors on the first page.
  listed       boolean NOT NULL DEFAULT false,
  -- Students may join by themselves.
  self_enroll  boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES org_units (tenant_id, id)
);
CREATE INDEX courses_unit_idx ON courses (tenant_id, org_unit_id);
CREATE INDEX courses_listed_idx ON courses (tenant_id) WHERE listed AND status = 'published';

CREATE TABLE course_teachers (
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id  uuid NOT NULL,
  user_id    uuid NOT NULL,
  PRIMARY KEY (tenant_id, course_id, user_id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX course_teachers_user_idx ON course_teachers (tenant_id, user_id);

CREATE TABLE course_modules (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id  uuid NOT NULL,
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  position   integer NOT NULL,
  UNIQUE (tenant_id, course_id, id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE lessons (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id   uuid NOT NULL,
  module_id   uuid NOT NULL,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body        text NOT NULL DEFAULT '' CHECK (length(body) <= 100000),
  video_url   text CHECK (length(video_url) <= 500),
  published   boolean NOT NULL DEFAULT false,
  position    integer NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  -- A lesson's section is always in the same course.
  FOREIGN KEY (tenant_id, course_id, module_id)
    REFERENCES course_modules (tenant_id, course_id, id) ON DELETE CASCADE
);
CREATE INDEX lessons_module_idx ON lessons (tenant_id, course_id, module_id);

-- The content is in file storage, under <tenant_id>/<id>. No cascade from lessons: deleting a row
-- without its stored content would leave the content behind for good.
CREATE TABLE files (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  lesson_id   uuid NOT NULL,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  mime_type   text NOT NULL,
  size        bigint NOT NULL CHECK (size > 0),
  ready       boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, lesson_id) REFERENCES lessons (tenant_id, id)
);
CREATE INDEX files_lesson_idx ON files (tenant_id, lesson_id);
CREATE INDEX files_unfinished_idx ON files (tenant_id, created_at) WHERE NOT ready;

CREATE TABLE enrollments (
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id    uuid NOT NULL,
  user_id      uuid NOT NULL,
  -- Removed students keep their progress, in case they come back.
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  enrolled_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, course_id, user_id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX enrollments_user_idx ON enrollments (tenant_id, user_id);

CREATE TABLE lesson_progress (
  tenant_id     uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  lesson_id     uuid NOT NULL,
  completed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, lesson_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lesson_id) REFERENCES lessons (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX lesson_progress_lesson_idx ON lesson_progress (tenant_id, lesson_id);

-- Personal details, apart from the account itself, so that few queries ever touch them.
CREATE TABLE profiles (
  tenant_id       uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  user_id         uuid NOT NULL,
  phone           text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  birth_date      date,
  school          text NOT NULL DEFAULT '' CHECK (length(school) <= 200),
  grade           text NOT NULL DEFAULT '' CHECK (length(grade) <= 100),
  guardian_name   text NOT NULL DEFAULT '' CHECK (length(guardian_name) <= 200),
  guardian_phone  text NOT NULL DEFAULT '' CHECK (length(guardian_phone) <= 40),
  notes           text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);

-- Lets a parent's account see how a student is doing.
CREATE TABLE guardianships (
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  guardian_id  uuid NOT NULL,
  student_id   uuid NOT NULL,
  PRIMARY KEY (tenant_id, guardian_id, student_id),
  FOREIGN KEY (tenant_id, guardian_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, student_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  CHECK (guardian_id <> student_id)
);
CREATE INDEX guardianships_student_idx ON guardianships (tenant_id, student_id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['courses', 'course_teachers', 'course_modules', 'lessons', 'files',
    'enrollments', 'lesson_progress', 'profiles', 'guardianships'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO coderog_app', name);
  END LOOP;
END $$;

-- Classes with weekly timetables, their dated lessons, attendance and announcements.

CREATE TABLE classes (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id        uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id        uuid NOT NULL,
  -- Empty: a class of the whole organization.
  org_unit_id      uuid,
  name             text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  -- The timetable is on this wall clock, so a lesson at 9 stays at 9 when the clocks change.
  time_zone        text NOT NULL,
  starts_on        date NOT NULL,
  ends_on          date CHECK (ends_on >= starts_on),
  meeting_kind     text NOT NULL DEFAULT 'none' CHECK (meeting_kind IN ('none', 'jitsi', 'link')),
  meeting_url      text CHECK (length(meeting_url) <= 1000),
  meeting_room     text,
  -- Dated lessons exist up to this day. More are added when someone looks further ahead.
  sessions_until   date,
  -- When the timetable last changed. Lessons before that are history and are never added again.
  scheduled_since  timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, course_id, id),
  CHECK (meeting_kind <> 'link' OR meeting_url IS NOT NULL),
  CHECK (meeting_kind <> 'jitsi' OR meeting_room IS NOT NULL),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES org_units (tenant_id, id)
);
CREATE INDEX classes_unit_idx ON classes (tenant_id, org_unit_id);

CREATE TABLE class_teachers (
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  class_id   uuid NOT NULL,
  user_id    uuid NOT NULL,
  PRIMARY KEY (tenant_id, class_id, user_id),
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX class_teachers_user_idx ON class_teachers (tenant_id, user_id);

-- A student of a class is always enrolled in its course. Someone who is removed from the course
-- stays listed here, but no longer counts until they come back.
CREATE TABLE class_students (
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  class_id   uuid NOT NULL,
  user_id    uuid NOT NULL,
  course_id  uuid NOT NULL,
  PRIMARY KEY (tenant_id, class_id, user_id),
  FOREIGN KEY (tenant_id, course_id, class_id)
    REFERENCES classes (tenant_id, course_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id, user_id)
    REFERENCES enrollments (tenant_id, course_id, user_id) ON DELETE CASCADE
);
CREATE INDEX class_students_user_idx ON class_students (tenant_id, user_id);
CREATE INDEX class_students_enrollment_idx ON class_students (tenant_id, course_id, user_id);

CREATE TABLE class_schedules (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id         uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  class_id          uuid NOT NULL,
  -- Monday is 1 and Sunday is 7.
  weekday           smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time        time NOT NULL,
  duration_minutes  smallint NOT NULL CHECK (duration_minutes BETWEEN 5 AND 720),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, class_id, weekday, start_time),
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE class_sessions (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id        uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  class_id         uuid NOT NULL,
  -- The line of the timetable and the day that made this lesson. They stay when it moves.
  schedule_id      uuid,
  occurrence_date  date,
  extra            boolean NOT NULL DEFAULT false,
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL CHECK (ends_at > starts_at),
  status           text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled')),
  moved            boolean NOT NULL DEFAULT false,
  note             text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, schedule_id, occurrence_date),
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, schedule_id)
    REFERENCES class_schedules (tenant_id, id) ON DELETE SET NULL (schedule_id)
);
CREATE INDEX class_sessions_class_idx ON class_sessions (tenant_id, class_id, starts_at);

-- No cascade from lessons: attendance is a record that a changed timetable must not remove.
CREATE TABLE attendance_records (
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  session_id  uuid NOT NULL,
  user_id     uuid NOT NULL,
  status      text NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
  marked_by   uuid,
  marked_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, session_id, user_id),
  FOREIGN KEY (tenant_id, session_id) REFERENCES class_sessions (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, marked_by) REFERENCES users (tenant_id, id) ON DELETE SET NULL (marked_by)
);
CREATE INDEX attendance_records_user_idx ON attendance_records (tenant_id, user_id);

CREATE TABLE announcements (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- For one class, or for one place and everything below it. Neither: for everyone.
  class_id     uuid,
  org_unit_id  uuid,
  author_id    uuid,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 10000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (class_id IS NULL OR org_unit_id IS NULL),
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES org_units (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, author_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (author_id)
);
CREATE INDEX announcements_newest_idx ON announcements (tenant_id, id);
CREATE INDEX announcements_class_idx ON announcements (tenant_id, class_id);
CREATE INDEX announcements_unit_idx ON announcements (tenant_id, org_unit_id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['classes', 'class_teachers', 'class_students', 'class_schedules',
    'class_sessions', 'attendance_records', 'announcements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO coderog_app', name);
  END LOOP;
END $$;

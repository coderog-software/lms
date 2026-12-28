-- Messages by email, SMS and WhatsApp, report cards and certificates.

-- --- Background work ------------------------------------------------------------------------

-- Work can wait for a while, and a large mailing lets everything else pass. Lower goes first.
ALTER TABLE jobs ADD COLUMN priority smallint NOT NULL DEFAULT 0;
DROP INDEX jobs_ready_idx;
CREATE INDEX jobs_ready_idx ON jobs (priority, run_at) WHERE failed_at IS NULL;

DROP FUNCTION enqueue_job(text, jsonb);
CREATE FUNCTION enqueue_job(p_type text, p_payload jsonb, p_delay_seconds integer DEFAULT 0,
                            p_priority integer DEFAULT 0) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  IF public.current_tenant_id() IS NULL THEN RAISE EXCEPTION 'No tenant is set for this job'; END IF;
  INSERT INTO public.jobs (tenant_id, type, payload, run_at, priority)
  VALUES (public.current_tenant_id(), p_type, p_payload,
          now() + p_delay_seconds * interval '1 second', p_priority);
END $$;
REVOKE ALL ON FUNCTION enqueue_job(text, jsonb, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_job(text, jsonb, integer, integer) TO coderog_app, coderog_platform;

CREATE OR REPLACE FUNCTION claim_job(p_cell_id text)
RETURNS TABLE (id uuid, type text, payload jsonb, attempts integer,
               tenant_id uuid, slug text, name text, tenant_type text, status text, cell_id text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH next AS (
    SELECT j.id FROM public.jobs j LEFT JOIN public.tenants t ON t.id = j.tenant_id
    WHERE j.failed_at IS NULL AND j.run_at <= now()
      AND (j.tenant_id IS NULL OR (t.status = 'active' AND t.cell_id = p_cell_id))
    ORDER BY j.priority, j.run_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED
  ), claimed AS (
    UPDATE public.jobs j SET run_at = now() + interval '5 minutes', attempts = j.attempts + 1
    FROM next WHERE j.id = next.id RETURNING j.*
  )
  SELECT c.id, c.type, c.payload, c.attempts, t.id, t.slug, t.name, t.type, t.status, t.cell_id
  FROM claimed c LEFT JOIN public.tenants t ON t.id = c.tenant_id
$$;

-- --- Messages -------------------------------------------------------------------------------

-- How a person wants to hear from the organization.
CREATE TABLE contact_settings (
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  user_id     uuid NOT NULL,
  -- With the country code, such as +94771234567.
  phone       text CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  email       boolean NOT NULL DEFAULT true,
  -- Off until the person, or the office for them, says yes.
  sms         boolean NOT NULL DEFAULT false,
  whatsapp    boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id),
  CHECK (phone IS NOT NULL OR NOT (sms OR whatsapp)),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);

-- The organization's own accounts for SMS and WhatsApp.
CREATE TABLE message_channels (
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  channel    text NOT NULL CHECK (channel IN ('sms', 'whatsapp')),
  provider   text NOT NULL,
  enabled    boolean NOT NULL DEFAULT false,
  settings   jsonb NOT NULL DEFAULT '{}',
  -- Encrypted with APP_KEY.
  secret     bytea,
  PRIMARY KEY (tenant_id, channel),
  CHECK (NOT enabled OR secret IS NOT NULL)
);

-- Which channels carry which kind of message. No row: email only.
CREATE TABLE message_rules (
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  kind       text NOT NULL,
  channels   text[] NOT NULL CHECK (channels <@ ARRAY['email', 'sms', 'whatsapp']),
  PRIMARY KEY (tenant_id, kind)
);

-- The organization's own words. No row: the words that come with the system.
CREATE TABLE message_templates (
  tenant_id      uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  kind           text NOT NULL,
  locale         text NOT NULL,
  email_subject  text NOT NULL CHECK (length(email_subject) BETWEEN 1 AND 200),
  email_text     text NOT NULL CHECK (length(email_text) BETWEEN 1 AND 5000),
  sms_text       text NOT NULL CHECK (length(sms_text) BETWEEN 1 AND 500),
  PRIMARY KEY (tenant_id, kind, locale)
);

-- Everything that goes out, for one person through one channel. Removed after some months.
CREATE TABLE messages (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- What it is about, for whom and how. Nobody hears the same thing twice.
  key          text NOT NULL,
  kind         text NOT NULL,
  channel      text NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp')),
  user_id      uuid NOT NULL,
  address      text NOT NULL,
  locale       text NOT NULL,
  subject      text NOT NULL DEFAULT '',
  body         text NOT NULL,
  link         text NOT NULL DEFAULT '',
  -- The values for a WhatsApp template, in order.
  params       text[] NOT NULL DEFAULT '{}',
  -- `sending` is written before the other service is called. If the server stops at that moment,
  -- nobody knows whether it arrived, and it is not sent again by itself.
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  attempts     smallint NOT NULL DEFAULT 0,
  next_try_at  timestamptz NOT NULL DEFAULT now(),
  error        text NOT NULL DEFAULT '',
  -- The number of the message at the service that sent it.
  reference    text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz,
  UNIQUE (tenant_id, key),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX messages_queue_idx ON messages (tenant_id, next_try_at) WHERE status = 'queued';
CREATE INDEX messages_sending_idx ON messages (tenant_id, next_try_at) WHERE status = 'sending';
CREATE INDEX messages_failed_idx ON messages (tenant_id, id) WHERE status = 'failed';
CREATE INDEX messages_newest_idx ON messages (tenant_id, id);
CREATE INDEX messages_user_idx ON messages (tenant_id, user_id);

-- 1: due soon. 2: too late. 3: a week too late.
ALTER TABLE invoices ADD COLUMN reminded smallint NOT NULL DEFAULT 0;

-- --- Report cards and certificates ----------------------------------------------------------

CREATE TABLE report_settings (
  tenant_id         uuid PRIMARY KEY REFERENCES tenants (id) ON DELETE CASCADE,
  -- [{"grade": "A", "from": 75}, ...], highest first.
  grades            jsonb NOT NULL,
  certificate_title text NOT NULL DEFAULT '' CHECK (length(certificate_title) <= 100),
  certificate_text  text NOT NULL DEFAULT '' CHECK (length(certificate_text) <= 500),
  signer_name       text NOT NULL DEFAULT '' CHECK (length(signer_name) <= 100),
  signer_role       text NOT NULL DEFAULT '' CHECK (length(signer_role) <= 100)
);

CREATE TABLE terms (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- Empty: for the whole organization.
  org_unit_id   uuid,
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  starts_on     date NOT NULL,
  ends_on       date NOT NULL,
  -- `publishing`: the worker is making the report cards.
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'publishing', 'published')),
  -- Goes up with every publishing, so that an older run stops by itself.
  run           integer NOT NULL DEFAULT 0,
  published_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (ends_on >= starts_on AND ends_on <= starts_on + 731),
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES org_units (tenant_id, id)
);
CREATE INDEX terms_unit_idx ON terms (tenant_id, org_unit_id);

-- What teachers write about a student in one course.
CREATE TABLE report_comments (
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  term_id     uuid NOT NULL,
  course_id   uuid NOT NULL,
  student_id  uuid NOT NULL,
  text        text NOT NULL CHECK (length(text) BETWEEN 1 AND 1000),
  author_id   uuid,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, term_id, course_id, student_id),
  FOREIGN KEY (tenant_id, term_id) REFERENCES terms (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, student_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, author_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (author_id)
);
CREATE INDEX report_comments_course_idx ON report_comments (tenant_id, course_id);
CREATE INDEX report_comments_student_idx ON report_comments (tenant_id, student_id);

-- A copy of everything at the moment of publishing. Later marks do not change it.
CREATE TABLE report_cards (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  term_id     uuid NOT NULL,
  student_id  uuid NOT NULL,
  run         integer NOT NULL,
  content     jsonb NOT NULL,
  UNIQUE (tenant_id, term_id, student_id),
  FOREIGN KEY (tenant_id, term_id) REFERENCES terms (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, student_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX report_cards_student_idx ON report_cards (tenant_id, student_id);

-- The names stay as they were, also when the course or the student is gone.
CREATE TABLE certificates (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id      uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- Printed on it. Whoever has the code can check it.
  code           text NOT NULL,
  student_id     uuid,
  course_id      uuid,
  student_name   text NOT NULL,
  course_title   text NOT NULL,
  title          text NOT NULL DEFAULT '',
  text           text NOT NULL DEFAULT '',
  signer_name    text NOT NULL DEFAULT '',
  signer_role    text NOT NULL DEFAULT '',
  issued_on      date NOT NULL,
  revoked_at     timestamptz,
  revoke_reason  text NOT NULL DEFAULT '' CHECK (length(revoke_reason) <= 300),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, student_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (student_id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE SET NULL (course_id)
);
CREATE INDEX certificates_student_idx ON certificates (tenant_id, student_id);
CREATE UNIQUE INDEX certificates_one_idx ON certificates (tenant_id, course_id, student_id)
  WHERE revoked_at IS NULL;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['contact_settings', 'message_channels', 'message_rules',
    'message_templates', 'messages', 'report_settings', 'terms', 'report_comments', 'report_cards',
    'certificates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', name);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON message_templates, messages, terms, report_comments,
  report_cards TO coderog_app;
GRANT SELECT, INSERT, UPDATE ON contact_settings, message_channels, message_rules, report_settings,
  certificates TO coderog_app;

-- For totals over a period.
CREATE INDEX class_sessions_time_idx ON class_sessions (tenant_id, starts_at);
CREATE INDEX submissions_marked_idx ON submissions (tenant_id, marked_at) WHERE status = 'marked';

-- Plans that exist already keep everything that organizations can use today.
UPDATE plans SET features = array_append(features, 'messaging') WHERE NOT 'messaging' = ANY (features);

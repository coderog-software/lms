-- Platform administration: its own accounts, sign-up and activity log. The server uses a separate
-- database role for it, so code that serves tenants can never reach these tables.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'coderog_platform') THEN
    RAISE EXCEPTION 'The database role coderog_platform is missing. See Upgrades in docs/hosting.md';
  END IF;
END $$;

-- Only platform administrators see the note.
ALTER TABLE tenants ADD COLUMN status_note text NOT NULL DEFAULT '' CHECK (length(status_note) <= 500);
CREATE INDEX tenants_status_idx ON tenants (status, id DESC);

CREATE TABLE platform_settings (
  id           boolean PRIMARY KEY DEFAULT true CHECK (id),
  signup_open  boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_settings DEFAULT VALUES;

CREATE TABLE platform_admins (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  display_name     text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  email            text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 254),
  role             text NOT NULL CHECK (role IN ('super_admin', 'platform_admin')),
  status           text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  password_hash    text,
  totp_secret      bytea,
  totp_enabled_at  timestamptz,
  totp_last_step   bigint NOT NULL DEFAULT 0,
  last_login_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'active' OR password_hash IS NOT NULL)
);

CREATE TABLE platform_sessions (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  admin_id      uuid NOT NULL REFERENCES platform_admins (id) ON DELETE CASCADE,
  token_hash    bytea NOT NULL UNIQUE,
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);
CREATE INDEX platform_sessions_admin_idx ON platform_sessions (admin_id);

CREATE TABLE platform_tokens (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  admin_id    uuid NOT NULL REFERENCES platform_admins (id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('set_password', 'login_challenge')),
  token_hash  bytea NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL
);
CREATE INDEX platform_tokens_admin_idx ON platform_tokens (admin_id);

CREATE TABLE platform_recovery_codes (
  admin_id   uuid NOT NULL REFERENCES platform_admins (id) ON DELETE CASCADE,
  code_hash  bytea NOT NULL,
  PRIMARY KEY (admin_id, code_hash)
);

CREATE TABLE platform_rate_limits (
  key         text PRIMARY KEY,
  hits        integer NOT NULL,
  expires_at  timestamptz NOT NULL
);
CREATE INDEX platform_rate_limits_expiry_idx ON platform_rate_limits (expires_at);

-- Requests to open an organization, until the email address is confirmed. Removed after a day.
CREATE TABLE platform_signups (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  request     jsonb NOT NULL,
  token_hash  bytea UNIQUE,
  expires_at  timestamptz NOT NULL
);
CREATE INDEX platform_signups_expiry_idx ON platform_signups (expires_at);

CREATE TABLE platform_audit_logs (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  action       text NOT NULL,
  actor_id     uuid,
  actor_name   text,
  target_id    uuid,
  target_name  text,
  details      jsonb NOT NULL DEFAULT '{}',
  ip_address   text,
  request_id   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Totals only. The platform role cannot read the people behind them.
CREATE FUNCTION tenant_usage(p_tenant_id uuid)
RETURNS TABLE (active_people integer, invited_people integer, branches integer, last_login_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE previous text := current_setting('app.tenant_id', true);
BEGIN
  -- Row-level security applies to this function too, so it looks at one tenant at a time.
  PERFORM set_config('app.tenant_id', p_tenant_id::text, true);
  RETURN QUERY SELECT
    (SELECT count(*)::integer FROM public.users u WHERE u.status = 'active'),
    (SELECT count(*)::integer FROM public.users u WHERE u.status = 'invited'),
    (SELECT count(*)::integer FROM public.org_units o WHERE o.kind = 'branch'),
    (SELECT max(u.last_login_at) FROM public.users u);
  PERFORM set_config('app.tenant_id', COALESCE(previous, ''), true);
END $$;
REVOKE ALL ON FUNCTION tenant_usage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenant_usage(uuid) TO coderog_platform;

-- A tenant's name and type live in the platform's table. These reach the current tenant's row only.
CREATE FUNCTION current_tenant_details() RETURNS TABLE (name text, type text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT t.name, t.type FROM public.tenants t WHERE t.id = public.current_tenant_id() $$;

CREATE FUNCTION update_current_tenant(p_name text, p_type text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ UPDATE public.tenants SET name = p_name, type = p_type, updated_at = now()
      WHERE id = public.current_tenant_id() $$;
REVOKE ALL ON FUNCTION current_tenant_details(), update_current_tenant(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_tenant_details(), update_current_tenant(text, text) TO coderog_app;

-- Small logos are kept here, so a new installation needs no file storage.
CREATE TABLE tenant_logos (
  tenant_id   uuid PRIMARY KEY REFERENCES tenants (id) ON DELETE CASCADE,
  mime_type   text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  content     bytea NOT NULL CHECK (octet_length(content) <= 262144),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tenant_logos ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_logos FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_logos
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_logos TO coderog_app;

-- Work for the platform itself has no tenant.
ALTER TABLE jobs ALTER COLUMN tenant_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION enqueue_job(p_type text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  IF public.current_tenant_id() IS NULL THEN RAISE EXCEPTION 'No tenant is set for this job'; END IF;
  INSERT INTO public.jobs (tenant_id, type, payload)
  VALUES (public.current_tenant_id(), p_type, p_payload);
END $$;

CREATE FUNCTION enqueue_platform_job(p_type text, p_payload jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ INSERT INTO public.jobs (tenant_id, type, payload) VALUES (NULL, p_type, p_payload) $$;
REVOKE ALL ON FUNCTION enqueue_platform_job(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_platform_job(text, jsonb), enqueue_job(text, jsonb) TO coderog_platform;

CREATE OR REPLACE FUNCTION claim_job(p_cell_id text)
RETURNS TABLE (id uuid, type text, payload jsonb, attempts integer,
               tenant_id uuid, slug text, name text, tenant_type text, status text, cell_id text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH next AS (
    SELECT j.id FROM public.jobs j LEFT JOIN public.tenants t ON t.id = j.tenant_id
    WHERE j.failed_at IS NULL AND j.run_at <= now()
      AND (j.tenant_id IS NULL OR (t.status = 'active' AND t.cell_id = p_cell_id))
    ORDER BY j.run_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED
  ), claimed AS (
    UPDATE public.jobs j SET run_at = now() + interval '5 minutes', attempts = j.attempts + 1
    FROM next WHERE j.id = next.id RETURNING j.*
  )
  SELECT c.id, c.type, c.payload, c.attempts, t.id, t.slug, t.name, t.type, t.status, t.cell_id
  FROM claimed c LEFT JOIN public.tenants t ON t.id = c.tenant_id
$$;

GRANT USAGE ON SCHEMA public TO coderog_platform;
GRANT SELECT ON cells, tenant_domains TO coderog_platform;
GRANT SELECT, INSERT, UPDATE ON tenants TO coderog_platform;
GRANT SELECT, UPDATE ON platform_settings TO coderog_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  platform_admins, platform_sessions, platform_tokens, platform_recovery_codes,
  platform_rate_limits, platform_signups TO coderog_platform;
-- Append-only, like the tenants' own logs.
GRANT SELECT, INSERT ON platform_audit_logs TO coderog_platform;
-- Enough to open a new organization, but not to read one.
GRANT INSERT ON tenant_settings, org_units, users, role_assignments, user_tokens TO coderog_platform;
GRANT SELECT (id) ON org_units, users TO coderog_platform;

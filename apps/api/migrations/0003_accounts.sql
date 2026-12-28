-- Accounts belong to one tenant. The same email address in two tenants is two accounts.

ALTER TABLE tenant_settings ADD COLUMN staff_two_factor_required boolean NOT NULL DEFAULT false;

CREATE TABLE users (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id         uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  display_name      text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  email             text CHECK (email = lower(email) AND length(email) <= 254),
  username          text CHECK (username = lower(username) AND username !~ '@' AND length(username) <= 64),
  locale            text,
  status            text NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
  password_hash     text,
  -- Encrypted with APP_KEY. Set during setup; in use only once totp_enabled_at is set.
  totp_secret       bytea,
  totp_enabled_at   timestamptz,
  -- The time step of the last accepted code, so a code works once.
  totp_last_step    bigint NOT NULL DEFAULT 0,
  last_login_at     timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, email),
  UNIQUE (tenant_id, username),
  CHECK (email IS NOT NULL OR username IS NOT NULL),
  CHECK (status <> 'active' OR password_hash IS NOT NULL)
);

-- Tokens are random, so a plain SHA-256 is enough to make a stolen copy of this table useless.
CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL,
  user_id       uuid NOT NULL,
  token_hash    bytea NOT NULL,
  ip_address    text NOT NULL,
  user_agent    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  UNIQUE (tenant_id, token_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX sessions_user_idx ON sessions (tenant_id, user_id);

CREATE TABLE user_tokens (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL,
  user_id     uuid NOT NULL,
  purpose     text NOT NULL CHECK (purpose IN ('set_password', 'login_challenge')),
  token_hash  bytea NOT NULL,
  expires_at  timestamptz NOT NULL,
  UNIQUE (tenant_id, token_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX user_tokens_user_idx ON user_tokens (tenant_id, user_id);

CREATE TABLE recovery_codes (
  tenant_id  uuid NOT NULL,
  user_id    uuid NOT NULL,
  code_hash  bytea NOT NULL,
  PRIMARY KEY (tenant_id, user_id, code_hash),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);

-- Custom roles only. Preset roles live in code, so an upgrade can extend them.
CREATE TABLE roles (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  description  text NOT NULL DEFAULT '',
  permissions  text[] NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX roles_name_idx ON roles (tenant_id, lower(name));

CREATE TABLE role_assignments (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL,
  user_id      uuid NOT NULL,
  preset       text,
  role_id      uuid,
  -- NULL: the whole organization. Otherwise this unit and everything below it.
  org_unit_id  uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((preset IS NULL) <> (role_id IS NULL)),
  CHECK (preset NOT IN ('owner', 'admin') OR org_unit_id IS NULL),
  UNIQUE NULLS NOT DISTINCT (tenant_id, user_id, preset, role_id, org_unit_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles (tenant_id, id),
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES org_units (tenant_id, id)
);
CREATE INDEX role_assignments_unit_idx ON role_assignments (tenant_id, org_unit_id);
CREATE INDEX role_assignments_role_idx ON role_assignments (tenant_id, role_id);

-- Counts failures in a time window. Shared by all application servers.
CREATE TABLE rate_limits (
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  key         text NOT NULL,
  hits        integer NOT NULL,
  expires_at  timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, key)
);
CREATE INDEX rate_limits_expiry_idx ON rate_limits (tenant_id, expires_at);

-- No foreign keys to users: the log must outlive the people in it.
CREATE TABLE audit_logs (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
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
CREATE INDEX audit_logs_list_idx ON audit_logs (tenant_id, id DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['users', 'sessions', 'user_tokens', 'recovery_codes', 'roles',
                           'role_assignments', 'rate_limits', 'audit_logs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  users, sessions, user_tokens, recovery_codes, roles, role_assignments, rate_limits TO coderog_app;
-- Append-only: the application cannot change or remove what it has recorded.
GRANT SELECT, INSERT ON audit_logs TO coderog_app;

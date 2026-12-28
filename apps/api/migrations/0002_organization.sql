-- Tenant-owned tables. Each one has tenant_id, forced row-level security, and
-- foreign keys that include tenant_id. test/schema.test.ts enforces this.

-- The tenant for the current transaction, or NULL. NULL matches no rows.
CREATE FUNCTION current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE TABLE tenant_settings (
  tenant_id        uuid PRIMARY KEY REFERENCES tenants (id) ON DELETE CASCADE,
  default_locale   text NOT NULL DEFAULT 'en',
  enabled_locales  text[] NOT NULL DEFAULT '{en}',
  time_zone        text NOT NULL DEFAULT 'UTC',
  currency         char(3) NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  primary_color    text NOT NULL DEFAULT '#1d4ed8' CHECK (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  logo_url         text,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (default_locale = ANY (enabled_locales))
);

-- Countries, regions and branches form one tree. Empty overrides are inherited.
CREATE TABLE org_units (
  id            uuid NOT NULL DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  parent_id     uuid,
  kind          text NOT NULL CHECK (kind IN ('country', 'region', 'branch')),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  country_code  char(2) CHECK (country_code ~ '^[A-Z]{2}$'),
  time_zone     text,
  currency      char(3) CHECK (currency ~ '^[A-Z]{3}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES org_units (tenant_id, id),
  CHECK (parent_id IS DISTINCT FROM id)
);
CREATE INDEX org_units_parent_idx ON org_units (tenant_id, parent_id);

ALTER TABLE tenant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_settings
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

ALTER TABLE org_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_units FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON org_units
  USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_settings, org_units TO coderog_app;

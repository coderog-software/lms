-- API keys, webhooks, plugins with their settings, meetings made by a service, and custom domains.

-- --- API keys -------------------------------------------------------------------------------

-- For other systems. A key acts for the person who made it, and never does more than that person.
CREATE TABLE api_keys (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  -- The key itself is shown once. The first letters help to recognize it.
  token_hash    bytea NOT NULL UNIQUE,
  prefix        text NOT NULL,
  permissions   text[] NOT NULL CHECK (cardinality(permissions) > 0),
  read_only     boolean NOT NULL DEFAULT false,
  expires_at    timestamptz,
  last_used_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX api_keys_user_idx ON api_keys (tenant_id, user_id);

-- --- Webhooks -------------------------------------------------------------------------------

CREATE TABLE webhooks (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id      uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  url            text NOT NULL CHECK (length(url) <= 1000),
  -- Encrypted with APP_KEY.
  secret         bytea NOT NULL,
  events         text[] NOT NULL CHECK (cardinality(events) > 0),
  enabled        boolean NOT NULL DEFAULT true,
  -- Why the system turned it off by itself.
  stop_reason    text NOT NULL DEFAULT '',
  -- Since when nothing has arrived. Empty again after the first success.
  failing_since  timestamptz,
  -- One worker at a time sends to one address.
  busy_until     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

-- What happened, for one webhook. Holds ids only. Removed after a month.
CREATE TABLE webhook_deliveries (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  webhook_id   uuid NOT NULL,
  type         text NOT NULL,
  data         jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  attempts     smallint NOT NULL DEFAULT 0,
  next_try_at  timestamptz NOT NULL DEFAULT now(),
  -- The last answer: a status of HTTP, or what went wrong.
  answer       text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, webhook_id) REFERENCES webhooks (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX webhook_deliveries_newest_idx ON webhook_deliveries (tenant_id, webhook_id, id);
CREATE INDEX webhook_deliveries_queue_idx ON webhook_deliveries (tenant_id, webhook_id, next_try_at)
  WHERE status = 'queued';

-- --- Plugins --------------------------------------------------------------------------------

-- What an organization entered for Zoom, Google Meet or a plugin of the server's operator.
CREATE TABLE integrations (
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  key         text NOT NULL,
  enabled     boolean NOT NULL DEFAULT false,
  settings    jsonb NOT NULL DEFAULT '{}',
  -- All secret fields together, encrypted with APP_KEY.
  secrets     bytea,
  -- Who signed in at the other service, where that is needed.
  connected   text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key)
);

-- An SMS service from a plugin has its secret in `integrations`.
ALTER TABLE message_channels DROP CONSTRAINT message_channels_check;
ALTER TABLE message_channels ADD CONSTRAINT message_channels_check
  CHECK (NOT enabled OR secret IS NOT NULL OR provider = 'plugin');

-- --- Meetings made by a service -------------------------------------------------------------

ALTER TABLE classes DROP CONSTRAINT classes_meeting_kind_check;
ALTER TABLE classes
  ADD CONSTRAINT classes_meeting_kind_check
    CHECK (meeting_kind IN ('none', 'jitsi', 'link', 'provider')),
  ADD COLUMN meeting_provider text,
  -- The account at the service that holds the lessons. Empty: the usual one.
  ADD COLUMN meeting_host text CHECK (length(meeting_host) <= 254),
  -- {"id", "joinUrl"} at the service. Empty until it is made.
  ADD COLUMN meeting_data jsonb,
  ADD COLUMN meeting_error text NOT NULL DEFAULT '',
  -- So that two people at the same moment do not make two meetings.
  ADD COLUMN meeting_busy_until timestamptz,
  ADD CONSTRAINT classes_meeting_provider_check
    CHECK (meeting_kind <> 'provider' OR meeting_provider IS NOT NULL);

-- --- Custom domains -------------------------------------------------------------------------

-- A name that an organization wants to use. It counts only after a proof in the DNS.
CREATE TABLE domain_claims (
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  hostname    text NOT NULL CHECK (hostname = lower(hostname) AND length(hostname) <= 253),
  -- Public: it stands in the DNS.
  token       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, hostname)
);

ALTER TABLE tenant_domains ADD COLUMN is_primary boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX tenant_domains_primary_idx ON tenant_domains (tenant_id) WHERE is_primary;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['api_keys', 'webhooks', 'webhook_deliveries', 'integrations',
    'domain_claims'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', name);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON api_keys, webhooks, webhook_deliveries, integrations,
  domain_claims TO coderog_app;

-- The application still cannot read tenant_domains. These reach the current tenant's names only.
CREATE FUNCTION current_tenant_domains()
RETURNS TABLE (hostname text, is_primary boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT d.hostname, d.is_primary FROM public.tenant_domains d
      WHERE d.tenant_id = public.current_tenant_id() AND d.verified_at IS NOT NULL $$;

-- Call it after the proof in the DNS. Whoever controls the name now gets it, also when another
-- organization used it before. Returns that organization, or null.
CREATE FUNCTION take_domain(p_hostname text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE before uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.domain_claims c
                 WHERE c.tenant_id = public.current_tenant_id() AND c.hostname = p_hostname) THEN
    RAISE EXCEPTION 'This tenant did not ask for this domain';
  END IF;
  SELECT d.tenant_id INTO before FROM public.tenant_domains d
    WHERE d.hostname = p_hostname FOR UPDATE;
  INSERT INTO public.tenant_domains AS d (hostname, tenant_id, verified_at)
  VALUES (p_hostname, public.current_tenant_id(), now())
  ON CONFLICT (hostname) DO UPDATE SET
    is_primary = d.is_primary AND d.tenant_id = excluded.tenant_id,
    tenant_id = excluded.tenant_id, verified_at = excluded.verified_at;
  RETURN nullif(before, public.current_tenant_id());
END $$;

CREATE FUNCTION release_domain(p_hostname text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ DELETE FROM public.tenant_domains
      WHERE hostname = p_hostname AND tenant_id = public.current_tenant_id() $$;

-- The address in emails and messages. Null: the address under the platform's own domain.
CREATE FUNCTION prefer_domain(p_hostname text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  -- First the old one, because there can be only one at any moment.
  UPDATE public.tenant_domains SET is_primary = false
    WHERE tenant_id = public.current_tenant_id() AND is_primary;
  UPDATE public.tenant_domains SET is_primary = true
    WHERE tenant_id = public.current_tenant_id() AND hostname = p_hostname
      AND verified_at IS NOT NULL;
  RETURN FOUND OR p_hostname IS NULL;
END $$;
REVOKE ALL ON FUNCTION current_tenant_domains(), take_domain(text), release_domain(text),
  prefer_domain(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_tenant_domains(), take_domain(text), release_domain(text),
  prefer_domain(text) TO coderog_app;

-- Both now also tell which address the organization prefers.
DROP FUNCTION resolve_tenant(text, text);
CREATE FUNCTION resolve_tenant(p_host text, p_base_domain text)
RETURNS TABLE (id uuid, slug text, name text, type text, status text, cell_id text, host text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT t.id, t.slug, t.name, t.type, t.status, t.cell_id,
    (SELECT m.hostname FROM public.tenant_domains m WHERE m.tenant_id = t.id AND m.is_primary)
  FROM public.tenants t
  WHERE t.id = (
    SELECT d.tenant_id FROM public.tenant_domains d
    WHERE d.hostname = p_host AND d.verified_at IS NOT NULL
  )
  OR p_host = t.slug || '.' || p_base_domain
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION resolve_tenant(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_tenant(text, text) TO coderog_app;

DROP FUNCTION claim_job(text);
CREATE FUNCTION claim_job(p_cell_id text)
RETURNS TABLE (id uuid, type text, payload jsonb, attempts integer, tenant_id uuid, slug text,
               name text, tenant_type text, status text, cell_id text, host text)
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
  SELECT c.id, c.type, c.payload, c.attempts, t.id, t.slug, t.name, t.type, t.status, t.cell_id,
    (SELECT m.hostname FROM public.tenant_domains m WHERE m.tenant_id = t.id AND m.is_primary)
  FROM claimed c LEFT JOIN public.tenants t ON t.id = c.tenant_id
$$;
REVOKE ALL ON FUNCTION claim_job(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_job(text) TO coderog_app;

-- Plans that exist already get what is new.
UPDATE plans SET features = features || ARRAY['integrations', 'custom_domain'];

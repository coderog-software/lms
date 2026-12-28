-- Platform tables. They describe tenants, so they are not tenant-owned.
-- The application role gets no access to them: it can only call resolve_tenant().

CREATE TABLE cells (
  id          text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{1,40}$'),
  region      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO cells (id, region) VALUES ('main', 'default');

CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  cell_id     text NOT NULL REFERENCES cells (id),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  type        text NOT NULL CHECK (type IN (
                'individual_tutor', 'tuition_center', 'institute',
                'enterprise', 'international_network')),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Custom domains only. Subdomains come from the tenant's slug.
CREATE TABLE tenant_domains (
  hostname     text PRIMARY KEY CHECK (hostname = lower(hostname) AND length(hostname) <= 253),
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  verified_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tenant_domains_tenant_idx ON tenant_domains (tenant_id);

-- The only way for the application to learn about a tenant before it has one.
-- It answers for one hostname at a time, so tenants cannot be listed.
CREATE FUNCTION resolve_tenant(p_host text, p_base_domain text)
RETURNS TABLE (id uuid, slug text, name text, type text, status text, cell_id text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT t.id, t.slug, t.name, t.type, t.status, t.cell_id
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

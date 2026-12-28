-- Background work. A worker serves all tenants, so it needs to find jobs before it knows the
-- tenant. The application therefore gets no access to the table, only to these functions.
-- Payloads hold ids, never personal details or secrets.

CREATE TABLE jobs (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  type          text NOT NULL,
  payload       jsonb NOT NULL,
  run_at        timestamptz NOT NULL DEFAULT now(),
  attempts      integer NOT NULL DEFAULT 0,
  last_error    text,
  failed_at     timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_ready_idx ON jobs (run_at) WHERE failed_at IS NULL;

-- Queues work for the current tenant, as part of the caller's transaction.
CREATE FUNCTION enqueue_job(p_type text, p_payload jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ INSERT INTO public.jobs (tenant_id, type, payload)
      VALUES (public.current_tenant_id(), p_type, p_payload) $$;

-- Takes one job and hides it from other workers for five minutes. If the worker dies, the job
-- appears again.
CREATE FUNCTION claim_job(p_cell_id text)
RETURNS TABLE (id uuid, type text, payload jsonb, attempts integer,
               tenant_id uuid, slug text, name text, tenant_type text, status text, cell_id text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH next AS (
    SELECT j.id FROM public.jobs j JOIN public.tenants t ON t.id = j.tenant_id
    WHERE j.failed_at IS NULL AND j.run_at <= now() AND t.status = 'active' AND t.cell_id = p_cell_id
    ORDER BY j.run_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED
  ), claimed AS (
    UPDATE public.jobs j SET run_at = now() + interval '5 minutes', attempts = j.attempts + 1
    FROM next WHERE j.id = next.id RETURNING j.*
  )
  SELECT c.id, c.type, c.payload, c.attempts, t.id, t.slug, t.name, t.type, t.status, t.cell_id
  FROM claimed c JOIN public.tenants t ON t.id = c.tenant_id
$$;

-- Success removes the job. Failure tries again later: after 1, 4, 9 and 16 minutes, then stops.
CREATE FUNCTION finish_job(p_id uuid, p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p_error IS NULL THEN
    DELETE FROM public.jobs WHERE id = p_id;
  ELSE
    UPDATE public.jobs SET last_error = left(p_error, 500),
      failed_at = CASE WHEN attempts >= 5 THEN now() END,
      run_at = now() + make_interval(mins => attempts * attempts)
    WHERE id = p_id;
  END IF;
END $$;

REVOKE ALL ON FUNCTION enqueue_job(text, jsonb), claim_job(text), finish_job(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enqueue_job(text, jsonb), claim_job(text), finish_job(uuid, text) TO coderog_app;

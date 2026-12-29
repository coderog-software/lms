-- Deleting a whole organization. It is planned first, and happens after a waiting time in which it
-- can still be cancelled.

ALTER TABLE tenants ADD COLUMN delete_at timestamptz;
CREATE INDEX tenants_delete_idx ON tenants (delete_at) WHERE delete_at IS NOT NULL;

-- What the platform was paid belongs to its own books and stays.
ALTER TABLE plan_payments
  ADD COLUMN org_name text,
  ALTER COLUMN org_id DROP NOT NULL,
  DROP CONSTRAINT plan_payments_org_id_fkey,
  ADD FOREIGN KEY (org_id) REFERENCES tenants (id) ON DELETE SET NULL;

-- Rows of an organization point at each other. When all of them go at once, these checks wait until the
-- last one is gone. In everything else they still work at once.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT c.conrelid::regclass AS tab, c.conname FROM pg_constraint c
    WHERE c.contype = 'f' AND c.confdeltype = 'a' AND c.connamespace = 'public'::regnamespace
      AND EXISTS (SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = c.confrelid AND a.attname = 'tenant_id' AND a.attnum = ANY (c.confkey))
  LOOP
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE', item.tab, item.conname);
  END LOOP;
END $$;

-- Without these, removing thousands of people or payments reads the rows that may point at
-- them again and again.
CREATE INDEX answers_marked_by_idx ON answers (marked_by) WHERE marked_by IS NOT NULL;
CREATE INDEX submissions_marked_by_idx ON submissions (marked_by) WHERE marked_by IS NOT NULL;
CREATE INDEX attendance_records_marked_by_idx ON attendance_records (marked_by) WHERE marked_by IS NOT NULL;
CREATE INDEX payments_created_by_idx ON payments (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX report_comments_author_idx ON report_comments (author_id) WHERE author_id IS NOT NULL;
CREATE INDEX gateway_messages_payment_idx ON gateway_messages (payment_id) WHERE payment_id IS NOT NULL;

CREATE FUNCTION current_tenant_deletion() RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT t.delete_at FROM public.tenants t WHERE t.id = public.current_tenant_id() $$;

CREATE FUNCTION plan_current_tenant_deletion(p_days integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ UPDATE public.tenants SET delete_at = now() + p_days * interval '1 day'
      WHERE id = public.current_tenant_id() AND delete_at IS NULL $$;

CREATE FUNCTION cancel_current_tenant_deletion() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ UPDATE public.tenants SET delete_at = NULL WHERE id = public.current_tenant_id() $$;

-- Finds organizations whose time has come. One job a day for each, in case one fails for good.
CREATE FUNCTION queue_due_deletions(p_cell_id text) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH queued AS (
    INSERT INTO public.jobs (tenant_id, type, payload)
    SELECT NULL, 'organization.delete', jsonb_build_object('tenantId', due.id) FROM (
      SELECT t.id FROM public.tenants t
      WHERE t.delete_at <= now() AND t.cell_id = p_cell_id
        AND NOT EXISTS (
          SELECT 1 FROM public.jobs j
          WHERE j.type = 'organization.delete' AND j.payload ->> 'tenantId' = t.id::text
            AND j.created_at > now() - interval '1 day')
      FOR UPDATE SKIP LOCKED
    ) due
    RETURNING 1
  )
  SELECT count(*)::integer FROM queued
$$;

-- Removes an organization with everything in it, and queues the removal of its stored files.
-- Returns nothing when it was cancelled, is not due, or another worker is at it.
CREATE FUNCTION delete_due_tenant(p_tenant_id uuid) RETURNS TABLE (name text, slug text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  previous text := current_setting('app.tenant_id', true);
  found_name text;
  found_slug text;
BEGIN
  SELECT t.name, t.slug INTO found_name, found_slug FROM public.tenants t
    WHERE t.id = p_tenant_id AND t.delete_at <= now() FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  -- Row-level security applies to this function too.
  PERFORM set_config('app.tenant_id', p_tenant_id::text, true);

  -- Also files that were deleted before, and whose content still waits for the worker. The second
  -- time catches an upload that was still on its way when the organization went.
  WITH content AS (
    SELECT f.id::text AS id FROM public.files f
    UNION
    SELECT jsonb_array_elements_text(j.payload -> 'fileIds') FROM public.jobs j
      WHERE j.tenant_id = p_tenant_id AND j.type = 'files.delete'
  ), parts AS (
    SELECT jsonb_agg(numbered.id) AS ids
    FROM (SELECT c.id, (row_number() OVER () - 1) / 500 AS part FROM content c) numbered
    GROUP BY numbered.part
  )
  INSERT INTO public.jobs (tenant_id, type, payload, run_at)
  SELECT NULL, 'organization.delete_files',
         jsonb_build_object('tenantId', p_tenant_id, 'fileIds', parts.ids), now() + later.wait
  -- An organization without files can still have remains of a broken upload.
  FROM (SELECT ids FROM parts UNION ALL SELECT '[]') parts, (VALUES (interval '0'), (interval '1 day')) later (wait);

  UPDATE public.plan_payments SET org_name = found_name WHERE org_id = p_tenant_id;
  SET CONSTRAINTS ALL DEFERRED;
  -- The largest tables first, each in one go. Otherwise they are changed person by person.
  DELETE FROM public.answers a WHERE a.tenant_id = p_tenant_id;
  DELETE FROM public.attendance_records a WHERE a.tenant_id = p_tenant_id;
  DELETE FROM public.lesson_progress l WHERE l.tenant_id = p_tenant_id;
  DELETE FROM public.tenants t WHERE t.id = p_tenant_id;
  SET CONSTRAINTS ALL IMMEDIATE;
  PERFORM set_config('app.tenant_id', COALESCE(previous, ''), true);
  RETURN QUERY SELECT found_name, found_slug;
END $$;

REVOKE ALL ON FUNCTION current_tenant_deletion(), plan_current_tenant_deletion(integer),
  cancel_current_tenant_deletion(), queue_due_deletions(text), delete_due_tenant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_tenant_deletion(), plan_current_tenant_deletion(integer),
  cancel_current_tenant_deletion(), queue_due_deletions(text) TO coderog_app;
GRANT EXECUTE ON FUNCTION delete_due_tenant(uuid) TO coderog_platform;

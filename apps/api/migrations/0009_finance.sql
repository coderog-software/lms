-- Fees, invoices, coupons, payments and refunds of an organization, and the plans that the platform
-- gives to organizations. Amounts are whole numbers of the smallest unit of their currency.

CREATE TABLE finance_settings (
  tenant_id        uuid PRIMARY KEY REFERENCES tenants (id) ON DELETE CASCADE,
  invoice_prefix   text NOT NULL DEFAULT 'INV-' CHECK (length(invoice_prefix) <= 12),
  invoice_details  text NOT NULL DEFAULT '' CHECK (length(invoice_details) <= 1000),
  bank_details     text NOT NULL DEFAULT '' CHECK (length(bank_details) <= 1000),
  tax_name         text NOT NULL DEFAULT '' CHECK (length(tax_name) <= 50),
  tax_rate         integer NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 10000),
  -- Counted here and not by a sequence, so that no number is ever missing.
  last_invoice     integer NOT NULL DEFAULT 0,
  last_receipt     integer NOT NULL DEFAULT 0
);

CREATE TABLE gateway_accounts (
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  gateway    text NOT NULL,
  enabled    boolean NOT NULL DEFAULT false,
  settings   jsonb NOT NULL DEFAULT '{}',
  -- Encrypted with APP_KEY.
  secret     bytea,
  PRIMARY KEY (tenant_id, gateway),
  CHECK (NOT enabled OR secret IS NOT NULL)
);

CREATE TABLE fees (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  course_id   uuid NOT NULL,
  -- Empty: for everyone in the course.
  class_id    uuid,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  schedule    text NOT NULL CHECK (schedule IN ('once', 'monthly')),
  currency    char(3) NOT NULL,
  amount      bigint NOT NULL CHECK (amount > 0),
  due_days    smallint NOT NULL CHECK (due_days BETWEEN 0 AND 90),
  tax_rate    integer NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 10000),
  -- Monthly fees: the first day of the first and of the last month.
  starts_on   date NOT NULL,
  ends_on     date,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (ends_on >= starts_on),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id, class_id) REFERENCES classes (tenant_id, course_id, id) ON DELETE CASCADE
);
CREATE INDEX fees_course_idx ON fees (tenant_id, course_id);

CREATE TABLE coupons (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  code        text NOT NULL CHECK (code = upper(code) AND length(code) BETWEEN 3 AND 30),
  percent     integer CHECK (percent BETWEEN 1 AND 10000),
  amount      bigint CHECK (amount > 0),
  currency    char(3),
  course_id   uuid,
  starts_on   date,
  ends_on     date,
  max_uses    integer CHECK (max_uses > 0),
  uses        integer NOT NULL DEFAULT 0 CHECK (uses >= 0 AND uses <= max_uses),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  CHECK (num_nonnulls(percent, amount) = 1),
  CHECK ((amount IS NULL) = (currency IS NULL)),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE scholarships (
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  student_id  uuid NOT NULL,
  percent     integer NOT NULL CHECK (percent BETWEEN 1 AND 10000),
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 200),
  ends_on     date,
  PRIMARY KEY (tenant_id, student_id),
  FOREIGN KEY (tenant_id, student_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);

-- Invoices and payments are never deleted, and they do not disappear with a course or a fee.
CREATE TABLE invoices (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- The settings can change, but the number of an invoice stays as it was sent.
  prefix        text NOT NULL DEFAULT '',
  number        integer NOT NULL,
  student_id    uuid NOT NULL,
  -- Whose staff may see it.
  org_unit_id   uuid,
  fee_id        uuid,
  course_id     uuid,
  -- The month of a monthly fee, such as 2027-03.
  period        text NOT NULL DEFAULT '',
  currency      char(3) NOT NULL,
  subtotal      bigint NOT NULL CHECK (subtotal >= 0),
  discount      bigint NOT NULL DEFAULT 0 CHECK (discount BETWEEN 0 AND subtotal),
  tax_name      text NOT NULL DEFAULT '',
  tax_rate      integer NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 10000),
  tax           bigint NOT NULL DEFAULT 0 CHECK (tax >= 0),
  total         bigint GENERATED ALWAYS AS (subtotal - discount + tax) STORED,
  -- What the student does not owe any more.
  credited      bigint NOT NULL DEFAULT 0 CHECK (credited >= 0),
  -- Always the sum of its allocations. A trigger keeps it.
  paid          bigint NOT NULL DEFAULT 0 CHECK (paid >= 0),
  voided_at     timestamptz,
  state         text GENERATED ALWAYS AS (CASE
                  WHEN voided_at IS NOT NULL THEN 'void'
                  WHEN paid + credited >= subtotal - discount + tax THEN 'paid'
                  ELSE 'open' END) STORED,
  issued_on     date NOT NULL,
  due_on        date NOT NULL,
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  coupon_id     uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, number),
  -- Nobody is billed twice for the same thing, whatever happens.
  UNIQUE (tenant_id, fee_id, student_id, period),
  CHECK (paid + credited <= subtotal - discount + tax),
  CHECK (voided_at IS NULL OR paid = 0),
  FOREIGN KEY (tenant_id, student_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES org_units (tenant_id, id),
  FOREIGN KEY (tenant_id, fee_id) REFERENCES fees (tenant_id, id) ON DELETE SET NULL (fee_id),
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses (tenant_id, id) ON DELETE SET NULL (course_id),
  FOREIGN KEY (tenant_id, coupon_id) REFERENCES coupons (tenant_id, id) ON DELETE SET NULL (coupon_id)
);
CREATE INDEX invoices_student_idx ON invoices (tenant_id, student_id, id);
CREATE INDEX invoices_open_idx ON invoices (tenant_id, due_on) WHERE state = 'open';
CREATE INDEX invoices_coupon_idx ON invoices (tenant_id, coupon_id) WHERE coupon_id IS NOT NULL;

CREATE TABLE invoice_lines (
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  invoice_id   uuid NOT NULL,
  position     smallint NOT NULL,
  text         text NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  quantity     integer NOT NULL CHECK (quantity > 0),
  unit_amount  bigint NOT NULL CHECK (unit_amount >= 0),
  PRIMARY KEY (tenant_id, invoice_id, position),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE payments (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- The number of the receipt, once the money is there.
  number        integer,
  student_id    uuid NOT NULL,
  org_unit_id   uuid,
  method        text NOT NULL CHECK (method IN ('cash', 'bank', 'card', 'other', 'online')),
  gateway       text,
  -- The number of the payment at the gateway.
  gateway_ref   text,
  status        text NOT NULL CHECK (status IN ('pending', 'review', 'succeeded', 'failed', 'rejected')),
  currency      char(3) NOT NULL,
  amount        bigint NOT NULL CHECK (amount > 0),
  -- The sums of its allocations and refunds. Triggers keep them.
  allocated     bigint NOT NULL DEFAULT 0 CHECK (allocated >= 0),
  refunded      bigint NOT NULL DEFAULT 0 CHECK (refunded >= 0),
  -- What the payer wanted to pay.
  invoice_ids   uuid[] NOT NULL DEFAULT '{}',
  paid_on       date NOT NULL,
  reference     text NOT NULL DEFAULT '' CHECK (length(reference) <= 200),
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  -- The person who sent or recorded it.
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, number),
  UNIQUE (tenant_id, gateway, gateway_ref),
  CHECK (allocated + refunded <= amount),
  CHECK ((status = 'succeeded') = (number IS NOT NULL)),
  CHECK (status = 'succeeded' OR allocated + refunded = 0),
  FOREIGN KEY (tenant_id, student_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES org_units (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id) ON DELETE SET NULL (created_by)
);
CREATE INDEX payments_student_idx ON payments (tenant_id, student_id, id);
CREATE INDEX payments_received_idx ON payments (tenant_id, paid_on) WHERE status = 'succeeded';
CREATE INDEX payments_review_idx ON payments (tenant_id, id) WHERE status = 'review';
CREATE INDEX payments_credit_idx ON payments (tenant_id, id)
  WHERE status = 'succeeded' AND allocated + refunded < amount;

-- Which part of a payment pays which invoice, after refunds.
CREATE TABLE payment_allocations (
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  payment_id  uuid NOT NULL,
  invoice_id  uuid NOT NULL,
  amount      bigint NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (tenant_id, payment_id, invoice_id),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX payment_allocations_invoice_idx ON payment_allocations (tenant_id, invoice_id);

CREATE TABLE refunds (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  payment_id  uuid NOT NULL,
  -- chargeback: the bank took the money back.
  kind        text NOT NULL CHECK (kind IN ('refund', 'chargeback')),
  amount      bigint NOT NULL CHECK (amount > 0),
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 300),
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX refunds_payment_idx ON refunds (tenant_id, payment_id);
CREATE UNIQUE INDEX refunds_one_chargeback_idx ON refunds (tenant_id, payment_id) WHERE kind = 'chargeback';

-- Every genuine message of a gateway, once, with how often it came.
CREATE TABLE gateway_messages (
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  gateway      text NOT NULL,
  gateway_ref  text NOT NULL,
  outcome      text NOT NULL CHECK (outcome IN ('pending', 'succeeded', 'failed', 'chargeback')),
  payment_id   uuid NOT NULL,
  currency     text NOT NULL,
  amount       bigint NOT NULL,
  times        integer NOT NULL DEFAULT 1,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, gateway, gateway_ref, outcome),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id) ON DELETE CASCADE
);

-- The sums follow by themselves, and the checks above refuse any that cannot be right.
CREATE FUNCTION sum_allocations() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE change bigint := COALESCE(NEW.amount, 0) - COALESCE(OLD.amount, 0);
        part public.payment_allocations := COALESCE(NEW, OLD);
BEGIN
  UPDATE public.payments SET allocated = allocated + change
  WHERE tenant_id = part.tenant_id AND id = part.payment_id;
  UPDATE public.invoices SET paid = paid + change
  WHERE tenant_id = part.tenant_id AND id = part.invoice_id;
  RETURN NULL;
END $$;
CREATE TRIGGER sum_allocations AFTER INSERT OR DELETE OR UPDATE OF amount ON payment_allocations
  FOR EACH ROW EXECUTE FUNCTION sum_allocations();

CREATE FUNCTION sum_refunds() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  UPDATE public.payments SET refunded = refunded + NEW.amount
  WHERE tenant_id = NEW.tenant_id AND id = NEW.payment_id;
  RETURN NULL;
END $$;
CREATE TRIGGER sum_refunds AFTER INSERT ON refunds FOR EACH ROW EXECUTE FUNCTION sum_refunds();

-- Bank slips.
ALTER TABLE files ADD COLUMN payment_id uuid,
  ADD FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id);
DO $$
DECLARE old text;
BEGIN
  SELECT conname INTO STRICT old FROM pg_constraint
  WHERE conrelid = 'files'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%num_nonnulls%';
  EXECUTE format('ALTER TABLE files DROP CONSTRAINT %I', old);
END $$;
ALTER TABLE files ADD CONSTRAINT files_one_owner
  CHECK (num_nonnulls(lesson_id, assessment_id, submission_id, payment_id) = 1);
CREATE INDEX files_payment_idx ON files (tenant_id, payment_id) WHERE payment_id IS NOT NULL;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['finance_settings', 'gateway_accounts', 'fees', 'coupons', 'scholarships',
    'invoices', 'invoice_lines', 'payments', 'payment_allocations', 'refunds', 'gateway_messages'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', name);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON finance_settings, gateway_accounts, fees, coupons, invoices, payments,
  payment_allocations, gateway_messages TO coderog_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON scholarships TO coderog_app;
-- The history of money can grow, but nobody can rewrite it.
GRANT SELECT, INSERT ON invoice_lines, refunds TO coderog_app;

-- --- Plans of the platform -------------------------------------------------------------------

CREATE TABLE plans (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  name            text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 100),
  price           bigint NOT NULL CHECK (price >= 0),
  currency        char(3) NOT NULL,
  period          text NOT NULL CHECK (period IN ('month', 'year')),
  -- Empty: no limit.
  max_people      integer CHECK (max_people > 0),
  max_storage_mb  integer CHECK (max_storage_mb > 0),
  features        text[] NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tenants
  -- Empty: everything, without limits.
  ADD COLUMN plan_id uuid REFERENCES plans (id),
  -- The last day that is paid for. Empty: it never ends.
  ADD COLUMN paid_until date,
  -- Empty until the organization has its first fee.
  ADD COLUMN next_billing_at timestamptz;
CREATE INDEX tenants_plan_idx ON tenants (plan_id) WHERE plan_id IS NOT NULL;
CREATE INDEX tenants_billing_idx ON tenants (next_billing_at) WHERE next_billing_at IS NOT NULL;

ALTER TABLE platform_settings
  ADD COLUMN default_plan_id uuid REFERENCES plans (id),
  ADD COLUMN trial_days integer NOT NULL DEFAULT 30 CHECK (trial_days BETWEEN 0 AND 730),
  ADD COLUMN grace_days integer NOT NULL DEFAULT 14 CHECK (grace_days BETWEEN 0 AND 365);

-- What organizations paid to the platform.
CREATE TABLE plan_payments (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id      uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  plan_name   text NOT NULL,
  paid_until  date,
  amount      bigint NOT NULL CHECK (amount > 0),
  currency    char(3) NOT NULL,
  reference   text NOT NULL DEFAULT '' CHECK (length(reference) <= 200),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plan_payments_org_idx ON plan_payments (org_id, id);

GRANT SELECT, INSERT, UPDATE, DELETE ON plans TO coderog_platform;
GRANT SELECT, INSERT ON plan_payments TO coderog_platform;

-- What the plan of the current organization allows. Always one row.
CREATE FUNCTION current_tenant_plan()
RETURNS TABLE (name text, max_people integer, max_storage_mb integer, features text[],
               paid_until date, grace_days integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT p.name, p.max_people, p.max_storage_mb, p.features, t.paid_until, s.grace_days
  FROM public.tenants t CROSS JOIN public.platform_settings s LEFT JOIN public.plans p ON p.id = t.plan_id
  WHERE t.id = public.current_tenant_id()
$$;

-- From its first fee on, an organization is billed every hour. That makes the invoices that are
-- missing and nothing else, so it does not matter how often it runs.
CREATE FUNCTION start_billing() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ UPDATE public.tenants SET next_billing_at = now() + interval '1 hour'
      WHERE id = public.current_tenant_id() AND next_billing_at IS NULL $$;

CREATE FUNCTION queue_due_billing(p_cell_id text) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH due AS (
    SELECT id FROM public.tenants
    WHERE next_billing_at <= now() AND status = 'active' AND cell_id = p_cell_id
    ORDER BY next_billing_at LIMIT 200 FOR UPDATE SKIP LOCKED
  ), moved AS (
    UPDATE public.tenants t SET next_billing_at = now() + interval '1 hour'
    FROM due WHERE t.id = due.id RETURNING t.id
  ), queued AS (
    INSERT INTO public.jobs (tenant_id, type, payload)
    SELECT id, 'finance.bill', '{}' FROM moved RETURNING 1
  )
  SELECT count(*)::integer FROM queued
$$;
REVOKE ALL ON FUNCTION current_tenant_plan(), start_billing(), queue_due_billing(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_tenant_plan(), start_billing(), queue_due_billing(text) TO coderog_app;

-- Also counts the space for files now.
DROP FUNCTION tenant_usage(uuid);
CREATE FUNCTION tenant_usage(p_tenant_id uuid)
RETURNS TABLE (active_people integer, invited_people integer, branches integer,
               last_login_at timestamptz, storage_bytes bigint)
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
    (SELECT max(u.last_login_at) FROM public.users u),
    (SELECT COALESCE(sum(f.size), 0)::bigint FROM public.files f);
  PERFORM set_config('app.tenant_id', COALESCE(previous, ''), true);
END $$;
REVOKE ALL ON FUNCTION tenant_usage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenant_usage(uuid) TO coderog_platform;

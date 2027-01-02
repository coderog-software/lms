-- Lessons of a course can stay closed until its fees are paid.

ALTER TABLE fees
  -- never: an open invoice closes nothing. unpaid: it closes the lessons from the start.
  -- overdue: only after its last day to pay.
  ADD COLUMN lesson_lock text NOT NULL DEFAULT 'never' CHECK (lesson_lock IN ('never', 'unpaid', 'overdue'));

-- The lessons of these students stay open until this day, whatever they owe.
CREATE TABLE payment_extensions (
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  student_id  uuid NOT NULL,
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 200),
  ends_on     date NOT NULL,
  PRIMARY KEY (tenant_id, student_id),
  FOREIGN KEY (tenant_id, student_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE
);
ALTER TABLE payment_extensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_extensions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_extensions USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON payment_extensions TO coderog_app;

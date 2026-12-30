-- Cards that pay monthly fees by themselves, and refunds that a payment service carries out.

ALTER TABLE gateway_accounts
  -- For the API of the service, encrypted with APP_KEY. The other secret signs its messages.
  ADD COLUMN api_secret bytea,
  -- Why the service refused our account the last time. Empty: it works.
  ADD COLUMN problem text NOT NULL DEFAULT '' CHECK (length(problem) <= 300);

-- The number of the card stays at the service. We get a token that only our own account can use.
CREATE TABLE payment_cards (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id     uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  -- Whose fees it pays.
  student_id    uuid NOT NULL,
  -- Who agreed to it: the student or a guardian.
  owner_id      uuid,
  gateway       text NOT NULL,
  -- The account at the service that the token belongs to.
  account       text NOT NULL,
  -- Encrypted with APP_KEY. Forgotten as soon as the card is not used any more.
  token         bytea,
  brand         text NOT NULL DEFAULT '' CHECK (length(brand) <= 30),
  last4         text NOT NULL DEFAULT '' CHECK (last4 ~ '^(\d{4})?$'),
  -- pending: the page of the service was opened.
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'ended')),
  ended_reason  text CHECK (ended_reason IN
                  ('removed', 'replaced', 'declined', 'failed', 'account_changed', 'not_related')),
  -- Invoices from this moment on.
  covers_from   timestamptz,
  -- Refused charges in a row, and when the next one may be tried.
  failures      smallint NOT NULL DEFAULT 0,
  next_try_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK ((status = 'active') = (token IS NOT NULL)),
  CHECK ((status = 'ended') = (ended_reason IS NOT NULL)),
  CHECK (status <> 'active' OR covers_from IS NOT NULL),
  FOREIGN KEY (tenant_id, student_id) REFERENCES users (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, owner_id) REFERENCES users (tenant_id, id) ON DELETE SET NULL (owner_id)
);
CREATE INDEX payment_cards_student_idx ON payment_cards (tenant_id, student_id, id);
CREATE UNIQUE INDEX payment_cards_one_active_idx ON payment_cards (tenant_id, student_id)
  WHERE status = 'active';
CREATE INDEX payment_cards_owner_idx ON payment_cards (owner_id) WHERE owner_id IS NOT NULL;

ALTER TABLE payments
  -- Only for payments that we asked for ourselves.
  ADD COLUMN card_id uuid,
  ADD FOREIGN KEY (tenant_id, card_id) REFERENCES payment_cards (tenant_id, id) ON DELETE SET NULL (card_id);
CREATE INDEX payments_card_idx ON payments (tenant_id, card_id) WHERE card_id IS NOT NULL;
-- While it is not known how a charge ended, the same card is never charged again.
CREATE UNIQUE INDEX payments_one_charge_idx ON payments (tenant_id, card_id)
  WHERE card_id IS NOT NULL AND status = 'pending';

-- A refund that the service was asked to carry out. It is written down here before the service hears
-- of it, so that a lost answer never leads to a second refund.
CREATE TABLE gateway_refunds (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  payment_id   uuid NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  reason       text NOT NULL CHECK (length(reason) <= 300),
  owes_again   boolean NOT NULL,
  -- open: there is no answer yet, or it was lost. Then a person has to look.
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'refused')),
  gateway_ref  text NOT NULL DEFAULT '' CHECK (length(gateway_ref) <= 100),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, payment_id) REFERENCES payments (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX gateway_refunds_payment_idx ON gateway_refunds (tenant_id, payment_id);
CREATE UNIQUE INDEX gateway_refunds_one_open_idx ON gateway_refunds (tenant_id, payment_id)
  WHERE status = 'open';

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['payment_cards', 'gateway_refunds'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id())
                    WITH CHECK (tenant_id = current_tenant_id())', name);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON payment_cards, gateway_refunds TO coderog_app;

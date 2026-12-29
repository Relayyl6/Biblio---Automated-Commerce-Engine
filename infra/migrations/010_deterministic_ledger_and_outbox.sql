-- 010_deterministic_ledger_and_outbox.sql
-- Additive overhaul: append-only order_events, integer-kobo double-entry ledger,
-- webhook_inbox, normalized idempotency keys, saga coordination, trace metadata,
-- and scheduled reconciliation tables.

-- 1. Append-only audit spine for order state transitions
CREATE TABLE IF NOT EXISTS order_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  sequence_num INTEGER NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  actor TEXT NOT NULL,
  trace_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, sequence_num)
);

CREATE INDEX IF NOT EXISTS idx_order_events_order_seq
  ON order_events (order_id, sequence_num ASC);
CREATE INDEX IF NOT EXISTS idx_order_events_trace
  ON order_events (trace_id) WHERE trace_id IS NOT NULL;

-- 2. Orders additive minor-unit columns & v2 canonical state tag
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS amount_kobo BIGINT,
  ADD COLUMN IF NOT EXISTS delivery_budget_kobo BIGINT,
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'NGN',
  ADD COLUMN IF NOT EXISTS state_v2 TEXT;

-- 3. Double-entry append-only ledger in integer kobo
ALTER TABLE ledger_accounts
  ADD COLUMN IF NOT EXISTS merchant_id UUID,
  ADD COLUMN IF NOT EXISTS account_type TEXT,
  ADD COLUMN IF NOT EXISTS currency CHAR(3) NOT NULL DEFAULT 'NGN';

CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_accounts_unique_typed
  ON ledger_accounts (
    COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    account_type,
    currency
  )
  WHERE account_type IS NOT NULL;

CREATE TABLE IF NOT EXISTS ledger_postings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_id UUID NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('DEBIT', 'CREDIT')),
  amount_kobo BIGINT NOT NULL CHECK (amount_kobo > 0),
  currency CHAR(3) NOT NULL DEFAULT 'NGN',
  idempotency_key TEXT NOT NULL,
  description TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (idempotency_key, account_id, entry_type)
);

CREATE INDEX IF NOT EXISTS idx_ledger_postings_order
  ON ledger_postings (order_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_ledger_postings_journal
  ON ledger_postings (journal_id);
CREATE INDEX IF NOT EXISTS idx_ledger_postings_account
  ON ledger_postings (account_id, created_at ASC);

CREATE OR REPLACE FUNCTION prevent_ledger_posting_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ledger_postings is strictly append-only; write a reversing journal entry instead';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_ledger_posting_mutation ON ledger_postings;
CREATE TRIGGER trg_prevent_ledger_posting_mutation
  BEFORE UPDATE OR DELETE ON ledger_postings
  FOR EACH ROW
  EXECUTE FUNCTION prevent_ledger_posting_mutation();

-- 4. Durable raw webhook inbox (store raw payload first, verify signature, dedupe, async process)
CREATE TABLE IF NOT EXISTS webhook_inbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL,
  raw_body TEXT NOT NULL,
  headers JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processing', 'processed', 'rejected', 'dead_letter')),
  error_message TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  UNIQUE (provider, provider_event_id)
);

CREATE INDEX IF NOT EXISTS idx_webhook_inbox_pending
  ON webhook_inbox (status, received_at ASC);

-- 5. Normalize DB-level idempotency unique constraint on (order_id, scope, attempt_key)
ALTER TABLE idempotency_keys
  ADD COLUMN IF NOT EXISTS attempt_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_idempotency_order_scope_attempt
  ON idempotency_keys (order_id, scope, attempt_key)
  WHERE order_id IS NOT NULL AND attempt_key IS NOT NULL;

-- 6. Saga coordination columns
ALTER TABLE order_sagas
  ADD COLUMN IF NOT EXISTS current_step TEXT,
  ADD COLUMN IF NOT EXISTS compensation_stack JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS last_error TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_order_sagas_order_id
  ON order_sagas (order_id);

-- 7. Decision trace upgrades (prompt_version, reason_code, policy_decision, shadow_mode, trace_id)
ALTER TABLE order_agent_traces
  ADD COLUMN IF NOT EXISTS prompt_version TEXT,
  ADD COLUMN IF NOT EXISTS reason_code TEXT,
  ADD COLUMN IF NOT EXISTS policy_decision JSONB,
  ADD COLUMN IF NOT EXISTS shadow_mode BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trace_id TEXT;

CREATE INDEX IF NOT EXISTS idx_order_agent_traces_trace_id
  ON order_agent_traces (trace_id) WHERE trace_id IS NOT NULL;

-- 8. Scheduled reconciliation runs & mismatch flags
CREATE TABLE IF NOT EXISTS reconciliation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  checked_count INTEGER NOT NULL DEFAULT 0,
  mismatch_count INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  details JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS reconciliation_mismatches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
  order_id UUID,
  mismatch_type TEXT NOT NULL,
  expected_kobo BIGINT,
  actual_kobo BIGINT,
  provider_ref TEXT,
  resolved_at TIMESTAMPTZ,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_mismatches_unresolved
  ON reconciliation_mismatches (resolved_at, created_at DESC)
  WHERE resolved_at IS NULL;

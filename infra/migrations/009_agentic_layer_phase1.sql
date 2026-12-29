-- Phase 1 Agentic Layer & Financial Hardening Migration
-- Additive and idempotent: safe to run on existing live databases.

ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'needs_review';

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_budget_ngn NUMERIC,
  ADD COLUMN IF NOT EXISTS needs_review_reason TEXT,
  ADD COLUMN IF NOT EXISTS needs_review_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS active_dispatch_id TEXT;

ALTER TABLE escrow_accounts
  ADD COLUMN IF NOT EXISTS transfer_reference TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS refund_reference TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  request_hash TEXT,
  response_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days')
);

CREATE INDEX IF NOT EXISTS idx_idempotency_order_scope
  ON idempotency_keys (order_id, scope);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires
  ON idempotency_keys (expires_at);

CREATE TABLE IF NOT EXISTS order_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  attempt_kind TEXT NOT NULL,
  attempt_number INTEGER NOT NULL,
  provider TEXT,
  idempotency_key TEXT REFERENCES idempotency_keys(key) ON DELETE SET NULL,
  status TEXT NOT NULL,
  error_code TEXT,
  error_message TEXT,
  quoted_fee_ngn NUMERIC,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, attempt_kind, attempt_number)
);

CREATE INDEX IF NOT EXISTS idx_order_attempts_lookup
  ON order_attempts (order_id, attempt_kind, created_at DESC);

CREATE TABLE IF NOT EXISTS order_agent_traces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  run_id UUID NOT NULL,
  trigger_event TEXT NOT NULL,
  step_number INTEGER NOT NULL DEFAULT 0,
  model_id TEXT NOT NULL,
  prompt_summary TEXT,
  decision_reason TEXT,
  tool_calls JSONB NOT NULL DEFAULT '[]'::jsonb,
  tool_results JSONB NOT NULL DEFAULT '[]'::jsonb,
  provider_responses JSONB NOT NULL DEFAULT '[]'::jsonb,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  estimated_cost_ngn NUMERIC(12,2) NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_agent_traces_order
  ON order_agent_traces (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_agent_traces_merchant_outcome
  ON order_agent_traces (merchant_id, outcome, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_state_needs_review
  ON orders ((state->>'status'), needs_review_at DESC)
  WHERE (state->>'status') = 'needs_review';

-- Migration 012: WhatsApp Session Registry, Consent Records & Full LLM Usage Ledger
-- Part 4/4B (Per-vendor silos, one-time welcome, heartbeats), D14 (Consent), D6 (Model call logging)

CREATE TABLE IF NOT EXISTS whatsapp_sessions (
  vendor_id UUID PRIMARY KEY,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  channel_type VARCHAR(24) NOT NULL DEFAULT 'baileys' CHECK (channel_type IN ('official', 'baileys')),
  number_type VARCHAR(24) NOT NULL DEFAULT 'unknown' CHECK (number_type IN ('business_app', 'personal', 'cloud_api', 'unknown')),
  phone_number VARCHAR(32),
  state VARCHAR(24) NOT NULL DEFAULT 'disconnected'
    CHECK (state IN ('connected', 'degraded', 'disconnected', 'paused', 'reconnecting')),
  owner_worker_id VARCHAR(128),
  lease_expires_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ,
  welcome_sent_at TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ,
  last_disconnect_code INT,
  last_disconnect_reason TEXT,
  reconnect_count_1h INT NOT NULL DEFAULT 0,
  ban_risk_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_merchant ON whatsapp_sessions(merchant_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_state ON whatsapp_sessions(state);

CREATE TABLE IF NOT EXISTS whatsapp_session_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id UUID NOT NULL,
  merchant_id UUID NOT NULL,
  from_state VARCHAR(24),
  to_state VARCHAR(24) NOT NULL,
  reason_code VARCHAR(64),
  details JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_session_events_vendor_time
  ON whatsapp_session_events(vendor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS consent_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  consent_type VARCHAR(48) NOT NULL
    CHECK (consent_type IN ('quick_connect_tos', 'marketing_email', 'terms', 'privacy', 'ai_data_aggregation')),
  consent_version VARCHAR(32) NOT NULL,
  granted BOOLEAN NOT NULL DEFAULT true,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  ip_hash VARCHAR(64),
  metadata JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_consent_records_merchant_type
  ON consent_records(merchant_id, consent_type, accepted_at DESC);

CREATE TABLE IF NOT EXISTS llm_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL,
  conversation_id VARCHAR(128),
  feature VARCHAR(64) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  model_id VARCHAR(128) NOT NULL,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  cached_tokens INT NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12,6) NOT NULL DEFAULT 0,
  cost_ngn NUMERIC(12,2) NOT NULL DEFAULT 0,
  latency_ms INT NOT NULL DEFAULT 0,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_llm_usage_ledger_merchant_time
  ON llm_usage_ledger(merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_llm_usage_ledger_feature_time
  ON llm_usage_ledger(feature, created_at DESC);

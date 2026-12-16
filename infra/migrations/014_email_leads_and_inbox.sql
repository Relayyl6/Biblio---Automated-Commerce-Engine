-- Migration 014: Email Lead Ingestion, Unified Leads Inbox & Floating Assistant Preferences
-- Covers Spec Parts 5, 5B & 7 (NDPA 2023 consent, idempotent backfill, cross-channel deduplication)

CREATE TABLE IF NOT EXISTS email_connections (
  merchant_id UUID PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('gmail', 'microsoft', 'forwarding', 'imap')),
  email_address TEXT,
  forwarding_alias TEXT NOT NULL,
  oauth_access_token_enc TEXT,
  oauth_refresh_token_enc TEXT,
  oauth_expires_at TIMESTAMPTZ,
  exclude_senders TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  include_labels TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  status TEXT NOT NULL DEFAULT 'not_connected' CHECK (status IN ('not_connected', 'connecting', 'connected', 'needs_attention')),
  last_error TEXT,
  consent_version TEXT,
  consent_accepted_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_id TEXT,
  primary_channel TEXT NOT NULL CHECK (primary_channel IN ('whatsapp', 'email')),
  contact_name TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  subject TEXT,
  summary TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'in_talks', 'won', 'lost')),
  urgency TEXT NOT NULL DEFAULT 'medium' CHECK (urgency IN ('low', 'medium', 'high')),
  classification TEXT NOT NULL DEFAULT 'enquiry' CHECK (classification IN ('enquiry', 'quote_request', 'reply', 'order', 'unrelated')),
  confidence_score NUMERIC(4, 3) NOT NULL DEFAULT 0.700,
  confidence_reason TEXT NOT NULL DEFAULT 'Rule match',
  merchant_correction TEXT,
  dedupe_key TEXT NOT NULL,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (merchant_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_leads_merchant_activity
  ON leads (merchant_id, status, last_activity_at DESC);

CREATE INDEX IF NOT EXISTS idx_leads_merchant_email
  ON leads (merchant_id, contact_email) WHERE contact_email IS NOT NULL;

CREATE TABLE IF NOT EXISTS lead_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  external_message_id TEXT,
  sender TEXT,
  recipient TEXT,
  subject TEXT,
  body_text TEXT NOT NULL,
  draft_status TEXT NOT NULL DEFAULT 'none' CHECK (draft_status IN ('none', 'pending_approval', 'approved', 'sent')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (merchant_id, external_message_id)
);

CREATE INDEX IF NOT EXISTS idx_lead_messages_lead_created
  ON lead_messages (lead_id, created_at ASC);

CREATE TABLE IF NOT EXISTS lead_unsubscribes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  reason TEXT,
  unsubscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (merchant_id, email)
);

ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS floating_assistant_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS bubble_pos_x DOUBLE PRECISION NOT NULL DEFAULT 0.92,
  ADD COLUMN IF NOT EXISTS bubble_pos_y DOUBLE PRECISION NOT NULL DEFAULT 0.72,
  ADD COLUMN IF NOT EXISTS bubble_screens_mode TEXT NOT NULL DEFAULT 'all' CHECK (bubble_screens_mode IN ('all', 'chats_only', 'off')),
  ADD COLUMN IF NOT EXISTS daily_email_send_cap INTEGER NOT NULL DEFAULT 50;

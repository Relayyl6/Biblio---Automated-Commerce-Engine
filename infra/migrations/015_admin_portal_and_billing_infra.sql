-- Migration 015: Biblo Admin Portal, Multi-Currency Pricing, Price Book, Entitlements, Telemetry & Governance
-- Implements Biblo Admin Portal & Pricing Infrastructure Sections 5–20 (all money in BIGINT minor units)

CREATE TABLE IF NOT EXISTS admin_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin')),
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  must_change_password BOOLEAN NOT NULL DEFAULT true,
  two_factor_enabled BOOLEAN NOT NULL DEFAULT false,
  totp_secret_enc TEXT,
  recovery_codes_hash JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  ip_address TEXT,
  user_agent TEXT,
  idle_expires_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  admin_email TEXT,
  action TEXT NOT NULL,
  target TEXT,
  old_value JSONB,
  new_value JSONB,
  reason TEXT,
  source_ip TEXT,
  outcome TEXT NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'success', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_log (created_at DESC);

CREATE TABLE IF NOT EXISTS admin_maker_checker_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action_type TEXT NOT NULL CHECK (action_type IN (
    'refund', 'mass_email', 'quick_connect_kill_switch', 'price_change', 'interaction_export', 'bulk_merchant_action'
  )),
  requester_admin_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  approver_admin_id UUID REFERENCES admin_users(id) ON DELETE SET NULL,
  target_ref TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed')),
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS currencies (
  code TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  minor_unit_digits INTEGER NOT NULL DEFAULT 2,
  enabled BOOLEAN NOT NULL DEFAULT true,
  provider_supported BOOLEAN NOT NULL DEFAULT true,
  default_tax_bps INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO currencies (code, symbol, minor_unit_digits, enabled, provider_supported, default_tax_bps) VALUES
  ('USD', '$', 2, true, true, 0),
  ('NGN', '₦', 2, true, true, 750),
  ('GHS', '₵', 2, true, true, 0),
  ('KES', 'KSh', 2, true, true, 0),
  ('ZAR', 'R', 2, true, true, 0),
  ('GBP', '£', 2, true, false, 0),
  ('EUR', '€', 2, true, false, 0)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('free', 'paid', 'enterprise')),
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  contact_sales_only BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO plans (code, kind, name, description, contact_sales_only) VALUES
  ('starter', 'free', 'Starter', 'Free plan with all core Biblo features and generous monthly allowances', false),
  ('pro', 'paid', 'Pro', 'High-volume plan with larger allowances, priority model routing & priority support', false),
  ('enterprise_business', 'enterprise', 'Business', 'Enterprise tier for multi-seat growing commerce teams', false),
  ('enterprise_scale', 'enterprise', 'Scale', 'Enterprise tier with custom SLA, webhooks & dedicated onboarding', true),
  ('enterprise_corporate', 'enterprise', 'Corporate', 'Custom contract tier with bespoke volume & SLA terms', true)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS price_book_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  currency TEXT NOT NULL REFERENCES currencies(code),
  billing_interval TEXT NOT NULL CHECK (billing_interval IN ('monthly', 'annual')),
  amount_minor BIGINT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plan_id, currency, billing_interval, version)
);

-- Seed starter ($0) + Pro ($8.99/mo, $100/yr) + initial local currencies
INSERT INTO price_book_entries (plan_id, currency, billing_interval, amount_minor, version, is_active)
SELECT p.id, v.currency, v.billing_interval, v.amount_minor, 1, true
FROM plans p
JOIN (VALUES
  ('starter', 'USD', 'monthly', 0),
  ('starter', 'USD', 'annual', 0),
  ('starter', 'NGN', 'monthly', 0),
  ('pro', 'USD', 'monthly', 899),
  ('pro', 'USD', 'annual', 10000),
  ('pro', 'NGN', 'monthly', 1299900),
  ('pro', 'NGN', 'annual', 13999900),
  ('pro', 'GHS', 'monthly', 13900),
  ('pro', 'KES', 'monthly', 119900),
  ('pro', 'ZAR', 'monthly', 15900),
  ('enterprise_business', 'USD', 'monthly', 4900),
  ('enterprise_business', 'NGN', 'monthly', 6900000)
) AS v(plan_code, currency, billing_interval, amount_minor)
  ON p.code = v.plan_code
ON CONFLICT (plan_id, currency, billing_interval, version) DO NOTHING;

CREATE TABLE IF NOT EXISTS meters (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  cap_behavior TEXT NOT NULL DEFAULT 'degrade_model' CHECK (cap_behavior IN ('degrade_model', 'queue_non_urgent', 'soft_pause_optional'))
);

INSERT INTO meters (code, name, unit, cap_behavior) VALUES
  ('shopper_conversations', 'Shopper Conversations / mo', 'conversation', 'degrade_model'),
  ('vendor_assistant_questions', 'Vendor Assistant Questions / mo', 'question', 'soft_pause_optional'),
  ('connected_channels', 'Connected Channels', 'channel', 'soft_pause_optional'),
  ('catalogue_items', 'Catalogue Items', 'item', 'soft_pause_optional'),
  ('team_seats', 'Team Seats', 'seat', 'soft_pause_optional'),
  ('media_storage_mb', 'Media Storage (MB)', 'mb', 'queue_non_urgent')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS plan_allowances (
  plan_id UUID NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  meter_code TEXT NOT NULL REFERENCES meters(code) ON DELETE CASCADE,
  amount BIGINT NOT NULL,
  PRIMARY KEY (plan_id, meter_code)
);

INSERT INTO plan_allowances (plan_id, meter_code, amount)
SELECT p.id, a.meter_code, a.amount
FROM plans p
JOIN (VALUES
  ('starter', 'shopper_conversations', 300),
  ('starter', 'vendor_assistant_questions', 150),
  ('starter', 'connected_channels', 2),
  ('starter', 'catalogue_items', 500),
  ('starter', 'team_seats', 1),
  ('starter', 'media_storage_mb', 1024),
  ('pro', 'shopper_conversations', 3000),
  ('pro', 'vendor_assistant_questions', 1500),
  ('pro', 'connected_channels', 5),
  ('pro', 'catalogue_items', 10000),
  ('pro', 'team_seats', 3),
  ('pro', 'media_storage_mb', 20480),
  ('enterprise_business', 'shopper_conversations', 25000),
  ('enterprise_business', 'vendor_assistant_questions', 10000),
  ('enterprise_business', 'connected_channels', 15),
  ('enterprise_business', 'catalogue_items', 100000),
  ('enterprise_business', 'team_seats', 25),
  ('enterprise_business', 'media_storage_mb', 204800)
) AS a(plan_code, meter_code, amount)
  ON p.code = a.plan_code
ON CONFLICT (plan_id, meter_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS merchant_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL UNIQUE REFERENCES merchants(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES plans(id),
  source TEXT NOT NULL DEFAULT 'provider' CHECK (source IN ('provider', 'apple', 'google', 'invoice', 'comp')),
  status TEXT NOT NULL DEFAULT 'starter' CHECK (status IN (
    'starter', 'trialing', 'active', 'past_due', 'non_renewing', 'paused', 'contract_active'
  )),
  currency TEXT NOT NULL DEFAULT 'USD' REFERENCES currencies(code),
  amount_minor BIGINT NOT NULL DEFAULT 0,
  billing_interval TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_interval IN ('monthly', 'annual')),
  price_book_version INTEGER NOT NULL DEFAULT 1,
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  price_effective_from TIMESTAMPTZ,
  held_price_exception_reason TEXT,
  held_price_until DATE,
  provider_auth_last4 TEXT,
  provider_auth_brand TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_usage_events (
  event_id TEXT PRIMARY KEY,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  meter_code TEXT NOT NULL REFERENCES meters(code),
  quantity BIGINT NOT NULL DEFAULT 1,
  degraded_mode BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_usage_merchant_meter
  ON billing_usage_events (merchant_id, meter_code, created_at DESC);

CREATE TABLE IF NOT EXISTS credit_packs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  meter_code TEXT NOT NULL REFERENCES meters(code),
  units BIGINT NOT NULL,
  currency TEXT NOT NULL REFERENCES currencies(code),
  price_minor BIGINT NOT NULL,
  expires_in_days INTEGER NOT NULL DEFAULT 90,
  is_active BOOLEAN NOT NULL DEFAULT true
);

INSERT INTO credit_packs (code, name, meter_code, units, currency, price_minor, expires_in_days) VALUES
  ('pack_conv_500_usd', '500 Extra Shopper Conversations', 'shopper_conversations', 500, 'USD', 499, 90),
  ('pack_asst_500_usd', '500 Extra Assistant Questions', 'vendor_assistant_questions', 500, 'USD', 399, 90)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS merchant_credit_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('promo', 'paid', 'debit', 'expiry')),
  meter_code TEXT NOT NULL REFERENCES meters(code),
  amount BIGINT NOT NULL,
  remaining BIGINT NOT NULL DEFAULT 0,
  expires_on DATE,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID REFERENCES merchant_subscriptions(id) ON DELETE SET NULL,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL UNIQUE,
  currency TEXT NOT NULL REFERENCES currencies(code),
  subtotal_minor BIGINT NOT NULL,
  discount_minor BIGINT NOT NULL DEFAULT 0,
  tax_minor BIGINT NOT NULL DEFAULT 0,
  total_minor BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('draft', 'open', 'paid', 'void', 'refunded')),
  due_date DATE,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id UUID NOT NULL REFERENCES billing_invoices(id) ON DELETE CASCADE,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  currency TEXT NOT NULL REFERENCES currencies(code),
  amount_minor BIGINT NOT NULL,
  reason TEXT NOT NULL,
  requested_by_admin UUID REFERENCES admin_users(id),
  approved_by_admin UUID REFERENCES admin_users(id),
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'approved', 'rejected', 'completed')),
  provider_refund_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE,
  public_label TEXT NOT NULL,
  internal_note TEXT,
  offer_type TEXT NOT NULL CHECK (offer_type IN ('percent_off', 'fixed_amount_off', 'free_days', 'bonus_credits')),
  percent_off INTEGER,
  fixed_amounts_by_currency JSONB NOT NULL DEFAULT '{}'::jsonb,
  bonus_days INTEGER,
  bonus_credits BIGINT,
  duration_cycles INTEGER DEFAULT 1,
  max_redemptions INTEGER,
  redemption_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'live', 'paused', 'ended')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  group_name TEXT NOT NULL,
  description TEXT NOT NULL,
  value_json JSONB NOT NULL,
  default_json JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  is_risky BOOLEAN NOT NULL DEFAULT false,
  updated_by_admin UUID REFERENCES admin_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_settings_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key TEXT NOT NULL REFERENCES platform_settings(key) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  value_json JSONB NOT NULL,
  changed_by_admin UUID REFERENCES admin_users(id),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO platform_settings (key, group_name, description, value_json, default_json, is_risky) VALUES
  ('reporting.currency', 'Currencies', 'Default reporting currency across Admin Revenue dashboards', '"USD"'::jsonb, '"USD"'::jsonb, false),
  ('pricing.price_change_notice_days', 'Plans & Pricing', 'Advance notice days before applying new prices at renewal', '30'::jsonb, '30'::jsonb, true),
  ('connections.quick_connect_enabled', 'Messaging & Connections', 'Global kill switch for Baileys Quick Connect onboarding', 'true'::jsonb, 'true'::jsonb, true),
  ('alerts.email_recipients', 'Notifications & Alerts', 'List of emails receiving high/critical infrastructure alerts', '[]'::jsonb, '[]'::jsonb, false),
  ('alerts.slack_webhook_url', 'Notifications & Alerts', 'Slack webhook URL for critical alerts (stored encrypted/redacted on display)', '""'::jsonb, '""'::jsonb, false),
  ('email.approval_threshold_recipients', 'Email', 'Recipient count requiring second super-admin approval', '200'::jsonb, '200'::jsonb, true),
  ('email.daily_provider_cap', 'Email', 'Daily Brevo free-tier email campaign send ceiling', '300'::jsonb, '300'::jsonb, false),
  ('analytics.posthog_eu_enabled', 'Analytics & Retention', 'PostHog EU Cloud analytics with zero-PII allowlist scrubber', 'true'::jsonb, 'true'::jsonb, false),
  ('ai.free_tier_degrade_mode', 'AI', 'Never block shopper replies on Starter/Pro budget exhaustion; degrade gracefully', '"degrade_model"'::jsonb, '"degrade_model"'::jsonb, true)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS interaction_access_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  reason_code TEXT NOT NULL CHECK (reason_code IN ('support', 'abuse', 'quality', 'dispute', 'security')),
  note TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS interaction_access_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id UUID REFERENCES interaction_access_grants(id) ON DELETE SET NULL,
  admin_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  thread_ref TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('grant_issued', 'thread_opened', 'pii_revealed', 'exported')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS email_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('marketing', 'service')),
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  language_versions JSONB NOT NULL DEFAULT '{}'::jsonb,
  segment_filter JSONB NOT NULL DEFAULT '{}'::jsonb,
  recipient_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'scheduled', 'sending', 'paused', 'completed', 'cancelled')),
  created_by_admin UUID REFERENCES admin_users(id),
  approved_by_admin UUID REFERENCES admin_users(id),
  scheduled_at TIMESTAMPTZ,
  sent_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('information', 'update', 'maintenance', 'promotion', 'incident')),
  title_by_lang JSONB NOT NULL,
  body_by_lang JSONB NOT NULL,
  target_plans TEXT[] NOT NULL DEFAULT ARRAY['starter', 'pro', 'enterprise_business']::TEXT[],
  dismissible BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'ended')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS metric_definitions (
  code TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  formula TEXT NOT NULL,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (code, version)
);

INSERT INTO metric_definitions (code, version, name, formula, notes) VALUES
  ('MRR', 1, 'Monthly Recurring Revenue', 'SUM(active/non_renewing paid monthly_equivalent_minor) excluding trials, Starter, paused, & merchant GMV', 'Reporting currency default USD; annual plans divided by 12'),
  ('ARR', 1, 'Annual Recurring Revenue', 'MRR * 12', 'Snapshot locked at month-end'),
  ('ARPA', 1, 'Average Revenue Per Account', 'MRR / COUNT(paying merchants)', 'Integer minor units rounded down'),
  ('GROSS_MARGIN', 1, 'Gross Margin', '(Biblo Subscription Revenue - (AI + Messaging + OTP + Email Costs)) / Biblo Subscription Revenue', 'Monitored in USD reporting currency')
ON CONFLICT (code, version) DO NOTHING;

CREATE TABLE IF NOT EXISTS model_price_table (
  model_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  input_usd_per_1m NUMERIC(10, 4) NOT NULL,
  output_usd_per_1m NUMERIC(10, 4) NOT NULL,
  cached_usd_per_1m NUMERIC(10, 4) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO model_price_table (model_id, provider, input_usd_per_1m, output_usd_per_1m, cached_usd_per_1m) VALUES
  ('llama-3.3-70b-versatile', 'groq', 0.5900, 0.7900, 0.2950),
  ('openai/gpt-oss-20b', 'groq', 0.1000, 0.3000, 0.0500),
  ('whisper-large-v3', 'groq', 0.1110, 0.1110, 0.0000),
  ('whisper-large-v3-turbo', 'groq', 0.0400, 0.0400, 0.0000),
  ('gemini-2.5-flash', 'google', 0.1500, 0.6000, 0.0375)
ON CONFLICT (model_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS first_party_telemetry_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID REFERENCES merchants(id) ON DELETE SET NULL,
  event_name TEXT NOT NULL,
  properties JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fp_telemetry_name_time ON first_party_telemetry_events (event_name, created_at DESC);

CREATE TABLE IF NOT EXISTS alert_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_code TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  title TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'silenced', 'resolved')),
  silenced_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

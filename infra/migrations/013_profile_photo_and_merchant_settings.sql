-- Migration 013: Merchant Profile Photo, Extended Profile Details & Wired Settings Columns
-- Part 2 (Profile photo, You/Business/Biblo fields, persisted Settings toggles)

ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS profile_photo_url TEXT,
  ADD COLUMN IF NOT EXISTS profile_photo_version INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS business_description TEXT,
  ADD COLUMN IF NOT EXISTS city_area TEXT,
  ADD COLUMN IF NOT EXISTS accepted_payment_methods TEXT,
  ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(24) NOT NULL DEFAULT 'english',
  ADD COLUMN IF NOT EXISTS agent_paused BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS max_auto_order_value_ngn BIGINT NOT NULL DEFAULT 50000,
  ADD COLUMN IF NOT EXISTS auto_dispatch_riders BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_restock BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sms_escalation BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS cooling_period BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fraud_insurance BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS settings_preferences JSONB DEFAULT '{}'::jsonb;

-- Migration 017: Missing runtime tables + Postgres-backed Auth OTP & OAuth CSRF nonce stores
-- Idempotent: safe to run repeatedly on existing Neon Postgres databases.

-- 1. Durable Postgres Auth OTP store (zero Redis dependency during quota exhaustion)
CREATE TABLE IF NOT EXISTS auth_otps (
  otp_key TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  cooldown_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_otps_expires ON auth_otps (expires_at);

-- 2. Single-use OAuth CSRF state nonces
CREATE TABLE IF NOT EXISTS oauth_state_nonces (
  nonce TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'google_calendar',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_oauth_state_nonces_expires ON oauth_state_nonces (expires_at);

-- 3. Supplier purchase orders (used by inventoryManagementService.ts)
CREATE TABLE IF NOT EXISTS supplier_purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL,
  po_number TEXT NOT NULL UNIQUE,
  supplier_id UUID,
  sku TEXT NOT NULL,
  quantity INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  notes TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_supplier_pos_merchant ON supplier_purchase_orders (merchant_id, created_at DESC);

-- 4. Flash sales (used by marketingBroadcastService.ts)
CREATE TABLE IF NOT EXISTS flash_sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL,
  name TEXT NOT NULL,
  discount_percent NUMERIC NOT NULL,
  category TEXT,
  sku_list JSONB NOT NULL DEFAULT '[]'::jsonb,
  original_prices JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active',
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_flash_sales_merchant_status ON flash_sales (merchant_id, status);

-- 5. Scheduled WhatsApp status posts (used by marketingBroadcastService.ts)
CREATE TABLE IF NOT EXISTS scheduled_status_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL,
  caption TEXT,
  media_url TEXT,
  product_sku TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  published_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_scheduled_status_posts_due ON scheduled_status_posts (status, scheduled_at);

-- 6. Payment receipt duplicate-detection logs (used by orderFulfillmentService.ts)
CREATE TABLE IF NOT EXISTS payment_receipt_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL,
  order_id UUID,
  reference TEXT NOT NULL,
  amount NUMERIC NOT NULL DEFAULT 0,
  verified BOOLEAN NOT NULL DEFAULT false,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_receipt_logs_ref ON payment_receipt_logs (merchant_id, reference);

-- 7. Autonomous task decision cards (used by autonomousTaskService.ts)
CREATE TABLE IF NOT EXISTS decision_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL,
  card_type TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_decision_cards_merchant_status ON decision_cards (merchant_id, status, created_at DESC);

-- 8. Per-merchant customer tier (prevents cross-tenant global customers.tier escalation)
ALTER TABLE customer_merchant_links
  ADD COLUMN IF NOT EXISTS tier TEXT NOT NULL DEFAULT 'new';
ALTER TABLE customer_merchant_links
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

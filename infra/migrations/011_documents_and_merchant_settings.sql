-- Migration 011: Document image renders, invoices, merchant settings columns, and staff table
-- Strictly additive & idempotent.

CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number TEXT NOT NULL UNIQUE,
  merchant_id UUID NOT NULL,
  customer_id TEXT,
  customer_name TEXT,
  customer_phone TEXT,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal INTEGER NOT NULL DEFAULT 0,
  vat INTEGER NOT NULL DEFAULT 0,
  shipping_fee INTEGER NOT NULL DEFAULT 0,
  total_amount INTEGER NOT NULL DEFAULT 0,
  payment_link TEXT,
  image_url TEXT,
  document_type TEXT NOT NULL DEFAULT 'invoice',
  status TEXT NOT NULL DEFAULT 'unpaid',
  due_date TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invoices_merchant_created
  ON invoices (merchant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS document_renders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID,
  order_id UUID,
  customer_id TEXT,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('invoice', 'receipt', 'service_request')),
  reference_id TEXT NOT NULL,
  image_url TEXT NOT NULL,
  local_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_document_renders_merchant_type
  ON document_renders (merchant_id, doc_type, created_at DESC);

ALTER TABLE merchants ADD COLUMN IF NOT EXISTS vacation_mode BOOLEAN DEFAULT false;
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS vacation_message TEXT;
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS staff_members JSONB DEFAULT '[]'::jsonb;
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS tax_rate_percent NUMERIC(5,2);
ALTER TABLE merchants ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS merchant_staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL,
  phone TEXT NOT NULL,
  name TEXT DEFAULT 'Staff Member',
  role TEXT NOT NULL DEFAULT 'support',
  permissions JSONB NOT NULL DEFAULT '["orders:read","customers:read"]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, phone)
);

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS appointment_number TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS image_url TEXT;

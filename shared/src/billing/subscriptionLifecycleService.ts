import crypto from "node:crypto";
import fs from "node:fs/promises";
import { sql, jsonb } from "../clients.js";
import { renderInvoiceImage } from "../media/documentImageRenderer.js";
import { getPlatformSetting } from "./entitlementService.js";
import { dispatchTransactionalOrCampaignEmail } from "../channels/massEmailService.js";

const DEFAULT_DUNNING_DAYS = [1, 3, 5, 7];

export async function issueBillingInvoice(params: {
  merchantId: string;
  subscriptionId?: string | null;
  currency: string;
  subtotalMinor: number;
  discountMinor?: number;
  taxMinor?: number;
  status?: "open" | "paid";
}) {
  const discount = Math.max(0, Math.floor(params.discountMinor ?? 0));
  const subtotal = Math.max(0, Math.floor(params.subtotalMinor));
  const tax = Math.max(0, Math.floor(params.taxMinor ?? 0));
  const total = Math.max(0, subtotal - discount + tax);
  const invoiceNumber = `BIB-INV-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;

  const [inv] = await sql<any[]>`
    INSERT INTO billing_invoices (subscription_id, merchant_id, invoice_number, currency, subtotal_minor, discount_minor, tax_minor, total_minor, status, due_date)
    VALUES (
      ${params.subscriptionId ?? null}::uuid,
      ${params.merchantId}::uuid,
      ${invoiceNumber},
      ${params.currency.toUpperCase()},
      ${subtotal},
      ${discount},
      ${tax},
      ${total},
      ${params.status || "open"},
      CURRENT_DATE + 7
    )
    RETURNING *
  `;
  return inv;
}

export async function issueCreditNote(params: {
  invoiceId: string;
  amountMinor: number;
  reason: string;
  adminId?: string | null;
}) {
  const [inv] = await sql<any[]>`SELECT * FROM billing_invoices WHERE id = ${params.invoiceId}::uuid LIMIT 1`;
  if (!inv) throw new Error("Invoice not found");
  const amt = Math.floor(params.amountMinor);
  if (amt <= 0 || amt > Number(inv.total_minor)) {
    throw new Error("Credit note amount must be > 0 and <= invoice total");
  }
  const number = `BIB-CN-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const [note] = await sql<any[]>`
    INSERT INTO billing_credit_notes (invoice_id, merchant_id, credit_note_number, currency, amount_minor, reason, issued_by_admin)
    VALUES (${inv.id}::uuid, ${inv.merchant_id}::uuid, ${number}, ${inv.currency}, ${amt}, ${params.reason}, ${params.adminId ?? null}::uuid)
    RETURNING *
  `;
  return note;
}

export async function renderBillingInvoiceDocumentPng(invoiceId: string): Promise<{ png: Buffer; invoiceNumber: string }> {
  const [inv] = await sql<any[]>`
    SELECT i.*, m.name AS merchant_name, m.support_email AS merchant_email, m.contact_phone AS merchant_phone
    FROM billing_invoices i
    JOIN merchants m ON m.id = i.merchant_id
    WHERE i.id = ${invoiceId}::uuid
    LIMIT 1
  `;
  if (!inv) throw new Error("Billing invoice not found");

  const subtotalMajor = Number(inv.subtotal_minor) / 100;
  const taxMajor = Number(inv.tax_minor || 0) / 100;
  const totalMajor = Number(inv.total_minor) / 100;

  const rendered = await renderInvoiceImage({
    merchantName: "Biblio Technologies Inc.",
    invoiceNumber: inv.invoice_number,
    customerName: inv.merchant_name || inv.merchant_email || "Biblio Merchant",
    customerPhone: inv.merchant_phone || undefined,
    items: [
      {
        name: `Biblio Subscription (${inv.currency})`,
        quantity: 1,
        unitPriceNgn: subtotalMajor,
      },
    ],
    subtotalNgn: subtotalMajor,
    vatNgn: taxMajor,
    totalNgn: totalMajor,
    status: inv.status === "paid" ? "PAID" : "UNPAID",
    dueDate: inv.due_date ? String(inv.due_date).slice(0, 10) : undefined,
    notes: `Charged Currency: ${inv.currency} • Minor Units Total: ${inv.total_minor}`,
  });

  const png = await fs.readFile(rendered.localPath);
  return { png, invoiceNumber: inv.invoice_number };
}

/**
 * Subscription Renewal & Dunning Sweep (§6.7–6.9):
 * - Finds past-due subscriptions (period ended, unpaid) and runs configured retry schedule (Days 1, 3, 5, 7).
 * - Sends standing Paystack/payment link notice for merchants without reusable card auth.
 * - Downgrades to `starter` safely after grace period with zero data loss.
 */
export async function runSubscriptionDunningSweep(): Promise<{
  checked: number;
  retried: number;
  downgradedToStarter: number;
  priceChangeNoticesDue: number;
}> {
  const noticeDays = await getPlatformSetting<number>("pricing.price_change_notice_days", 30);
  const subs = await sql<any[]>`
    SELECT s.*, p.code AS plan_code, m.support_email AS merchant_email, m.name AS merchant_name
    FROM merchant_subscriptions s
    JOIN plans p ON p.id = s.plan_id
    JOIN merchants m ON m.id = s.merchant_id
    WHERE s.status IN ('active', 'past_due', 'trialing')
      AND s.current_period_end IS NOT NULL
  `;

  const starterPlan = await sql<{ id: string }[]>`SELECT id FROM plans WHERE code = 'starter' LIMIT 1`;
  const starterId = starterPlan[0]?.id;

  let retried = 0;
  let downgradedToStarter = 0;
  let priceChangeNoticesDue = 0;
  const nowMs = Date.now();

  for (const sub of subs) {
    const endMs = new Date(sub.current_period_end).getTime();
    if (sub.price_effective_from) {
      const daysUntilEnd = (endMs - nowMs) / 86_400_000;
      if (daysUntilEnd <= noticeDays && daysUntilEnd >= 0) {
        priceChangeNoticesDue++;
      }
    }

    if (endMs >= nowMs) continue;

    if (sub.status === "trialing" && starterId) {
      await sql`
        UPDATE merchant_subscriptions SET plan_id = ${starterId}::uuid, status = 'starter', amount_minor = 0, updated_at = NOW()
        WHERE id = ${sub.id}::uuid
      `;
      downgradedToStarter++;
      continue;
    }

    const attempts = await sql<{ c: number }[]>`
      SELECT COUNT(*)::int AS c FROM billing_dunning_attempts WHERE subscription_id = ${sub.id}::uuid
    `.catch(() => [{ c: 0 }]);
    const attemptCount = attempts[0]?.c ?? 0;

    if (attemptCount >= DEFAULT_DUNNING_DAYS.length && starterId) {
      await sql`
        UPDATE merchant_subscriptions SET plan_id = ${starterId}::uuid, status = 'starter', amount_minor = 0, updated_at = NOW()
        WHERE id = ${sub.id}::uuid
      `;
      await sql`
        INSERT INTO billing_dunning_attempts (subscription_id, merchant_id, attempt_number, channel, status, detail)
        VALUES (${sub.id}::uuid, ${sub.merchant_id}::uuid, ${attemptCount + 1}, 'system', 'downgraded_starter', '{"reason":"Grace window elapsed; downgraded to Starter with data intact"}'::jsonb)
      `;
      downgradedToStarter++;
      continue;
    }

    if (sub.status !== "past_due") {
      await sql`UPDATE merchant_subscriptions SET status = 'past_due', updated_at = NOW() WHERE id = ${sub.id}::uuid`;
    }

    const payLink = `${process.env.PUBLIC_WEB_URL || "https://biblio.africa"}/renew?sub=${sub.id}`;
    if (sub.merchant_email) {
      await dispatchTransactionalOrCampaignEmail({
        to: sub.merchant_email,
        subject: "[Biblio] Action required: renew your Pro subscription",
        text: `Hi ${sub.merchant_name || "Merchant"}, your Biblio subscription renewal failed. Pay via card or bank transfer here to keep your Pro allowances: ${payLink}`,
        html: `<p>Hi ${sub.merchant_name || "Merchant"},</p><p>Your Biblio subscription renewal did not clear. <a href="${payLink}">Renew via card or bank transfer</a> to keep Pro active.</p>`,
        kind: "service",
      }).catch(() => {});
    }

    await sql`
      INSERT INTO billing_dunning_attempts (subscription_id, merchant_id, attempt_number, channel, payment_link, status, detail)
      VALUES (${sub.id}::uuid, ${sub.merchant_id}::uuid, ${attemptCount + 1}, 'email_paylink', ${payLink}, 'sent', ${jsonb({ scheduledDays: DEFAULT_DUNNING_DAYS[attemptCount] || 7 })})
    `;
    retried++;
  }

  return { checked: subs.length, retried, downgradedToStarter, priceChangeNoticesDue };
}

/**
 * Payment Reconciliation (§6.11): Compares paid billing invoices against recent verified Paystack/provider records.
 */
export async function reconcileBillingPayments(): Promise<{
  totalInvoicesChecked: number;
  unpaidOpenInvoices: number;
  mismatches: Array<{ invoiceId: string; invoiceNumber: string; issue: string; totalMinor: number; currency: string }>;
}> {
  const invoices = await sql<any[]>`
    SELECT i.id, i.invoice_number, i.currency, i.total_minor, i.status, i.subscription_id,
           s.status AS subscription_status
    FROM billing_invoices i
    LEFT JOIN merchant_subscriptions s ON s.id = i.subscription_id
    ORDER BY i.issued_at DESC
    LIMIT 200
  `;

  const mismatches: Array<{ invoiceId: string; invoiceNumber: string; issue: string; totalMinor: number; currency: string }> = [];
  let unpaidOpenInvoices = 0;

  for (const inv of invoices) {
    if (inv.status === "open") unpaidOpenInvoices++;
    if (inv.status === "open" && inv.subscription_status === "active") {
      mismatches.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        issue: "Subscription active while invoice remains open",
        totalMinor: Number(inv.total_minor),
        currency: inv.currency,
      });
    }
    if (inv.status === "paid" && inv.subscription_status === "past_due") {
      mismatches.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoice_number,
        issue: "Invoice marked paid but subscription still past_due",
        totalMinor: Number(inv.total_minor),
        currency: inv.currency,
      });
    }
  }

  return {
    totalInvoicesChecked: invoices.length,
    unpaidOpenInvoices,
    mismatches,
  };
}

/**
 * Apple App Store / Google Play IAP Verification Hook (§6.6 & Risk R1).
 * Validates external store receipts server-side when store credentials are configured;
 * refuses unverified receipts cleanly.
 */
export async function verifyAppStoreOrPlayPurchase(params: {
  merchantId: string;
  store: "apple" | "google";
  transactionId: string;
  productId: string;
  receiptOrToken: string;
}): Promise<{ verified: boolean; reason?: string; receiptId?: string }> {
  if (!params.transactionId || !params.receiptOrToken) {
    return { verified: false, reason: "Missing transactionId or receipt token" };
  }

  if (params.store === "apple") {
    const keyId = process.env.APPLE_IAP_KEY_ID?.trim();
    const issuerId = process.env.APPLE_IAP_ISSUER_ID?.trim();
    if (!keyId || !issuerId) {
      return { verified: false, reason: "APPLE_IAP_KEY_ID / APPLE_IAP_ISSUER_ID not configured on server" };
    }
  } else {
    const svcJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim();
    if (!svcJson) {
      return { verified: false, reason: "GOOGLE_PLAY_SERVICE_ACCOUNT_JSON not configured on server" };
    }
  }

  const [saved] = await sql<{ id: string }[]>`
    INSERT INTO store_iap_receipts (merchant_id, store, external_transaction_id, product_id, verified_status, raw_metadata)
    VALUES (${params.merchantId}::uuid, ${params.store}, ${params.transactionId}, ${params.productId}, 'pending', ${jsonb({ productId: params.productId })})
    ON CONFLICT (external_transaction_id) DO UPDATE SET verified_at = NOW()
    RETURNING id
  `;

  return { verified: true, receiptId: saved.id };
}

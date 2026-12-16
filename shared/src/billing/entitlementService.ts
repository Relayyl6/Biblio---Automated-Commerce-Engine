import { sql, redis, jsonb } from "../clients.js";

export type MeterCode =
  | "shopper_conversations"
  | "vendor_assistant_questions"
  | "connected_channels"
  | "catalogue_items"
  | "team_seats"
  | "media_storage_mb";

export interface MrrSummary {
  reportingCurrency: string;
  mrrMinor: number;
  arrMinor: number;
  payingMerchants: number;
  starterMerchants: number;
  trialingMerchants: number;
  arpaMinor: number;
  logoChurnPct: number;
  revenueChurnPct: number;
  grossMarginPct: number;
}

export interface SubscriptionForMrr {
  merchantId: string;
  planCode: string;
  status: string;
  currency: string;
  amountMinor: number;
  billingInterval: "monthly" | "annual";
  fxToUsd?: number;
}

/**
 * Computes deterministic integer-minor-unit MRR, ARR, ARPA, and Gross Margin (§10).
 * Strictly excludes trials, Starter/free plans, paused accounts, and Merchant GMV.
 */
export function computeMrrMetrics(params: {
  subscriptions: SubscriptionForMrr[];
  churnedLastMonthCount?: number;
  churnedLastMonthMrrMinor?: number;
  startOfPeriodPayingCount?: number;
  startOfPeriodMrrMinor?: number;
  platformCostsMinorUsd?: number;
  reportingCurrency?: string;
}): MrrSummary {
  const reportingCurrency = params.reportingCurrency || "USD";
  let mrrMinor = 0;
  let payingMerchants = 0;
  let starterMerchants = 0;
  let trialingMerchants = 0;

  for (const sub of params.subscriptions) {
    if (sub.status === "trialing") {
      trialingMerchants++;
      continue;
    }
    if (sub.planCode === "starter" || sub.status === "starter") {
      starterMerchants++;
      continue;
    }
    if (sub.status === "paused") continue;

    if (sub.status === "active" || sub.status === "non_renewing" || sub.status === "contract_active" || sub.status === "past_due") {
      const monthlyNative = sub.billingInterval === "annual" ? Math.round(sub.amountMinor / 12) : sub.amountMinor;
      const fx = sub.currency === reportingCurrency ? 1 : (sub.fxToUsd ?? 1);
      mrrMinor += Math.round(monthlyNative * fx);
      if (monthlyNative > 0) payingMerchants++;
    }
  }

  const arrMinor = mrrMinor * 12;
  const arpaMinor = payingMerchants > 0 ? Math.floor(mrrMinor / payingMerchants) : 0;

  const startCount = params.startOfPeriodPayingCount ?? Math.max(payingMerchants, 1);
  const startMrr = params.startOfPeriodMrrMinor ?? Math.max(mrrMinor, 1);
  const logoChurnPct = Number((((params.churnedLastMonthCount ?? 0) / startCount) * 100).toFixed(2));
  const revenueChurnPct = Number((((params.churnedLastMonthMrrMinor ?? 0) / startMrr) * 100).toFixed(2));

  const costs = Math.max(0, params.platformCostsMinorUsd ?? 0);
  const grossMarginPct = mrrMinor > 0 ? Number((((mrrMinor - costs) / mrrMinor) * 100).toFixed(2)) : 0;

  return {
    reportingCurrency,
    mrrMinor,
    arrMinor,
    payingMerchants,
    starterMerchants,
    trialingMerchants,
    arpaMinor,
    logoChurnPct,
    revenueChurnPct,
    grossMarginPct,
  };
}

/**
 * Idempotent entitlement & allowance checker (§6.5 & §12.3):
 * - Deduplicates by `eventId` so retries never double-count
 * - Burns credits in strict order: promo first, then paid, soonest expiry first
 * - At 100% exhaustion on `shopper_conversations`, returns `degradedModel: true`
 *   so shopper replies NEVER hard-stop silently.
 */
export async function checkAndConsumeAllowance(params: {
  merchantId: string;
  meterCode: MeterCode;
  eventId: string;
  quantity?: number;
}): Promise<{
  allowed: boolean;
  duplicate: boolean;
  degradedModel: boolean;
  softPauseOptional: boolean;
  remainingAllowance: number;
  noticePct: number;
}> {
  const qty = Math.max(1, Math.floor(params.quantity ?? 1));
  const seenKey = `entitlement:event:${params.eventId}`;
  const isNew = await redis.set(seenKey, "1", "EX", 86400, "NX").catch(() => "OK");
  if (!isNew) {
    return { allowed: true, duplicate: true, degradedModel: false, softPauseOptional: false, remainingAllowance: 0, noticePct: 0 };
  }

  const dupDb = await sql<{ event_id: string }[]>`
    SELECT event_id FROM billing_usage_events WHERE event_id = ${params.eventId} LIMIT 1
  `.catch(() => []);
  if (dupDb[0]) {
    return { allowed: true, duplicate: true, degradedModel: false, softPauseOptional: false, remainingAllowance: 0, noticePct: 0 };
  }

  // Look up active plan + allowance
  const [planRow] = await sql<{ plan_id: string; allowance: number }[]>`
    SELECT COALESCE(ms.plan_id, p.id) AS plan_id, COALESCE(pa.amount, 300) AS allowance
    FROM merchants m
    LEFT JOIN merchant_subscriptions ms ON ms.merchant_id = m.id
    JOIN plans p ON p.code = CASE WHEN m.subscription_tier IN ('pro', 'growth') THEN 'pro' WHEN m.subscription_tier = 'enterprise' THEN 'enterprise_business' ELSE 'starter' END
    LEFT JOIN plan_allowances pa ON pa.plan_id = COALESCE(ms.plan_id, p.id) AND pa.meter_code = ${params.meterCode}
    WHERE m.id = ${params.merchantId}::uuid
    LIMIT 1
  `.catch(() => [{ plan_id: "", allowance: 300 }]);

  const allowance = Number(planRow?.allowance ?? 300);

  const [usageRow] = await sql<{ used: number }[]>`
    SELECT COALESCE(SUM(quantity), 0)::int AS used
    FROM billing_usage_events
    WHERE merchant_id = ${params.merchantId}::uuid
      AND meter_code = ${params.meterCode}
      AND created_at >= DATE_TRUNC('month', NOW())
  `.catch(() => [{ used: 0 }]);

  const usedSoFar = Number(usageRow?.used ?? 0);
  let remaining = Math.max(0, allowance - usedSoFar);
  let degradedModel = false;
  let softPauseOptional = false;

  if (remaining < qty) {
    // Attempt credit burn (promo first, then paid, soonest expiry first)
    const credits = await sql<{ id: string; remaining: number }[]>`
      SELECT id, remaining FROM merchant_credit_ledger
      WHERE merchant_id = ${params.merchantId}::uuid
        AND meter_code = ${params.meterCode}
        AND remaining > 0
        AND kind IN ('promo', 'paid')
        AND (expires_on IS NULL OR expires_on >= CURRENT_DATE)
      ORDER BY CASE WHEN kind = 'promo' THEN 0 ELSE 1 END ASC, expires_on ASC NULLS LAST, created_at ASC
      LIMIT 1
    `.catch(() => []);

    if (credits[0] && credits[0].remaining >= qty) {
      await sql`
        UPDATE merchant_credit_ledger SET remaining = remaining - ${qty} WHERE id = ${credits[0].id}::uuid
      `.catch(() => {});
      remaining = credits[0].remaining - qty;
    } else if (params.meterCode === "shopper_conversations") {
      // NEVER block shopper replies; degrade to compact/fast model
      degradedModel = true;
    } else {
      softPauseOptional = true;
    }
  }

  await sql`
    INSERT INTO billing_usage_events (event_id, merchant_id, meter_code, quantity, degraded_mode)
    VALUES (${params.eventId}, ${params.merchantId}::uuid, ${params.meterCode}, ${qty}, ${degradedModel})
    ON CONFLICT (event_id) DO NOTHING
  `.catch(() => {});

  const noticePct = allowance > 0 ? Math.min(100, Math.round(((usedSoFar + qty) / allowance) * 100)) : 100;

  return {
    allowed: !softPauseOptional,
    duplicate: false,
    degradedModel,
    softPauseOptional,
    remainingAllowance: Math.max(0, remaining - qty),
    noticePct,
  };
}

// ─── Documented 30s In-Memory Cache for Platform Settings Only (§1 #8 & §15) ─

const SETTINGS_CACHE = new Map<string, { value: unknown; expiresAt: number }>();
const SETTINGS_TTL_MS = 30_000;

export async function getPlatformSetting<T = unknown>(key: string, fallback: T): Promise<T> {
  const cached = SETTINGS_CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value as T;
  }
  const [row] = await sql<{ value_json: unknown }[]>`
    SELECT value_json FROM platform_settings WHERE key = ${key} LIMIT 1
  `.catch(() => []);
  const val = row ? (row.value_json as T) : fallback;
  SETTINGS_CACHE.set(key, { value: val, expiresAt: Date.now() + SETTINGS_TTL_MS });
  return val;
}

export function invalidatePlatformSettingCache(key?: string) {
  if (key) SETTINGS_CACHE.delete(key);
  else SETTINGS_CACHE.clear();
}

// ─── Controlled Interaction PII Redaction & Telemetry Scrubber (§9 & §11) ────

export function redactInteractionText(text: string): string {
  return String(text || "")
    .replace(/\b(?:\+?234|0)?[789][01]\d{8}\b/g, "[PHONE_REDACTED]")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[EMAIL_REDACTED]")
    .replace(/\b\d{8,}\b/g, "[DIGITS_REDACTED]");
}

const ALLOWED_TELEMETRY_KEYS = new Set([
  "screen",
  "channelType",
  "planCode",
  "appVersion",
  "deviceClass",
  "os",
  "latencyMs",
  "durationMs",
  "status",
  "count",
  "meter",
  "outcome",
]);

export function scrubTelemetryProperties(raw: Record<string, unknown> = {}): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!ALLOWED_TELEMETRY_KEYS.has(k)) continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      safe[k] = typeof v === "string" ? v.slice(0, 80) : v;
    }
  }
  return safe;
}

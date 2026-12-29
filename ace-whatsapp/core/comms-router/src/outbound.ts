import { logger } from "@ace/shared/logger.js";
// core/comms-router/src/outbound.ts
//
// BIBLO Flaw 1 (the WhatsApp API Margin Death Spiral): every business-initiated
// message costs money; every message inside the customer's 24h service window
// is free. This module is the single chokepoint every customer-bound message
// passes through so the two Flaw-1 levers live in one place:
//
//   1. SERVICE-WINDOW CLASSIFICATION — ingestion-service stamps
//      `conv:{phone}:window` = expiry-ms on every inbound message. We read it
//      here to decide whether this send is free (session) or billable
//      (template/business-initiated), and surface that so cost can be tracked
//      against BIBLO's <$2.50/merchant/month target.
//
//   2. MESSAGE CONSOLIDATION — BIBLO target is 2.3 messages per completed
//      order (vs 5-7 industry). `consolidate()` merges what would have been
//      several short sends into one structured message before it ever hits the
//      Graph API.
//
//   3. BAILEYS ADAPTER PATH — if the merchant has an active Baileys session
//      (vendor business line model), messages go through the gateway's HTTP
//      /send endpoint instead of the Graph API. The gateway process holds the
//      live socket in its own memory; we can only reach it via HTTP since these
//      are separate Node.js processes.
//
// The actual template registry (pre-approved WhatsApp templates) is a Phase-2
// gap; until it exists we still send via the session API when the window is
// closed, but we log the billable classification so the cost-monitoring work
// has real data to build on.

import { redis, isRedisQuotaExceeded } from "@ace/shared/clients";
import { createQueue, createWorker } from "@ace/shared/pgQueue.js";
import type { OutboundMessage } from "@ace/shared/types";
import { sendWhatsAppMessage } from "./whatsapp";

/** How a send is billed by Meta. */
export type SendClass = "free_session" | "billable_business_initiated";

function normalizeGatewayUrl(raw?: string): string {
  const base = (raw || "http://127.0.0.1:3005").trim().replace(/\/+$/, "");
  return base.replace(/^(https?:\/\/)localhost(?=[:/]|$)/i, "$1127.0.0.1");
}

const GATEWAY_URL = normalizeGatewayUrl(process.env.BAILEYS_GATEWAY_URL);

function isGraphApiConfigured(): boolean {
  return Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() ||
    process.env.WHATSAPP_ACCESS_TOKEN_FALLBACK?.trim() ||
    process.env.WHATSAPP_TOKEN?.trim()
  );
}

function windowKey(merchantId: string, phone: string) {
  return `conv:${merchantId}:${phone}:window`;
}

/**
 * Pure classifier: given the window expiry (epoch ms, or null if none) and the
 * current time, is a send free or billable? Separated out so it is trivially
 * testable without Redis.
 */
export function classifyWindow(expiresAtMs: number | null, nowMs: number): SendClass {
  if (expiresAtMs !== null && expiresAtMs > nowMs) return "free_session";
  return "billable_business_initiated";
}

/**
 * Merge multiple message fragments into ONE structured message. Empty/blank
 * fragments are dropped. This is the outbound complement to the inbound
 * debounce — it stops the agent loop from emitting three sends when one will do.
 */
export function consolidate(parts: Array<string | undefined | null>): string {
  return parts
    .map((p) => (p ?? "").trim())
    .filter((p) => p.length > 0)
    .join("\n\n");
}

interface BaileysSendResult {
  sent: boolean;
  status?: number;
  error?: string;
  authError?: boolean;
}

/**
 * Try to send via the Baileys gateway's HTTP /send endpoint.
 */
async function tryBaileysHttpSend(msg: OutboundMessage, merchantId: string): Promise<BaileysSendResult> {
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const internalSecret = process.env.INTERNAL_SERVICE_SECRET?.trim();
    if (internalSecret) headers["x-internal-secret"] = internalSecret;
    const res = await fetch(`${GATEWAY_URL}/send`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...msg, merchantId }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      return { sent: true, status: res.status };
    }
    const rawBody = await res.text().catch(() => "");
    let errorMsg = rawBody || "unknown error";
    try {
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      if (parsed?.error) errorMsg = String(parsed.error);
    } catch {}

    if (res.status === 503) {
      logger.warn(`[outbound] Gateway /send returned 503 (no live session): ${errorMsg}`);
      return { sent: false, status: 503, error: errorMsg };
    }
    if (res.status === 401 || res.status === 403) {
      logger.error(
        `[outbound] Gateway /send AUTH ERROR (${res.status}): ${errorMsg} — verify INTERNAL_SERVICE_SECRET matches between comms-router and baileys-gateway!`,
        { gatewayUrl: GATEWAY_URL, merchantId }
      );
      return { sent: false, status: res.status, error: errorMsg, authError: true };
    }
    logger.warn(`[outbound] Gateway /send returned HTTP ${res.status}: ${errorMsg}`, {
      gatewayUrl: GATEWAY_URL,
      merchantId,
      body: rawBody.slice(0, 300),
    });
    return { sent: false, status: res.status, error: errorMsg };
  } catch (err: any) {
    logger.warn("[outbound] Baileys gateway unreachable", {
      gatewayUrl: GATEWAY_URL,
      merchantId,
      err: err?.message,
    });
    return { sent: false, error: err?.message || "gateway unreachable" };
  }
}

/**
 * The one outbound entry point. Reads the service window, classifies the send,
 * logs the classification (for cost monitoring), and delegates to the correct
 * sender — either the vendor's Baileys session (always free, via HTTP) or the
 * Meta Graph API (subject to the 24h session window cost model).
 *
 * Returns the SendClass so callers/metrics can track cost attribution.
 */
export async function sendCustomerMessage(
  msg: OutboundMessage,
  phoneNumberId?: string,
  merchantId?: string,
): Promise<SendClass> {
  const targetPhone = msg.toPhone ?? msg.toSenderId ?? "";
  console.log(`\n💬 [WHATSAPP OUTBOUND to ${targetPhone}]: ${msg.text}\n`);

  // ── Baileys fast path (HTTP to gateway process) ───────────────────────────
  // The gateway holds live Baileys sockets in its own process memory.
  // We reach them via HTTP — never via direct function import.
  if (merchantId) {
    const gwResult = await tryBaileysHttpSend(msg, merchantId);
    if (gwResult.sent) return "free_session";

    // Do NOT silently mask a 401/403 secret mismatch behind a broken Graph API fallback
    if (gwResult.authError && !isGraphApiConfigured()) {
      throw new Error(
        `Baileys gateway rejected /send with HTTP ${gwResult.status} (${gwResult.error}) and Meta Graph API is not configured. Check INTERNAL_SERVICE_SECRET.`
      );
    }

    if (!isGraphApiConfigured()) {
      logger.error(
        `[outbound] Delivery failed via Baileys gateway (${gwResult.status ?? "unreachable"}: ${gwResult.error}) and no Meta Graph API token is configured`,
        { merchantId, targetPhone, gatewayUrl: GATEWAY_URL }
      );
    } else {
      logger.warn(
        `[outbound] Falling back to Meta Graph API after gateway error (${gwResult.status ?? "unreachable"}: ${gwResult.error})`,
        { merchantId, targetPhone }
      );
    }
  }

  // ── Meta Graph API path ──────────────────────────────────────────────────
  let raw: string | null = null;
  if (!isRedisQuotaExceeded()) {
    try {
      raw = await redis.get(windowKey(merchantId ?? "", targetPhone || ""));
    } catch (err: any) {
      logger.warn(`[outbound] Could not read service window from Redis (${err?.message}); defaulting classification`);
    }
  }
  const expiresAt = raw ? Number(raw) : null;
  const sendClass = classifyWindow(expiresAt, Date.now());

  if (sendClass === "billable_business_initiated") {
    console.info(
      `[outbound] billable send to ${targetPhone} (service window closed) — ` +
        `candidate for template fallback`,
    );
  }

  try {
    await sendWhatsAppMessage(msg, phoneNumberId ?? "", merchantId ?? "");
  } catch (err: any) {
    logger.error(`[outbound] Failed to send WhatsApp message to ${targetPhone}:`, err.message);
    // #14 FIX: Push to retry queue instead of silently dropping the message
    try {
      const retryQ = createQueue("outbound-retry");
      await retryQ.add("retry-send", { msg, phoneNumberId, merchantId }, {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
      });
      logger.warn(`[outbound] Message to ${targetPhone} queued for retry`);
    } catch (qErr: any) {
      logger.error(`[outbound] CRITICAL: could not queue retry for ${targetPhone}:`, qErr.message);
    }
  }
  return sendClass;
}

/**
 * Triggers a "composing" (typing) indicator on WhatsApp via Baileys.
 */
export async function setTypingIndicator(
  targetPhone: string,
  merchantId: string,
  presence: "composing" | "paused" = "composing"
): Promise<void> {
  let toJid = targetPhone;
  if (!targetPhone.includes("@")) {
    let bare = targetPhone.replace(/\D/g, "");
    if (bare.startsWith("0") && bare.length === 11) {
      bare = `234${bare.slice(1)}`;
    }
    toJid = `${bare}@s.whatsapp.net`;
  }
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const internalSecret = process.env.INTERNAL_SERVICE_SECRET?.trim();
    if (internalSecret) headers["x-internal-secret"] = internalSecret;
    const res = await fetch(`${GATEWAY_URL}/presence`, {
      method: "POST",
      headers,
      body: JSON.stringify({ merchantId, toJid, presence }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      logger.warn(`[outbound] failed to set typing indicator: ${res.status}`);
    }
  } catch (err) {
    logger.warn("[outbound] error setting typing indicator:", err);
  }
}

/**
 * Universal Outbound Queue Workers:
 * Listens to both `outbound_messages` and `outbound-messages` so no system messages,
 * win-back offers, emails, or order confirmations ever get stuck in the queue.
 */
export function setupOutboundWorker() {
  const handler = async (job: any) => {
    const data = job.data || {};
    const merchantId = data.merchantId;

    if (job.name === "send_email" && (data.to || data.toEmail)) {
      const { dispatchTransactionalOrCampaignEmail } = await import("@ace/shared/channels/massEmailService.js");
      const to = String(data.to || data.toEmail);
      const subject = String(data.subject || "Notification from Biblio").replace(/[\r\n]+/g, " ");
      const body = String(data.body || data.text || "");
      const escapedBody = body
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\n/g, "<br/>");
      const html = String(data.html || `<p>${escapedBody}</p>`);
      const res = await dispatchTransactionalOrCampaignEmail({
        to,
        subject,
        text: body,
        html,
        kind: data.kind === "marketing" ? "marketing" : "service",
      });
      if (!res.sent) {
        logger.warn("[outboundWorker] Email dispatch returned unsent", { to, subject, error: res.error });
      } else {
        logger.info("[outboundWorker] Dispatched outbound email", { to, subject, provider: res.provider, merchantId });
      }
      return;
    }

    const targetPhone = data.customerId || data.toPhone || data.to || data.recipient;
    const body = data.text || data.message || data.body;

    if (targetPhone && body) {
      logger.info("[outboundWorker] Processing outbound message", { job: job.name, targetPhone, merchantId });
      await sendCustomerMessage({ toPhone: targetPhone, text: body }, undefined, merchantId);
    } else {
      logger.warn("[outboundWorker] Skipping invalid outbound message job payload", { data });
    }
  };

  const w1 = createWorker("outbound_messages", handler);
  const w2 = createWorker("outbound-messages", handler);
  // Drain failed Graph API sends queued by sendCustomerMessage()
  const wRetry = createWorker("outbound-retry", async (job: any) => {
    const { msg, phoneNumberId, merchantId } = job.data || {};
    if (!msg) return;
    await sendWhatsAppMessage(msg, phoneNumberId ?? "", merchantId ?? "");
  });

  w1.on("error", (err) => logger.error("[outbound_messages] Worker error:", err));
  w2.on("error", (err) => logger.error("[outbound-messages] Worker error:", err));
  wRetry.on("error", (err) => logger.error("[outbound-retry] Worker error:", err));

  return [w1, w2, wRetry];
}

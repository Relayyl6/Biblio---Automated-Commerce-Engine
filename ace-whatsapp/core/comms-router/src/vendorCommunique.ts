// core/comms-router/src/vendorCommunique.ts
//
// Role: The single channel for delivering escalations to the merchant.
// Implements the Vendor Communiqué SMS reply-code system described in BIBLO.docx.
//
// When the AI Negotiator hits a circuit breaker (e.g. customer pushes below the
// authorized floor), it calls `escalateToHuman`. This service formats that
// escalation into a WhatsApp message and sends it to the merchant's actual phone.
//
// ── BAILEYS INTEGRATION (Phase 2) ──────────────────────────────────────────────
// If the merchant has a Baileys session active, we send the escalation directly
// via the vendor's business-line socket (free, instant, no 24h window needed).
// If no Baileys session exists, we fall back to the Graph API sender.
//
// The REPLY intercept path is also updated: if a merchant replies "1", "2", or "3"
// on the Baileys session, the messageClassifier routes the message here ONLY if
// the vendor's personal_number matches AND there is an active communiqué session
// in Redis. The numeric-code session is still stored in Redis regardless of channel.

import { redis, sql, isRedisQuotaExceeded } from "@ace/shared/clients";
import { sendWhatsAppMessage } from "./whatsapp.js";
import { dataIntelligence } from "@ace/shared/data-intelligence/engine";
import { logger } from "@ace/shared/logger";
import type { ConversationTurn } from "@ace/shared/types";
import type { NegotiationArc } from "../../ai-negotiator/src/negotiationArc.js";

// Route Baileys escalation sends over HTTP to the isolated baileys-gateway service
// (never import in-memory session Maps across process boundaries).
async function sendEscalationViaBaileysHttp(merchantId: string, toPhone: string, text: string): Promise<boolean> {
  if (process.env.USE_BAILEYS !== "true") return false;
  const gatewayUrl = (process.env.BAILEYS_GATEWAY_URL || "http://127.0.0.1:3005").replace(/\/+$/, "");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const internalSecret = process.env.INTERNAL_SERVICE_SECRET?.trim();
  if (internalSecret) headers["x-internal-secret"] = internalSecret;
  try {
    const res = await fetch(`${gatewayUrl}/send`, {
      method: "POST",
      headers,
      body: JSON.stringify({ merchantId, toPhone, text }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      logger.warn(`[VendorCommunique] Baileys gateway /send returned ${res.status}: ${bodyText.slice(0, 200)}`);
      return false;
    }
    return true;
  } catch (err: any) {
    logger.warn(`[VendorCommunique] Baileys gateway /send failed: ${err?.message || String(err)}`);
    return false;
  }
}

export interface EscalationContext {
  turn: ConversationTurn;
  arc: NegotiationArc;
}

export class VendorCommuniqueEngine {

  /**
   * Dispatches an escalation to the merchant's phone.
   *
   * Priority:
   *   1. Baileys session for the vendor → send via the business-line socket (free)
   *   2. Graph API fallback → `sendWhatsAppMessage` (billable if window closed)
   */
  public async dispatchEscalation(
    merchantId: string,
    merchantPhone: string,
    customerId: string,
    reason: string,
    context: EscalationContext
  ): Promise<void> {
    const { arc } = context;

    const customerOffer = arc.customerLastOffer
      ? `₦${arc.customerLastOffer.toLocaleString()}`
      : "an unknown price";
    const floorPrice = arc.floor > 0 ? `₦${arc.floor.toLocaleString()}` : "unknown";

    const text =
      `*ACE ESCALATION* ⚠️\n` +
      `Customer ${customerId} wants *${arc.productSku}* at ${customerOffer}.\n` +
      `Your authorized floor is ${floorPrice}.\n\n` +
      `Reply with a number:\n` +
      `*1* — Approve exception (sell at customer's price)\n` +
      `*2* — Hold firm at your floor\n` +
      `*3* — Offer a bundle pivot`;

    // ── Try Baileys first via HTTP to baileys-gateway ───────────────────────────────────────
    const sentViaBaileys = await sendEscalationViaBaileysHttp(merchantId, merchantPhone, text);

    if (!sentViaBaileys) {
      // Send SMS immediately if Baileys is offline
      await this.sendSms(merchantId, merchantPhone, text);
    } else {
      // Schedule an SMS fallback job in 5 minutes
      const { createQueue } = await import("@ace/shared/pgQueue.js");
      const smsQueue = createQueue("sms-fallback");
      await smsQueue.add(
        "fallback-sms",
        { merchantId, merchantPhone, text },
        { delay: 5 * 60 * 1000 }
      );
    }

    // ── Store the active decision session in Redis ───────────────────────────
    // TTL: 4 hours — merchant has 4 hours to reply before the session expires.
    const sessionKey = `communique:${merchantId}:active`;
    if (!isRedisQuotaExceeded()) {
      try {
        await redis.setex(sessionKey, 60 * 60 * 4, JSON.stringify({
          customerId,
          arcSessionId: arc.sessionId,
          pendingReason: reason,
          channel: sentViaBaileys ? "baileys" : "sms",
        }));
      } catch (err) {
        console.error('[VendorCommunique] Redis setex error:', err);
      }
    }

    await dataIntelligence.auditLog({
      service: "vendor-communique",
      merchantId,
      action: "escalation_dispatched",
      metadata: {
        customerId,
        reason,
        channel: sentViaBaileys ? "baileys" : "sms",
      },
    });
  }

  public async sendSms(merchantId: string, merchantPhone: string, text: string) {
    // 1. Primary (free Android SIM gateway): TextBee if configured
    const { isTextBeeConfigured, sendViaTextBee } = await import("@ace/shared/smsService.js");
    if (isTextBeeConfigured()) {
      const tb = await sendViaTextBee(merchantPhone, text);
      if (tb.sent) {
        await logger.log(`[VendorCommunique] SMS sent successfully via TextBee`, { merchantId });
        return;
      }
      await logger.warn(`[VendorCommunique] TextBee failed (${tb.error}), trying Africa's Talking fallback...`, { merchantId });
    }

    if (!process.env.AT_API_KEY) {
      logger.warn("[VendorCommunique] AT_API_KEY missing, skipping real SMS send.");
      return;
    }

    try {
      const africastalking = (await import("africastalking")).default;
      const at = africastalking({
        apiKey: process.env.AT_API_KEY,
        username: process.env.AT_USERNAME || "sandbox"
      });
      const sms = at.SMS;
      
      const formattedPhone = merchantPhone.startsWith("+") 
        ? merchantPhone 
        : `+${merchantPhone}`;
        
      await logger.log(`[VendorCommunique] Sending SMS to ${formattedPhone} via Africa's Talking Sandbox...`, { merchantId });
      
      const response = await sms.send({
        to: [formattedPhone],
        message: text,
        enqueue: true
      });
      
      await logger.log(`[VendorCommunique] SMS sent successfully:`, { merchantId, response });
    } catch (err) {
      await logger.error(`[VendorCommunique] Africa's Talking SMS failed:`, { merchantId, err });
      throw new Error("Failed to deliver escalation to vendor via SMS.");
    }
  }

  /**
   * Processes an inbound reply from the merchant.
   * If an active communiqué session exists in Redis, intercepts numeric codes.
   *
   * Returns true if the message was a valid reply code and consumed.
   * Returns false if there's no active session (message goes to normal flow).
   */
  public async handleMerchantReply(
    merchantId: string,
    replyText: string
  ): Promise<boolean> {
    const sessionKey = `communique:${merchantId}:active`;
    if (isRedisQuotaExceeded()) return false;
    let sessionRaw: string | null = null;
    try { sessionRaw = await redis.get(sessionKey); } catch (err) { console.error('[VendorCommunique] Redis get error:', err); return false; }

    if (!sessionRaw) {
      return false; // No active communiqué — not a reply we own
    }

    let session: any = null;
    try { session = JSON.parse(sessionRaw); } catch { return false; }
    const trimmed = replyText.trim();
    const digitMatch = trimmed.match(/^[123]/);
    const code = digitMatch ? digitMatch[0] : trimmed;

    let decision = "unknown";
    if (code === "1") decision = "approve_exception";
    if (code === "2") decision = "hold_firm";
    if (code === "3") decision = "offer_bundle";

    if (decision === "unknown") {
      return false; // Not a valid code — pass to normal message flow
    }

    // Persist decision (vendor_decisions table)
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantId);
    if (isUuid) {
      await sql`
        INSERT INTO vendor_decisions (merchant_id, decision_type, channel, choice, customer_id)
        VALUES (
          ${merchantId}::uuid,
          'escalation_reply',
          ${session.channel ?? "unknown"},
          ${decision},
          ${session.customerId ?? null}
        )
      `.catch((e) => logger.warn('[VendorCommunique] DB insert vendor_decisions error:', e));
    }

    if (!isRedisQuotaExceeded()) {
      await redis.del(sessionKey).catch(() => {});
    }

    // Resume the AI negotiator loop with new constraints.
    // We inject a SYSTEM message acting as the customer, so the AI sees the decision.
    const { enqueueInboundMessage } = await import("./debounce.js");
    await enqueueInboundMessage({
      waMessageId: `sys_${Date.now()}`,
      fromPhone: session.customerId,
      toPhoneNumberId: merchantId,
      timestamp: Date.now(),
      content: {
        type: "text",
        text: `[SYSTEM: The merchant responded to your escalation. Decision: ${decision}. Use this to inform your next reply to the customer.]`
      }
    });

    logger.log(
      `[VendorCommunique] Merchant ${merchantId} resolved escalation ` +
        `for ${session.customerId} with: ${decision}`
    );

    await dataIntelligence.auditLog({
      service: "vendor-communique",
      merchantId,
      action: "escalation_resolved",
      metadata: { customerId: session.customerId, decision },
    });

    return true;
  }
}

export const vendorCommunique = new VendorCommuniqueEngine();

import { createWorker, type PgJob } from "@ace/shared/pgQueue.js";
export let smsFallbackWorker: ReturnType<typeof createWorker<{ merchantId: string; merchantPhone: string; text: string }>> | null = null;

/**
 * Explicitly starts the sms-fallback worker (called once by comms-router/src/debounce.ts)
 * so importing vendorCommunique from other services does not spawn 4x duplicate workers.
 */
export function setupSmsFallbackWorker() {
  if (smsFallbackWorker) return smsFallbackWorker;
  smsFallbackWorker = createWorker<{ merchantId: string; merchantPhone: string; text: string }>(
    "sms-fallback",
    async (job: PgJob<{ merchantId: string; merchantPhone: string; text: string }>) => {
      const { merchantId, merchantPhone, text } = job.data;
      const sessionKey = `communique:${merchantId}:active`;
      if (isRedisQuotaExceeded()) {
        logger.warn(`[VendorCommunique] Redis quota exceeded — skipping SMS fallback check for ${merchantId}`);
        return;
      }
      let isActive = 0;
      try {
        isActive = await redis.exists(sessionKey);
      } catch (err: any) {
        logger.warn(`[VendorCommunique] Redis exists check unavailable (${err?.message}); skipping SMS fallback check`);
        return;
      }

      if (isActive) {
        logger.log(`[VendorCommunique] WhatsApp timeout reached for ${merchantId}. Dispatching SMS fallback.`);
        await vendorCommunique.sendSms(merchantId, merchantPhone, text);
      } else {
        logger.log(`[VendorCommunique] Skipping SMS fallback for ${merchantId} — already resolved via WhatsApp.`);
      }
    }
  );
  return smsFallbackWorker;
}

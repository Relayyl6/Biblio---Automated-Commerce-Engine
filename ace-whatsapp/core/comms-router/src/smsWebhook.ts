import { logger } from "@ace/shared/logger.js";
import Fastify from "fastify";
import fastifyRawBody from "fastify-raw-body";
import { vendorCommunique } from "./vendorCommunique.js";
import { sql } from "@ace/shared/clients.js";
import { dataIntelligence } from "@ace/shared/data-intelligence/engine.js";
import crypto from "crypto";

const app = Fastify({ logger: true });

app.register(fastifyRawBody, {
  field: "rawBody",
  global: false,
  encoding: "utf8",
  runFirst: true
});

app.get("/health", async () => ({ ok: true, service: "sms-webhook" }));

app.post("/sms/webhook", { config: { rawBody: true } }, async (request, reply) => {
  try {
    const signature = request.headers["africastalking-signature"] as string | undefined;
    const apiKey = process.env.AT_API_KEY;
    const rawStr = (request.rawBody as string) || "";

    let signatureValid = false;
    if (apiKey && signature) {
      const generatedSignature = crypto
        .createHmac("sha256", apiKey)
        .update(rawStr)
        .digest("hex");
      const a = Buffer.from(signature.trim(), "utf8");
      const b = Buffer.from(generatedSignature, "utf8");
      signatureValid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (!apiKey && process.env.NODE_ENV !== "production" && process.env.ALLOW_UNSIGNED_DEV_WEBHOOKS === "true") {
      signatureValid = true;
    }

    const { storeRawWebhookInbox, markWebhookInboxStatus } = await import("../../payment-verification/src/webhookInbox.js");
    const eventHash = crypto.createHash("sha256").update(rawStr || JSON.stringify(request.body || {})).digest("hex");
    const inbox = await storeRawWebhookInbox({
      provider: "africastalking_sms",
      providerEventId: eventHash,
      signatureValid,
      rawBody: rawStr,
      headers: { "africastalking-signature": signature ? "[present]" : "[missing]" },
    }).catch(() => ({ inserted: true, duplicate: false, inboxId: null }));

    if (!signatureValid) {
      request.log.warn("[SMS Webhook] Unauthorized or invalid signature");
      return reply.code(401).send({ error: "Unauthorized: Invalid or missing signature" });
    }
    if (inbox.duplicate) {
      return reply.code(200).send("OK");
    }

    await markWebhookInboxStatus(inbox.inboxId, "processed");

    const params = new URLSearchParams(request.rawBody as string);
    const rawFrom = params.get("from")?.trim() || "";
    const fromPhone = rawFrom.replace(/^\+/, "");
    const text = params.get("text")?.trim();

    if (!fromPhone || !text) {
      return reply.code(400).send({ error: "Invalid payload" });
    }

    const digitsOnly = fromPhone.replace(/\D/g, "");
    const normalizedFromPhone =
      digitsOnly.startsWith("0") && digitsOnly.length === 11
        ? `234${digitsOnly.slice(1)}`
        : digitsOnly || fromPhone;
    const variants = new Set([rawFrom, fromPhone, digitsOnly, `+${digitsOnly}`, normalizedFromPhone, `+${normalizedFromPhone}`]);
    if (digitsOnly.startsWith("234") && digitsOnly.length === 13) {
      variants.add(`0${digitsOnly.slice(3)}`);
      variants.add(digitsOnly.slice(3));
    } else if (digitsOnly.startsWith("0") && digitsOnly.length === 11) {
      variants.add(`234${digitsOnly.slice(1)}`);
      variants.add(`+234${digitsOnly.slice(1)}`);
    }
    const phoneList = Array.from(variants);

    // 1. Check if the sender is a Vendor
    const vendorRows = await sql<{ merchant_id: string }[]>`
      SELECT merchant_id FROM vendors
      WHERE personal_number = ANY(${phoneList}) OR business_line_number = ANY(${phoneList})
      LIMIT 1
    `.catch(() => []);
    
    const merchantId = vendorRows[0]?.merchant_id;
    if (merchantId) {
      // It's a Vendor Reply
      const handled = await vendorCommunique.handleMerchantReply(merchantId, text);
      if (handled) {
        await vendorCommunique.sendSms(merchantId, fromPhone, "Decision recorded. Continuing negotiation.");
      }
      void dataIntelligence.logAgentTrainingSignal({
        service: "sms-webhook",
        merchantId,
        signalType: "sms_decision",
        metadata: { actor: "vendor", handled, replyCode: text.trim().slice(0, 12) },
      });
      return reply.send({ success: true, handled });
    }

    // 2. Check if the sender is a Customer (Phase 2 Offline Escalation)
    const customerRows = await sql<{ merchant_id: string }[]>`
      SELECT merchant_id FROM customer_merchant_links 
      WHERE customer_id = ANY(${phoneList})
      ORDER BY created_at DESC
      LIMIT 1
    `.catch(() => []);

    const customerMatch = customerRows[0];
    if (customerMatch) {
      request.log.info(`[SMS Webhook] Customer ${fromPhone} replied via SMS. Routing to Inbox...`);
      
      // Inject into the standard Omni-Channel Debouncer so the AI Negotiator processes it natively!
      const { enqueueInboundMessage } = await import("./debounce.js");
      await enqueueInboundMessage({
        waMessageId: crypto.randomUUID(),
        fromPhone: normalizedFromPhone,
        toPhoneNumberId: customerMatch.merchant_id,
        merchantId: customerMatch.merchant_id,
        timestamp: Date.now(),
        content: {
          type: "text",
          text: text,
        },
      });

      void dataIntelligence.logAgentTrainingSignal({
        service: "sms-webhook",
        merchantId: customerMatch.merchant_id,
        signalType: "sms_decision",
        metadata: { actor: "customer", routedToCustomerInbox: true, textLength: text.length },
      });
      return reply.send({ success: true, routedToCustomerInbox: true });
    }

    request.log.warn(`[SMS Webhook] Unregistered phone number (neither vendor nor customer): ${fromPhone}`);
    return reply.send({ success: false, reason: "Unregistered phone number" });
  } catch (err) {
    request.log.error(err);
    return reply.code(500).send({ error: "Internal Server Error" });
  }
});

const port = Number(process.env.SMS_WEBHOOK_PORT || 3006);
app.listen({ port, host: "0.0.0.0" }, (err, address) => {
  if (err) {
    logger.error(err.message, { err });
    process.exit(1);
  }
  logger.log(`[smsWebhook] Server listening at ${address}`);
});

// core/payment-verification/src/index.ts
//
// The bank/PSP front door. It does for payments what ingestion-service does for
// WhatsApp: verify the signature, ack fast, dedupe, then drive exactly one
// deterministic state transition. The merchant never opens their bank app.
//
// Flow for a credit webhook:
//   1. Verify HMAC / secret hash over raw bytes (prevents forged "paid" events)
//   2. Replay attack & duplicate prevention (Redis nonce + DB provider_ref constraint)
//   3. Ack 200 immediately (prevents retry storms)
//   4. Normalize provider payload (Paystack, Flutterwave, Monnify, OPay, Bank Transfers)
//   5. Match virtual account -> open awaiting_payment order
//   6. Lock order, apply PAYMENT_CONFIRMED via state machine
//   7. Persist verified state, create micro-escrow hold, notify customer, emit stream event

import Fastify from "fastify";
import rawBody from "fastify-raw-body";
import crypto from "node:crypto";
import { createQueue, createWorker, isRedisQueueBackend, type QueueLike } from "@ace/shared/pgQueue.js";
import { sql, redis, jsonb } from "@ace/shared/clients";
import { ngnBoundaryToKoboInt } from "@ace/shared/money";
import { SharedAuthEngine } from "@ace/shared/auth";
import { dataIntelligence } from "@ace/shared/data-intelligence/engine";
import { interactionFeedback } from "@ace/shared/feedback/interactionFeedback";
import type { OrderState } from "@ace/shared/types";

import { transition, TransitionError } from "../../state-machine/src/orderStateMachine";
import { applyOrderTransition, mapStateToDbOrderStatus } from "../../state-machine/src/applyOrderTransition";
import { toCanonicalOrderStatus } from "../../state-machine/src/canonicalStateMachine";
import { sendCustomerMessage } from "../../comms-router/src/outbound";
import { renderReceiptImage } from "@ace/shared/media/documentImageRenderer";
import {
  verifyWebhookSignature,
  normalizePaymentEvent,
  classifyAmount,
  type NormalizedPayment,
} from "./paymentService";
import {
  createEscrowHold,
  markEscrowDelivered,
  releaseEscrow,
  raiseDispute,
  resolveDispute,
  refundEscrow,
} from "./escrowService";
import { buildEscrowHoldLegs, postLedgerJournal } from "./doubleEntryLedger";
import { recordSagaForwardStep } from "./orderSaga";
import { markWebhookInboxStatus, storeRawWebhookInbox } from "./webhookInbox";
import {
  buildProvidusSettlementAck,
  verifyProvidusWebhookSignature,
} from "./providusService";

export const app = Fastify({ logger: true });

await app.register(rawBody, { global: false, runFirst: true });

const PAYSTACK_SECRET = process.env.PAYSTACK_SECRET_KEY || process.env.PAYMENT_WEBHOOK_SECRET || "";
const FLUTTERWAVE_SECRET = process.env.FLUTTERWAVE_SECRET_HASH || process.env.PAYMENT_WEBHOOK_SECRET || "";
const MONNIFY_SECRET = process.env.MONNIFY_SECRET_KEY || process.env.PAYMENT_WEBHOOK_SECRET || "";
const OPAY_SECRET = process.env.OPAY_SECRET_KEY || process.env.PAYMENT_WEBHOOK_SECRET || "";
const CANONICAL_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || "";
const LOGISTICS_SECRET = process.env.LOGISTICS_WEBHOOK_SECRET || process.env.PAYMENT_WEBHOOK_SECRET || "";

const LOCK_TTL_SECONDS = 30;

// ─── Health ───────────────────────────────────────────────────────────────────
app.get("/health", async () => ({ ok: true, service: "payment-verification" }));

// Dedicated Providus Bank VPS Settlement Notification Webhook
// Official Providus spec requires returning { requestSuccessful, sessionId, responseMessage, responseCode }
app.post(
  "/payment/webhook/providus",
  { config: { rawBody: true } },
  async (req, reply) => {
    const rawBuffer = req.rawBody as Buffer;
    if (!rawBuffer || !Buffer.isBuffer(rawBuffer)) {
      return reply.code(200).send(buildProvidusSettlementAck("", "02"));
    }

    let parsed: Record<string, any> | null = null;
    try {
      parsed = JSON.parse(rawBuffer.toString("utf8"));
    } catch {
      parsed = null;
    }

    const sessionId = String(parsed?.sessionId || parsed?.settlementId || "");
    const signatureHeader = req.headers["x-auth-signature"] as string | undefined;
    const signatureValid = verifyProvidusWebhookSignature(signatureHeader);

    const inbox = await storeRawWebhookInbox({
      provider: "providus",
      providerEventId: sessionId || crypto.createHash("sha256").update(rawBuffer).digest("hex"),
      signatureValid,
      rawBody: rawBuffer.toString("utf8"),
      headers: {
        "x-auth-signature": signatureHeader ? "[present]" : "[missing]",
      },
    }).catch(() => ({ inserted: true, duplicate: false, inboxId: null }));

    if (!signatureValid) {
      app.log.warn({ sessionId }, "Providus webhook X-Auth-Signature verification failed");
      return reply.code(200).send(buildProvidusSettlementAck(sessionId, "02"));
    }

    if (inbox.duplicate) {
      return reply.code(200).send(buildProvidusSettlementAck(sessionId, "01"));
    }

    const payment = parsed ? normalizePaymentEvent(parsed) : null;
    if (!payment) {
      await markWebhookInboxStatus(inbox.inboxId, "rejected", "unrecognized_providus_payload");
      return reply.code(200).send(buildProvidusSettlementAck(sessionId, "02"));
    }

    try {
      await getWebhookQueue().add(
        "process-payment",
        { payment, inboxId: inbox.inboxId },
        {
          jobId: `wh_providus_${payment.providerRef}`,
          removeOnComplete: true,
          attempts: 5,
          backoff: { type: "exponential", delay: 2000 },
        },
      );
      return reply.code(200).send(buildProvidusSettlementAck(sessionId, "00"));
    } catch (err) {
      app.log.warn({ err, sessionId }, "BullMQ unavailable for Providus webhook; processing inline");
      try {
        await handlePayment(payment);
        await markWebhookInboxStatus(inbox.inboxId, "processed");
        return reply.code(200).send(buildProvidusSettlementAck(sessionId, "00"));
      } catch (inlineErr: any) {
        await markWebhookInboxStatus(inbox.inboxId, "dead_letter", inlineErr?.message);
        return reply.code(200).send(buildProvidusSettlementAck(sessionId, "03"));
      }
    }
  },
);

let webhookQueue: QueueLike | null = null;
function getWebhookQueue(): QueueLike {
  if (!webhookQueue) {
    webhookQueue = createQueue("payment-webhooks");
  }
  return webhookQueue;
}

let paymentVerifiedStreamQueue: QueueLike | null = null;
function getPaymentVerifiedStreamQueue(): QueueLike {
  if (!paymentVerifiedStreamQueue) {
    paymentVerifiedStreamQueue = createQueue("payment-verified-stream");
  }
  return paymentVerifiedStreamQueue;
}

let webhookWorkerStarted = false;
function ensureWebhookWorker() {
  if (webhookWorkerStarted || process.env.NODE_ENV === "test") return;
  webhookWorkerStarted = true;
  const worker = createWorker(
    "payment-webhooks",
    async (job) => {
      if (job.name === "process-payment") {
        const { payment, inboxId } = job.data as { payment: NormalizedPayment; inboxId: string | null };
        await markWebhookInboxStatus(inboxId, "processing");
        try {
          await handlePayment(payment);
          await markWebhookInboxStatus(inboxId, "processed");
        } catch (err: any) {
          await markWebhookInboxStatus(inboxId, "dead_letter", err?.message);
          throw err;
        }
      } else if (job.name === "process-logistics") {
        const { body, inboxId } = job.data as { body: Record<string, any>; inboxId: string | null };
        await markWebhookInboxStatus(inboxId, "processing");
        try {
          await processLogisticsWebhookBody(body);
          await markWebhookInboxStatus(inboxId, "processed");
        } catch (err: any) {
          await markWebhookInboxStatus(inboxId, "dead_letter", err?.message);
          throw err;
        }
      }
    },
  );
  worker.on("error", (err) => app.log.error({ err }, "payment-webhooks worker error"));
}
ensureWebhookWorker();

// ─── Webhook ────────────────────────────────────────────────────────────────────

app.post(
  "/payment/webhook",
  { config: { rawBody: true } },
  async (req, reply) => {
    let signature = req.headers["x-ace-signature"] as string | undefined;
    let secret = CANONICAL_SECRET;
    let providerHint = "canonical";

    if (req.headers["x-paystack-signature"]) {
      signature = req.headers["x-paystack-signature"] as string;
      secret = PAYSTACK_SECRET;
      providerHint = "paystack";
    } else if (req.headers["verif-hash"]) {
      signature = req.headers["verif-hash"] as string;
      secret = FLUTTERWAVE_SECRET;
      providerHint = "flutterwave";
    } else if (req.headers["monnify-signature"]) {
      signature = req.headers["monnify-signature"] as string;
      secret = MONNIFY_SECRET;
      providerHint = "monnify";
    } else if (req.headers["x-opay-signature"]) {
      signature = req.headers["x-opay-signature"] as string;
      secret = OPAY_SECRET;
      providerHint = "opay";
    } else if (req.headers["x-auth-signature"]) {
      const provId = process.env.PROVIDUS_CLIENT_ID?.trim() || "";
      const provSecret = process.env.PROVIDUS_CLIENT_SECRET?.trim() || "";
      signature = req.headers["x-auth-signature"] as string;
      secret = provId && provSecret ? `${provId}:${provSecret}` : "";
      providerHint = "providus";
    }

    const rawBuffer = req.rawBody as Buffer;
    if (!rawBuffer || !Buffer.isBuffer(rawBuffer)) {
      return reply.code(400).send({ error: "Missing raw request body" });
    }

    const signatureValid = verifyWebhookSignature(rawBuffer, signature, secret, providerHint);
    const payloadHash = crypto.createHash("sha256").update(rawBuffer).digest("hex");

    let parsedBody: unknown = null;
    try {
      parsedBody = JSON.parse(rawBuffer.toString("utf-8"));
    } catch {
      parsedBody = null;
    }

    const rawObj = (parsedBody && typeof parsedBody === "object" ? parsedBody : {}) as Record<string, any>;
    const providerEventId =
      String(rawObj?.data?.reference || rawObj?.data?.id || rawObj?.reference || payloadHash);

    // 1. Store raw webhook in durable webhook_inbox FIRST
    const inbox = await storeRawWebhookInbox({
      provider: providerHint,
      providerEventId,
      signatureValid,
      rawBody: rawBuffer.toString("utf8"),
      headers: {
        providerHint,
        signature: signature ? "[present]" : "[missing]",
      },
    }).catch(() => ({ inserted: true, duplicate: false, inboxId: null }));

    if (!signatureValid) {
      app.log.warn({ providerHint, signature: signature ? "provided" : "missing" }, "Webhook signature verification failed");
      return reply.code(401).send({ error: "Invalid webhook signature" });
    }

    if (inbox.duplicate) {
      return reply.code(200).send({ ok: true, duplicate: true });
    }

    if (!parsedBody) {
      await markWebhookInboxStatus(inbox.inboxId, "rejected", "invalid_json");
      return reply.code(400).send({ error: "Invalid JSON payload" });
    }

    const rawBodyObj = parsedBody as Record<string, any>;
    const rawEvent = String(rawBodyObj.event || "").toLowerCase();
    if (
      rawEvent === "charge.failed" ||
      rawEvent === "payment.failed" ||
      rawEvent === "payment.soft_failed" ||
      rawEvent === "transfer.failed"
    ) {
      const failData = (rawBodyObj.data || rawBodyObj) as Record<string, any>;
      const van =
        failData?.authorization?.receiver_bank_account_number ||
        failData?.metadata?.virtualAccountNumber ||
        failData?.virtualAccount;
      const errorCode =
        String(failData?.gateway_response || failData?.message || rawEvent);
      if (van) {
        const matched = await findOrderByVirtualAccount(String(van));
        if (matched) {
          await sql`
            INSERT INTO outbox_events (event_type, payload, status)
            VALUES (
              'payment.soft_failed',
              ${jsonb({
                orderId: matched.orderId,
                merchantId: matched.merchantId,
                customerId: matched.customerId,
                errorCode,
                virtualAccountNumber: van,
                provider: providerHint,
                timestamp: Date.now(),
              })},
              'pending'
            )
          `;
        }
      }
      await markWebhookInboxStatus(inbox.inboxId, "processed");
      return reply.code(200).send({ ok: true, softFailedRecorded: true });
    }

    const payment = normalizePaymentEvent(parsedBody);

    if (!payment) {
      await markWebhookInboxStatus(inbox.inboxId, "processed");
      app.log.info("payment webhook ignored (not an actionable credit event or currency mismatch/zero amount)");
      return reply.code(200).send({ ok: true, ignored: true });
    }

    // 2. Check durable DB transactions table
    const existingTx = await sql<{ id: string }[]>`
      SELECT id FROM transactions WHERE provider_ref = ${payment.providerRef} LIMIT 1
    `;
    if (existingTx.length > 0) {
      await markWebhookInboxStatus(inbox.inboxId, "processed");
      app.log.info({ providerRef: payment.providerRef }, "Duplicate payment webhook detected in DB — ignoring replay");
      return reply.code(200).send({ ok: true, duplicate: true });
    }

    // 3. Enqueue async processing and ack 200 fast (with safe inline fallback if Redis unavailable)
    try {
      await getWebhookQueue().add(
        "process-payment",
        { payment, inboxId: inbox.inboxId },
        { jobId: `wh_pay_${payment.providerRef}`, removeOnComplete: true, attempts: 5, backoff: { type: "exponential", delay: 2000 } },
      );
      return reply.code(200).send({ ok: true, queued: true });
    } catch {
      try {
        await handlePayment(payment);
        await markWebhookInboxStatus(inbox.inboxId, "processed");
        return reply.code(200).send({ ok: true });
      } catch (err: any) {
        await markWebhookInboxStatus(inbox.inboxId, "dead_letter", err?.message);
        app.log.error({ err, providerRef: payment.providerRef }, "payment handling failed");
        return reply.code(500).send({ error: "Payment processing failed" });
      }
    }
  },
);

// ─── Core handler ────────────────────────────────────────────────────────────────

async function handlePayment(payment: NormalizedPayment): Promise<void> {
  const order = await findOrderByVirtualAccount(payment.virtualAccount);

  if (!order) {
    app.log.warn({ payment }, "unmatched payment — no awaiting_payment order for VAN");
    await recordUnmatchedTransaction(payment);
    return;
  }

  const lockKey = `lock:payment:${order.orderId}`;
  let lock: string | null = null;
  let acquiredRedisLock = false;
  // Best-effort Redis lock; fall through to Postgres atomic state guard if Upstash quota is exhausted
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      lock = await redis.set(lockKey, "1", "EX", LOCK_TTL_SECONDS, "NX");
      if (lock) {
        acquiredRedisLock = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    } catch (lockErr: any) {
      app.log.warn({ orderId: order.orderId, err: lockErr?.message }, "Redis payment lock unavailable — continuing with Postgres atomic guard");
      lock = "pg_fallback";
      break;
    }
  }

  if (!lock) {
    app.log.warn({ orderId: order.orderId }, "Payment lock acquisition failed after retries — throwing retryable error for queue backoff");
    throw new Error(`PAYMENT_LOCK_BUSY:${order.orderId}`);
  }

  try {
    // Re-verify current order state under lock to prevent race condition with payment timer expiration
    const currentOrderRows = await sql<{
      id: string;
      merchant_id: string;
      customer_id: string;
      phone_number_id: string;
      state: OrderState;
    }[]>`
      SELECT o.id, o.merchant_id, o.customer_id, m.phone_number_id, o.state
      FROM orders o
      JOIN merchants m ON m.id = o.merchant_id
      WHERE o.id = ${order.orderId}
      LIMIT 1
    `;
    const currentOrder = currentOrderRows[0];
    if (!currentOrder) {
      await recordUnmatchedTransaction(payment);
      return;
    }

    // If order was cancelled right before or during lock acquisition
    if (currentOrder.state.status !== "awaiting_payment") {
      app.log.warn({ orderId: order.orderId, currentStatus: currentOrder.state.status }, "Order no longer awaiting_payment — recording transaction and escalating for review");
      await sql.begin(async (tx) => {
        const q = tx as unknown as typeof sql;
        await q`
          insert into transactions
            (order_id, merchant_id, customer_id, amount, virtual_account, provider_ref, status)
          values (
            ${currentOrder.id}, ${currentOrder.merchant_id}, ${currentOrder.customer_id},
            ${payment.amountNgn}, ${payment.virtualAccount}, ${payment.providerRef}, 'expired_paid'
          )
          on conflict (provider_ref) do nothing
        `;
        await q`
          insert into outbox_events (event_type, payload, status)
          values (
            'payment.expired_paid',
            ${jsonb({
              orderId: currentOrder.id,
              merchantId: currentOrder.merchant_id,
              customerId: currentOrder.customer_id,
              amountNgn: payment.amountNgn,
              providerRef: payment.providerRef,
              currentStatus: currentOrder.state.status,
              timestamp: Date.now(),
            })},
            'pending'
          )
        `;
      });
      // Create escrow hold so money is protected until review
      await createEscrowHold(currentOrder.id, currentOrder.merchant_id, currentOrder.customer_id, payment.amountNgn);
      return;
    }

    let newState: OrderState;
    try {
      newState = transition(currentOrder.state, {
        type: "PAYMENT_CONFIRMED",
        amount: payment.amountNgn,
        paidAt: Date.now(),
      });
    } catch (err) {
      if (err instanceof TransitionError) {
        await handleUnderpayment(order, payment);
        return;
      }
      throw err;
    }

    let updatedRows: { id: string }[] = [];
    await sql.begin(async (tx) => {
      const q = tx as unknown as typeof sql;
      const dbStatus = mapStateToDbOrderStatus(newState.status);
      const canonicalFrom = toCanonicalOrderStatus(currentOrder.state.status);
      const canonicalTo = toCanonicalOrderStatus(newState.status);
      const paidKobo = ngnBoundaryToKoboInt(payment.amountNgn);

      updatedRows = await q<{ id: string }[]>`
        update orders
        set state = ${jsonb(newState)},
            status = ${dbStatus}::order_status,
            state_v2 = ${canonicalTo},
            amount_kobo = COALESCE(amount_kobo, ${paidKobo}),
            updated_at = now()
        where id = ${order.orderId}
          and state->>'status' = 'awaiting_payment'
        returning id
      `;
      if (updatedRows.length === 0) return;

      const seqRows = await q<{ next_seq: number }[]>`
        SELECT COALESCE(MAX(sequence_num), 0) + 1 AS next_seq
        FROM order_events
        WHERE order_id = ${order.orderId}::uuid
      `;
      await q`
        insert into order_events (
          order_id, sequence_num, from_status, to_status, event_type, payload, actor
        ) values (
          ${order.orderId}::uuid,
          ${Number(seqRows[0]?.next_seq ?? 1)},
          ${canonicalFrom},
          ${canonicalTo},
          'PAYMENT_CONFIRMED',
          ${jsonb({ providerRef: payment.providerRef, amountKobo: paidKobo, currency: 'NGN' })},
          'payment_webhook'
        )
      `;

      // Post balanced double-entry ledger journal in integer kobo
      await postLedgerJournal(
        {
          orderId: order.orderId,
          currency: 'NGN',
          idempotencyKey: `hold:${order.orderId}:${payment.providerRef}`,
          description: `Escrow hold for payment ${payment.providerRef}`,
          legs: buildEscrowHoldLegs({
            merchantId: order.merchantId,
            grossPaidKobo: paidKobo,
          }),
          metadata: { providerRef: payment.providerRef },
        },
        q,
      );

      await q`
        insert into order_audit_logs (
          id, order_id, tenant_id, previous_status, new_status, changed_at, metadata
        ) values (
          gen_random_uuid(),
          ${order.orderId}::uuid,
          ${order.merchantId}::uuid,
          ${currentOrder.state.status},
          ${newState.status},
          now(),
          ${jsonb({ actor: "payment_webhook", providerRef: payment.providerRef, amountNgn: payment.amountNgn })}
        )
      `;

      const txRows = await q<{ id: string }[]>`
        insert into transactions
          (order_id, merchant_id, customer_id, amount, virtual_account, provider_ref, status)
        values (
          ${order.orderId}, ${order.merchantId}, ${order.customerId},
          ${payment.amountNgn}, ${payment.virtualAccount}, ${payment.providerRef},
          ${classifyAmount(payment.amountNgn, order.total) === "overpaid" ? "overpaid" : "confirmed"}
        )
        on conflict (provider_ref) do nothing
        returning id
      `;

      // Dynamic Fee Padding & Escrow Hold Calculation
      const mFeeRows = await q<{ platform_fee_percent: number; fee_padding_model: string }[]>`
        SELECT platform_fee_percent, fee_padding_model FROM merchants WHERE id = ${order.merchantId} LIMIT 1
      `;
      const feeModel = mFeeRows[0]?.fee_padding_model || "customer_padded";
      const biblioFeeRate = Number(mFeeRows[0]?.platform_fee_percent ?? 3.0) / 100.0;
      const vanFeeRate = 0.02; // Providus / Paystack VAN service fee

      let dealPrice = payment.amountNgn;
      if (feeModel === "customer_padded") {
        dealPrice = Math.round(payment.amountNgn / (1 + vanFeeRate + biblioFeeRate));
      } else {
        dealPrice = Math.round(payment.amountNgn * (1 - vanFeeRate - biblioFeeRate));
      }
      dealPrice = Math.max(1, dealPrice);

      // Create escrow hold; auto_release_at stays NULL until verified delivery
      if (txRows.length > 0) {
        await q`
          insert into escrow_accounts (
            order_id, merchant_id, customer_id, amount, status, held_at, auto_release_at, created_at, updated_at
          )
          values (
            ${order.orderId}, ${order.merchantId}, ${order.customerId},
            ${dealPrice}, 'held', now(), null, now(), now()
          )
          on conflict do nothing
        `;
      }

      await q`
        insert into outbox_events (event_type, payload, status)
        values (
          'payment_confirmed',
          ${jsonb({
            orderId: order.orderId,
            merchantId: order.merchantId,
            customerId: order.customerId,
            amountNgn: payment.amountNgn,
            providerRef: payment.providerRef,
            timestamp: Date.now(),
          })},
          'pending'
        )
      `;
    });

    if (updatedRows.length === 0) {
      app.log.warn({ orderId: order.orderId }, "Duplicate payment webhook — order already marked paid, skipping");
      return;
    }

    await recordSagaForwardStep(order.orderId, "HOLD_FUNDS", {
      providerRef: payment.providerRef,
      amountKobo: ngnBoundaryToKoboInt(payment.amountNgn),
    }).catch(() => {});

    await redis.del(`order:${order.orderId}:timer`).catch(() => {});

    let receiptImageUrl: string | undefined;
    try {
      const mInfo = await sql<{ name: string }[]>`
        SELECT name FROM merchants WHERE id = ${order.merchantId}::uuid LIMIT 1
      `.catch(() => []);
      const stateItems = Array.isArray((newState as any).items) ? (newState as any).items : [];
      const receiptItems = stateItems.map((it: any) => ({
        name: String(it.name || it.sku || "Order Item"),
        quantity: Number(it.quantity || 1),
        unitPriceNgn: Number(it.agreedPrice ?? it.unitPrice ?? it.price ?? payment.amountNgn),
      }));
      const receiptNumber = `RCT-${order.orderId.slice(0, 8).toUpperCase()}`;
      const renderedReceipt = await renderReceiptImage({
        merchantName: mInfo[0]?.name || "Biblio Store",
        receiptNumber,
        orderId: order.orderId,
        providerRef: payment.providerRef,
        customerPhoneOrName: order.customerId,
        items: receiptItems,
        amountPaidNgn: payment.amountNgn,
        virtualAccount: payment.virtualAccount,
        fulfillmentType: (newState as any).fulfillmentType === "pickup" ? "pickup" : "delivery",
      });
      receiptImageUrl = renderedReceipt.imageUrl;
      await sql`
        INSERT INTO document_renders (
          merchant_id, order_id, customer_id, doc_type, reference_id, image_url, local_path, sha256, metadata
        ) VALUES (
          ${order.merchantId}::uuid, ${order.orderId}::uuid, ${order.customerId},
          'receipt', ${receiptNumber}, ${renderedReceipt.imageUrl}, ${renderedReceipt.localPath},
          ${renderedReceipt.sha256}, ${jsonb({ amountNgn: payment.amountNgn, providerRef: payment.providerRef })}
        )
      `.catch(() => {});
    } catch (receiptErr) {
      app.log.warn({ receiptErr, orderId: order.orderId }, "Receipt image rendering skipped");
    }

    await sendCustomerMessage(
      {
        toPhone: order.customerId,
        mediaUrl: receiptImageUrl,
        text:
          `✅ Payment of ₦${payment.amountNgn.toLocaleString()} confirmed — thank you! ` +
          `Your order is now being prepared. We'll let you know the moment it's on the way. 🎉`,
      },
      order.phoneNumberId,
      order.merchantId
    );

    app.log.info({ orderId: order.orderId, amount: payment.amountNgn }, "payment verified");

    // Telemetry
    dataIntelligence.captureOrderStateChange({
      merchantId: order.merchantId,
      customerId: order.customerId,
      orderId: order.orderId,
      fromState: "awaiting_payment",
      toState: "payment_verified",
      timestamp: Date.now(),
    }).catch(err => app.log.error({ err, merchantId: order.merchantId, orderId: order.orderId }, "Telemetry captureOrderStateChange failed"));

    // Close RL Bandit & RAG Learning Feedback Loop
    interactionFeedback.recordOrderOutcome({
      merchantId: order.merchantId,
      customerId: order.customerId,
      outcome: 'completed_discount',
      marginRealized: payment.amountNgn,
      finalPrice: payment.amountNgn,
    }).catch(err => app.log.error({ err, orderId: order.orderId }, "interactionFeedback.recordOrderOutcome failed"));

    // Publish payment.verified event so logistics-coordination can auto-book a rider
    const streamPayload = {
      orderId: order.orderId,
      merchantId: order.merchantId,
      customerId: order.customerId,
      phoneNumberId: order.phoneNumberId,
      amountNgn: String(payment.amountNgn),
      itemsJson: JSON.stringify((newState as any).items ?? []),
    };
    if (isRedisQueueBackend()) {
      await redis.xadd("stream:payments.verified", "*",
        "orderId", streamPayload.orderId,
        "merchantId", streamPayload.merchantId,
        "customerId", streamPayload.customerId,
        "phoneNumberId", streamPayload.phoneNumberId,
        "amountNgn", streamPayload.amountNgn,
        "itemsJson", streamPayload.itemsJson,
      );
    } else {
      await getPaymentVerifiedStreamQueue().add("payment.verified", streamPayload, {
        jobId: `payment_verified:${order.orderId}`,
        removeOnComplete: true,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
      });
    }
  } finally {
    if (acquiredRedisLock) {
      await redis.del(lockKey).catch(() => {});
    }
  }
}

// ─── Underpayment & unmatched ────────────────────────────────────────────────────

async function handleUnderpayment(order: MatchedOrder, payment: NormalizedPayment): Promise<void> {
  await sql`
    insert into transactions
      (order_id, merchant_id, customer_id, amount, virtual_account, provider_ref, status)
    values (
      ${order.orderId}, ${order.merchantId}, ${order.customerId},
      ${payment.amountNgn}, ${payment.virtualAccount}, ${payment.providerRef}, 'underpaid'
    )
    on conflict (provider_ref) do nothing
  `;

  const rows = await sql`
    SELECT SUM(amount) as sum FROM transactions WHERE order_id = ${order.orderId} AND status != 'failed'
  `;
  const totalPaid = Math.round(Number(rows[0]?.sum ?? 0) * 100) / 100;
  const balance = Math.round((order.total - totalPaid) * 100) / 100;

  dataIntelligence.auditLog({
    service: "payment-verification",
    merchantId: order.merchantId,
    action: "underpayment_detected",
    metadata: {
      orderId: order.orderId,
      customerId: order.customerId,
      expected: order.total,
      received: payment.amountNgn,
      balance,
    },
  }).catch(err => app.log.error({ err, orderId: order.orderId, merchantId: order.merchantId }, "Telemetry auditLog for underpayment failed"));

  await sendCustomerMessage(
    {
      toPhone: order.customerId,
      text:
        `I've received ₦${payment.amountNgn.toLocaleString()}, but the order total is ` +
        `₦${order.total.toLocaleString()}. Please send the balance of ` +
        `₦${balance.toLocaleString()} to the same account to complete your order. 🙏`,
    },
    order.phoneNumberId,
  );
  app.log.warn({ orderId: order.orderId, balance }, "underpayment recorded");
}

async function recordUnmatchedTransaction(payment: NormalizedPayment): Promise<void> {
  app.log.error(
    { providerRef: payment.providerRef, virtualAccount: payment.virtualAccount, amount: payment.amountNgn },
    "UNMATCHED PAYMENT — manual reconciliation required",
  );

  dataIntelligence.auditLog({
    service: "payment-verification",
    merchantId: "unmatched",
    action: "unmatched_van_payment",
    metadata: {
      providerRef: payment.providerRef,
      virtualAccount: payment.virtualAccount,
      amount: payment.amountNgn,
    },
  }).catch(err => app.log.error({ err, providerRef: payment.providerRef }, "Telemetry auditLog for unmatched payment failed"));
}

// ─── Order lookup ────────────────────────────────────────────────────────────────

interface MatchedOrder {
  orderId: string;
  merchantId: string;
  customerId: string;
  phoneNumberId: string;
  total: number;
  state: OrderState;
}

async function findOrderByVirtualAccount(van: string): Promise<MatchedOrder | null> {
  const rows = await sql<
    {
      id: string;
      merchant_id: string;
      customer_id: string;
      phone_number_id: string;
      state: OrderState;
    }[]
  >`
    select o.id, o.merchant_id, o.customer_id, m.phone_number_id, o.state
    from orders o
    join merchants m on m.id = o.merchant_id
    where o.state->>'virtualAccountNumber' = ${van}
      and o.state->>'status' = 'awaiting_payment'
    limit 1
  `;
  const row = rows[0];
  if (!row) return null;

  const state = row.state;
  if (state.status !== "awaiting_payment") return null;

  return {
    orderId: row.id,
    merchantId: row.merchant_id,
    customerId: row.customer_id,
    phoneNumberId: row.phone_number_id,
    total: state.total,
    state,
  };
}

// ─── Logistics Webhook (Escrow Payout + Exception Routing) ─────────────────────

function isLogisticsSignatureValid(rawBuffer: Buffer, signature: string | undefined): boolean {
  if (!LOGISTICS_SECRET) {
    return (
      process.env.NODE_ENV !== "production" &&
      process.env.ALLOW_UNSIGNED_DEV_WEBHOOKS === "true"
    );
  }
  return verifyWebhookSignature(rawBuffer, signature, LOGISTICS_SECRET, "canonical");
}

app.post("/logistics/webhook", { config: { rawBody: true } }, async (req, reply) => {
  const signature = (req.headers["x-signature"] ??
    req.headers["x-webhook-signature"] ??
    req.headers["x-ace-signature"]) as string | undefined;

  const raw = (req.rawBody as Buffer) || Buffer.from(JSON.stringify(req.body ?? {}));
  const signatureValid = isLogisticsSignatureValid(raw, signature);
  const b = (req.body || {}) as Record<string, any>;
  const orderId = b.orderId as string | undefined;
  const status = String(b.status || "").toLowerCase();
  const dispatchId = (b.dispatchId || b.trackingNumber || "") as string;
  const eventId = orderId && status ? `${status}:${orderId}:${dispatchId}` : crypto.createHash("sha256").update(raw).digest("hex");

  const inbox = await storeRawWebhookInbox({
    provider: "logistics_canonical",
    providerEventId: eventId,
    signatureValid,
    rawBody: raw.toString("utf8"),
    headers: { signature: signature ? "[present]" : "[missing]" },
  }).catch(() => ({ inserted: true, duplicate: false, inboxId: null }));

  if (!signatureValid) {
    return reply.code(401).send({ error: "Invalid logistics webhook signature" });
  }
  if (inbox.duplicate) {
    return reply.send({ ok: true, duplicate: true });
  }

  const supported = ["delivered", "rider_assigned", "rider_cancelled", "delivery_failed"];
  if (!orderId || !supported.includes(status)) {
    await markWebhookInboxStatus(inbox.inboxId, "processed");
    return reply.send({ ok: true, ignored: true });
  }

  try {
    await getWebhookQueue().add(
      "process-logistics",
      { body: b, inboxId: inbox.inboxId },
      { jobId: `wh_log_${eventId}`, removeOnComplete: true, attempts: 5, backoff: { type: "exponential", delay: 2000 } },
    );
    return reply.send({ ok: true, queued: true });
  } catch {
    const out = await processLogisticsWebhookBody(b);
    await markWebhookInboxStatus(inbox.inboxId, "processed");
    return reply.send(out);
  }
});

async function processLogisticsWebhookBody(b: Record<string, any>) {
  const orderId = b.orderId as string;
  const status = String(b.status || "").toLowerCase();
  const dispatchId = (b.dispatchId || b.trackingNumber || "") as string;

  const lockKey = `lock:delivery:${orderId}`;
  let acquiredRedisLock = false;
  try {
    const lock = await redis.set(lockKey, "1", "EX", 30, "NX");
    if (!lock) return { ok: true, status: "locked" };
    acquiredRedisLock = true;
  } catch (lockErr: any) {
    app.log.warn({ orderId, err: lockErr?.message }, "Redis delivery lock unavailable — continuing with Postgres state guard");
  }

  try {
    const rows = await sql<{ id: string; merchant_id: string; customer_id: string; state: OrderState }[]>`
      select id, merchant_id, customer_id, state from orders where id = ${orderId}::uuid limit 1
    `;
    const order = rows[0];
    if (!order) return { ok: true, ignored: true };

    if (status === "rider_assigned" && order.state.status === "payment_verified") {
      await applyOrderTransition({
        orderId,
        actor: "logistics_webhook",
        event: {
          type: "RIDER_ASSIGNED",
          trackingUrl: String(b.trackingUrl || ""),
          dispatchId: dispatchId || undefined,
          provider: b.provider ? String(b.provider) : undefined,
        },
      });
      await recordSagaForwardStep(orderId, "DISPATCH_RIDER", { dispatchId }).catch(() => {});
      return { ok: true, transitionedTo: "out_for_delivery" };
    }

    if (status === "rider_cancelled" && order.state.status === "out_for_delivery") {
      await applyOrderTransition({
        orderId,
        actor: "logistics_webhook",
        event: {
          type: "RIDER_CANCELLED",
          reason: String(b.reason || "rider_cancelled_via_webhook"),
          dispatchId: dispatchId || undefined,
        },
        outboxEventType: "dispatch.rider_cancelled",
      });
      return { ok: true, transitionedTo: "payment_verified", exceptionQueued: true };
    }

    if (status === "delivery_failed" && order.state.status === "out_for_delivery") {
      await applyOrderTransition({
        orderId,
        actor: "logistics_webhook",
        event: {
          type: "FLAGGED_FOR_REVIEW",
          reason: `delivery_failed: ${String(b.reason || "unknown")}`,
        },
        outboxEventType: "order.needs_review",
      });
      return { ok: true, transitionedTo: "needs_review" };
    }

    if (status === "delivered" && order.state.status === "out_for_delivery") {
      await applyOrderTransition({
        orderId,
        actor: "logistics_webhook",
        event: { type: "DELIVERY_CONFIRMED" },
        metadata: { dispatchId },
      });
      await markEscrowDelivered(orderId);
      const escrowResult = await releaseEscrow(orderId, { triggeredBy: "logistics_webhook" });
      if (!escrowResult.success) {
        app.log.warn({ orderId, error: escrowResult.error }, "Escrow release deferred on delivery webhook");
      }
      return { ok: true, escrowReleased: escrowResult.success };
    }

    return { ok: true, ignored: true };
  } finally {
    if (acquiredRedisLock) {
      await redis.del(lockKey).catch(() => {});
    }
  }
}

// ─── Escrow Management Endpoints (Protected: Internal Service or Merchant JWT) ─

const INTERNAL_SERVICE_SECRET = process.env.INTERNAL_SERVICE_SECRET || "";
const authEngine = new SharedAuthEngine();

async function verifyEscrowCaller(
  req: any,
  reply: any,
  targetOrderId?: string,
  options?: { requireAdminOrInternal?: boolean }
): Promise<boolean> {
  const internalHeader = req.headers["x-internal-secret"] as string | undefined;
  if (INTERNAL_SERVICE_SECRET && internalHeader) {
    const a = Buffer.from(INTERNAL_SERVICE_SECRET, "utf8");
    const b = Buffer.from(internalHeader, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
    reply.code(401).send({ error: "Invalid internal service secret" });
    return false;
  }

  const authHeader = req.headers.authorization as string | undefined;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    reply.code(401).send({ error: "Unauthorized: Missing authentication credentials" });
    return false;
  }

  try {
    const user = await authEngine.verifyToken(authHeader.slice(7));
    if (options?.requireAdminOrInternal && user.role !== "admin") {
      reply.code(403).send({ error: "Forbidden: Dispute resolution requires admin or internal service authorization" });
      return false;
    }
    if (targetOrderId) {
      const escRows = await sql<{ merchant_id: string }[]>`
        SELECT merchant_id FROM escrow_accounts WHERE order_id = ${targetOrderId}::uuid LIMIT 1
      `;
      if (escRows[0] && user.sub !== escRows[0].merchant_id && user.role !== "admin") {
        reply.code(403).send({ error: "Forbidden: Merchant access denied for this escrow" });
        return false;
      }
    }
    return true;
  } catch {
    reply.code(401).send({ error: "Unauthorized: Invalid or expired token" });
    return false;
  }
}

app.post("/escrow/release", async (req, reply) => {
  const { orderId } = req.body as { orderId: string };
  if (!orderId) return reply.code(400).send({ error: "Missing orderId" });
  if (!(await verifyEscrowCaller(req, reply, orderId))) return;
  const result = await releaseEscrow(orderId, { triggeredBy: "merchant_api" });
  return reply.code(result.success ? 200 : 400).send(result);
});

app.post("/escrow/dispute", async (req, reply) => {
  const { orderId, reason, raisedBy } = req.body as { orderId: string; reason: string; raisedBy: string };
  if (!orderId || !reason) return reply.code(400).send({ error: "Missing orderId or reason" });
  if (!(await verifyEscrowCaller(req, reply, orderId))) return;
  const result = await raiseDispute(orderId, reason, raisedBy || "customer");
  return reply.code(result.success ? 200 : 400).send(result);
});

app.post("/escrow/resolve-dispute", async (req, reply) => {
  const { orderId, resolution, splitOptions } = req.body as {
    orderId: string;
    resolution: "release_to_merchant" | "refund_to_customer" | "split";
    splitOptions?: { merchantAmountNgn: number; customerAmountNgn: number };
  };
  if (!orderId || !resolution) return reply.code(400).send({ error: "Missing orderId or resolution" });
  // SECURITY: Merchants cannot unilaterally self-resolve disputes and bypass delivery verification
  if (!(await verifyEscrowCaller(req, reply, orderId, { requireAdminOrInternal: true }))) return;
  const result = await resolveDispute(orderId, resolution, splitOptions);
  return reply.code(result.success ? 200 : 400).send(result);
});

app.post("/escrow/refund", async (req, reply) => {
  const { orderId, amount, reason } = req.body as { orderId: string; amount?: number; reason?: string };
  if (!orderId) return reply.code(400).send({ error: "Missing orderId" });
  if (!(await verifyEscrowCaller(req, reply, orderId))) return;
  const result = await refundEscrow(orderId, amount, reason);
  return reply.code(result.success ? 200 : 400).send(result);
});

app.get("/escrow/:orderId", async (req, reply) => {
  const { orderId } = req.params as { orderId: string };
  if (!(await verifyEscrowCaller(req, reply, orderId))) return;
  const rows = await sql`SELECT * FROM escrow_accounts WHERE order_id = ${orderId} LIMIT 1`;
  if (rows.length === 0) return reply.code(404).send({ error: "Escrow not found" });
  return reply.send({ ok: true, escrow: rows[0] });
});

// ─── Boot ────────────────────────────────────────────────────────────────────────

import { startPaymentTimerCron } from "./paymentTimerCron";

const port = Number(process.env.PAYMENT_PORT ?? 3002);

const isMain = Boolean(
  process.argv[1] &&
  (import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/")) ||
   process.argv[1].replace(/\\/g, "/").includes("payment-verification/src/index"))
);

if (isMain || process.env.AUTO_START_PAYMENT) {
  app.listen({ port, host: "0.0.0.0" }).then(() => {
    app.log.info(`payment-verification listening on :${port}`);
    startPaymentTimerCron();
  });
}

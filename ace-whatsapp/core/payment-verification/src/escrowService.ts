// core/payment-verification/src/escrowService.ts
//
// Escrow Settlement Engine for Biblio / ACE.
// Manages micro-escrow lifecycle for verified customer payments:
//   - 'held': funds secured in virtual account on order payment confirmation
//   - 'releasing': atomic lock during payout transfer initiation
//   - 'released': settlement swept to merchant's bank account (NUBAN) post-delivery
//   - 'disputed': dispute opened by customer/merchant within the 24hr inspection window
//   - 'refunding': atomic lock during customer refund processing
//   - 'refunded': funds returned to customer (dispute upheld or order cancelled)
//   - 'partially_released': split resolution between merchant and customer
//
// Prevents:
//   - Double-release attacks (concurrent delivery webhooks)
//   - Double-refund bugs
//   - Escrow release on failed transfers
//   - Missing columns / schema mismatches (order_id, merchant_id, customer_id)

import { sql, redis, jsonb } from "@ace/shared/clients";
import { logger } from "@ace/shared/logger.js";
import { dataIntelligence } from "@ace/shared/data-intelligence/engine";
import { ngnBoundaryToKoboInt } from "@ace/shared/money.js";
import { ngnToKobo } from "./paymentService";
import { buildEscrowRefundLegs, buildEscrowReleaseLegs, postLedgerJournal } from "./doubleEntryLedger";
import { recordSagaForwardStep } from "./orderSaga";

// Best-effort Redis lock helper so Upstash quota exhaustion never blocks escrow ops.
// Postgres atomic status transitions (WHERE status IN (...)) are the primary correctness guard.
async function tryAcquireEscrowLock(lockKey: string, ttlSec: number = 30): Promise<{ acquired: boolean; useRedis: boolean }> {
  try {
    const lock = await redis.set(lockKey, "1", "EX", ttlSec, "NX");
    return { acquired: Boolean(lock), useRedis: Boolean(lock) };
  } catch (err: any) {
    logger.warn(`[Escrow] Redis lock unavailable (${err?.message}); falling back to Postgres atomic guard`);
    return { acquired: true, useRedis: false };
  }
}

async function releaseEscrowLock(lockKey: string, useRedis: boolean): Promise<void> {
  if (!useRedis) return;
  await redis.del(lockKey).catch(() => {});
}

let escrowCompletedColsEnsured: Promise<void> | null = null;
function ensureEscrowCompletedColumns(): Promise<void> {
  if (!escrowCompletedColsEnsured) {
    escrowCompletedColsEnsured = (async () => {
      await sql`ALTER TABLE escrow_accounts ADD COLUMN IF NOT EXISTS transfer_completed_at TIMESTAMPTZ`;
      await sql`ALTER TABLE escrow_accounts ADD COLUMN IF NOT EXISTS refund_completed_at TIMESTAMPTZ`;
    })().catch((err) => {
      escrowCompletedColsEnsured = null;
      throw err;
    });
  }
  return escrowCompletedColsEnsured;
}

export type EscrowStatus =
  | "held"
  | "releasing"
  | "released"
  | "disputed"
  | "refunding"
  | "refunded"
  | "partially_released";

export interface EscrowRecord {
  id: string;
  order_id: string;
  merchant_id: string;
  customer_id: string;
  amount: number;
  status: EscrowStatus;
  held_at: string;
  delivered_at: string | null;
  auto_release_at: string | null;
  released_at: string | null;
  transfer_reference: string | null;
  refund_reference: string | null;
  created_at: string;
  updated_at: string;
}

export interface EscrowResult {
  success: boolean;
  status?: EscrowStatus;
  escrowId?: string;
  amount?: number;
  error?: string;
}

/**
 * Creates an escrow hold record for a verified order payment.
 * Holds funds for 24 hours post-delivery or configured hold window.
 */
export async function createEscrowHold(
  orderId: string,
  merchantId: string,
  customerId: string,
  amountNgn: number,
  _holdHours: number = 24
): Promise<EscrowResult> {
  const cleanAmount = Math.round(amountNgn * 100) / 100;
  if (cleanAmount <= 0) {
    return { success: false, error: "Invalid escrow amount" };
  }

  try {
    // Check if escrow already exists for this order (idempotency)
    const existing = await sql<EscrowRecord[]>`
      SELECT * FROM escrow_accounts WHERE order_id = ${orderId} LIMIT 1
    `;
    if (existing.length > 0) {
      logger.log(`[Escrow] Hold already exists for order ${orderId} (Status: ${existing[0].status})`);
      return {
        success: true,
        status: existing[0].status,
        escrowId: existing[0].id,
        amount: Number(existing[0].amount),
      };
    }

    // auto_release_at remains NULL until verified delivery calls markEscrowDelivered()
    const rows = await sql<EscrowRecord[]>`
      INSERT INTO escrow_accounts (
        order_id, merchant_id, customer_id, amount, status, held_at, auto_release_at, created_at, updated_at
      )
      VALUES (
        ${orderId}, ${merchantId}, ${customerId}, ${cleanAmount}, 'held', NOW(), NULL, NOW(), NOW()
      )
      RETURNING *
    `;

    logger.log(`[Escrow] Created hold of ₦${cleanAmount} for order ${orderId} (Escrow ID: ${rows[0].id})`);
    return {
      success: true,
      status: "held",
      escrowId: rows[0].id,
      amount: cleanAmount,
    };
  } catch (err: any) {
    logger.error(`[Escrow] Error creating escrow hold for order ${orderId}:`, err);
    return { success: false, error: err.message };
  }
}

/**
 * Starts the 24-hour escrow inspection window ONLY after delivery or pickup is confirmed.
 */
export async function markEscrowDelivered(
  orderId: string,
  holdHours: number = 24
): Promise<void> {
  const safeHours = Math.max(1, Math.min(168, Math.floor(holdHours)));
  await sql`
    UPDATE escrow_accounts
    SET delivered_at = COALESCE(delivered_at, NOW()),
        auto_release_at = COALESCE(auto_release_at, NOW() + make_interval(hours => ${safeHours})),
        updated_at = NOW()
    WHERE order_id = ${orderId}::uuid
      AND status = 'held'
  `;
}

/**
 * Releases escrow funds to the merchant post-delivery.
 * Atomically transitions status to 'releasing' to prevent double-release bugs.
 * Reverts to 'held' if the provider transfer fails.
 */
export async function releaseEscrow(
  orderId: string,
  options?: { triggeredBy?: string; amount?: number }
): Promise<EscrowResult> {
  const lockKey = `lock:escrow_release:${orderId}`;
  const lockState = await tryAcquireEscrowLock(lockKey, 30);
  if (!lockState.acquired) {
    return { success: false, error: "Concurrent escrow release in progress" };
  }

  try {
    // 1. Fetch the held escrow record
    const rows = await sql<EscrowRecord[]>`
      SELECT * FROM escrow_accounts
      WHERE order_id = ${orderId} AND status IN ('held', 'disputed')
      LIMIT 1
    `;
    const escrow = rows[0];
    if (!escrow) {
      const anyEscrow = await sql<EscrowRecord[]>`
        SELECT * FROM escrow_accounts WHERE order_id = ${orderId} LIMIT 1
      `;
      if (anyEscrow.length > 0) {
        return {
          success: false,
          error: `Escrow cannot be released from current status: ${anyEscrow[0].status}`,
          status: anyEscrow[0].status,
        };
      }
      return { success: false, error: "No escrow account found for order" };
    }

    // 2. Atomic state transition: held -> releasing (Double-release protection)
    const transitionRows = await sql<EscrowRecord[]>`
      UPDATE escrow_accounts
      SET status = 'releasing', updated_at = NOW()
      WHERE id = ${escrow.id} AND status IN ('held', 'disputed')
      RETURNING id, amount, merchant_id
    `;
    if (transitionRows.length === 0) {
      return { success: false, error: "Escrow was released or modified concurrently" };
    }

    const heldAmount = Number(escrow.amount);
    const payoutAmount = Math.round((options?.amount ?? heldAmount) * 100) / 100;
    if (!Number.isFinite(payoutAmount) || payoutAmount <= 0 || payoutAmount > heldAmount + 0.01) {
      await sql`
        UPDATE escrow_accounts SET status = ${escrow.status}, updated_at = NOW()
        WHERE id = ${escrow.id} AND status = 'releasing'
      `;
      return {
        success: false,
        error: `Invalid release amount ₦${payoutAmount}: exceeds held balance ₦${heldAmount}`,
      };
    }

    // Hold-and-capture gate: require verified delivery/pickup before release unless resolving a dispute
    if (options?.triggeredBy !== "dispute_resolution_merchant") {
      const orderRows = await sql<{ status_text: string }[]>`
        SELECT state->>'status' AS status_text FROM orders WHERE id = ${orderId}::uuid LIMIT 1
      `;
      const orderStateStatus = orderRows[0]?.status_text;
      if (orderStateStatus !== "delivered" && orderStateStatus !== "ready_for_pickup") {
        await sql`
          UPDATE escrow_accounts SET status = ${escrow.status}, updated_at = NOW()
          WHERE id = ${escrow.id} AND status = 'releasing'
        `;
        return {
          success: false,
          error: `Escrow cannot be released before delivery/pickup confirmation (order status: ${orderStateStatus ?? "unknown"})`,
        };
      }
    }

    const merchantId = escrow.merchant_id;
    const priorStatus = escrow.status;
    const transferRef = escrow.transfer_reference || `escrow_rel_${escrow.id}`;

    // Persist idempotent transfer_reference before external call
    await sql`
      UPDATE escrow_accounts
      SET transfer_reference = COALESCE(transfer_reference, ${transferRef})
      WHERE id = ${escrow.id}
    `;

    // 3. Fetch merchant recipient code for Paystack sweep
    const merchantRows = await sql<{ paystack_recipient_code: string }[]>`
      SELECT paystack_recipient_code FROM merchants WHERE id = ${merchantId} LIMIT 1
    `;
    const recipientCode = merchantRows[0]?.paystack_recipient_code;

    const paystackSecretKey = process.env.PAYSTACK_SECRET_KEY;
    if (paystackSecretKey && recipientCode && !recipientCode.includes("your_")) {
      const koboAmount = ngnToKobo(payoutAmount);
      try {
        const transferRes = await fetch("https://api.paystack.co/transfer", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${paystackSecretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            source: "balance",
            amount: koboAmount,
            recipient: recipientCode,
            reference: transferRef,
            reason: `Biblio Payout for Order ${orderId}`,
          }),
          signal: AbortSignal.timeout(8000),
        });

        if (!transferRes.ok) {
          const errText = await transferRes.text();
          logger.error(`[Escrow] Paystack transfer rejected (${transferRes.status}): ${errText}`);
          // Revert back to prior status so it is not permanently lost or falsely marked released
          await sql`
            UPDATE escrow_accounts
            SET status = ${priorStatus}, updated_at = NOW()
            WHERE id = ${escrow.id} AND status = 'releasing'
          `;
          return { success: false, error: `Transfer API failed: ${errText}` };
        }

        logger.log(`[Escrow] Paystack transfer initiated successfully for order ${orderId} (₦${payoutAmount})`);
      } catch (err: any) {
        logger.error(`[Escrow] Paystack transfer network error for order ${orderId}:`, err);
        // Revert to prior status
        await sql`
          UPDATE escrow_accounts
          SET status = ${priorStatus}, updated_at = NOW()
          WHERE id = ${escrow.id} AND status = 'releasing'
        `;
        return { success: false, error: `Transfer network error: ${err.message}` };
      }
    } else {
      logger.log(`[Escrow] Sandbox or missing recipient code for merchant ${merchantId}; skipping live NUBAN transfer`);
    }

    // 4. Mark released in database + append balanced double-entry ledger journal in integer kobo
    await sql`
      UPDATE escrow_accounts
      SET status = 'released', released_at = NOW(), updated_at = NOW()
      WHERE id = ${escrow.id}
    `;

    const payoutKobo = ngnBoundaryToKoboInt(payoutAmount);
    await postLedgerJournal({
      orderId,
      currency: "NGN",
      idempotencyKey: `release:${orderId}:${transferRef}`,
      description: `Escrow payout to merchant for order ${orderId}`,
      legs: buildEscrowReleaseLegs({
        merchantId: escrow.merchant_id,
        grossHeldKobo: payoutKobo,
        platformFeeKobo: 0,
        logisticsFeeKobo: 0,
      }),
      metadata: { transferRef, triggeredBy: options?.triggeredBy || "system" },
    }).catch((err) => {
      logger.warn(`[Escrow] Ledger release posting warning for order ${orderId}:`, err);
    });
    await recordSagaForwardStep(orderId, "CAPTURE_SETTLEMENT", {
      transferRef,
      payoutKobo,
    }).catch(() => {});

    logger.log(`[Escrow] Escrow released successfully for order ${orderId} (Amount: ₦${payoutAmount})`);

    // Audit telemetry
    dataIntelligence.auditLog({
      service: "payment-verification",
      merchantId: escrow.merchant_id,
      action: "escrow_released",
      metadata: { orderId, escrowId: escrow.id, amount: payoutAmount, triggeredBy: options?.triggeredBy || "system" },
    }).catch(() => {});

    return { success: true, status: "released", escrowId: escrow.id, amount: payoutAmount };
  } finally {
    await releaseEscrowLock(lockKey, lockState.useRedis);
  }
}

/**
 * Customer or merchant raises a dispute on an order.
 * Transitions escrow status from 'held' to 'disputed'.
 * Prevents automated release while in dispute.
 */
export async function raiseDispute(
  orderId: string,
  reason: string,
  raisedBy: string
): Promise<EscrowResult> {
  const lockKey = `lock:escrow_dispute:${orderId}`;
  const lockState = await tryAcquireEscrowLock(lockKey, 30);
  if (!lockState.acquired) return { success: false, error: "Dispute operation in progress" };

  try {
    const rows = await sql<EscrowRecord[]>`
      SELECT * FROM escrow_accounts WHERE order_id = ${orderId} LIMIT 1
    `;
    const escrow = rows[0];
    if (!escrow) return { success: false, error: "No escrow record found for order" };

    if (escrow.status === "released") {
      return { success: false, error: "Cannot dispute an escrow that has already been released to vendor" };
    }
    if (escrow.status === "refunded") {
      return { success: false, error: "Cannot dispute an escrow that has already been refunded" };
    }
    if (escrow.status === "disputed") {
      return { success: true, status: "disputed", escrowId: escrow.id, error: "Dispute is already open" };
    }

    const updated = await sql<EscrowRecord[]>`
      UPDATE escrow_accounts
      SET status = 'disputed', updated_at = NOW()
      WHERE id = ${escrow.id} AND status = 'held'
      RETURNING *
    `;

    if (updated.length === 0) {
      return { success: false, error: "Failed to open dispute — escrow status changed" };
    }

    logger.warn(`[Escrow] Dispute opened for order ${orderId} by ${raisedBy}: "${reason}"`);

    dataIntelligence.auditLog({
      service: "payment-verification",
      merchantId: escrow.merchant_id,
      action: "escrow_dispute_opened",
      metadata: { orderId, escrowId: escrow.id, reason, raisedBy },
    }).catch(() => {});

    return { success: true, status: "disputed", escrowId: escrow.id, amount: Number(escrow.amount) };
  } finally {
    await releaseEscrowLock(lockKey, lockState.useRedis);
  }
}

/**
 * Resolves an open dispute:
 *   - 'release_to_merchant': merchant fulfilled order, escrow sweeps to merchant
 *   - 'refund_to_customer': buyer complaint upheld, full refund to customer
 *   - 'split': partial release to vendor and partial refund to customer
 */
export async function resolveDispute(
  orderId: string,
  resolution: "release_to_merchant" | "refund_to_customer" | "split",
  splitOptions?: { merchantAmountNgn: number; customerAmountNgn: number }
): Promise<EscrowResult> {
  const lockKey = `lock:escrow_dispute_resolution:${orderId}`;
  const lockState = await tryAcquireEscrowLock(lockKey, 30);
  if (!lockState.acquired) return { success: false, error: "Dispute resolution already in progress" };

  try {
    await ensureEscrowCompletedColumns().catch(() => {});
    const rows = await sql<(EscrowRecord & { transfer_completed_at?: string | null; refund_completed_at?: string | null })[]>`
      SELECT * FROM escrow_accounts WHERE order_id = ${orderId} LIMIT 1
    `;
    const escrow = rows[0];
    if (!escrow) return { success: false, error: "No escrow found for order" };
    // Allow resuming split resolution if a previous split attempt partially completed in 'releasing'
    const canResumeSplit = resolution === "split" && escrow.status === "releasing";
    if (escrow.status !== "disputed" && !canResumeSplit) {
      return { success: false, error: `Escrow is not in disputed state (Current: ${escrow.status})` };
    }

    if (resolution === "release_to_merchant") {
      return await releaseEscrow(orderId, { triggeredBy: "dispute_resolution_merchant" });
    }

    if (resolution === "refund_to_customer") {
      return await refundEscrow(orderId, Number(escrow.amount), "dispute_resolved_customer");
    }

    if (resolution === "split") {
      if (!splitOptions) return { success: false, error: "Missing split amounts" };
      const { merchantAmountNgn, customerAmountNgn } = splitOptions;
      if (
        typeof merchantAmountNgn !== "number" ||
        typeof customerAmountNgn !== "number" ||
        !Number.isFinite(merchantAmountNgn) ||
        !Number.isFinite(customerAmountNgn)
      ) {
        return { success: false, error: "Invalid split amounts: finite numbers required" };
      }
      if (merchantAmountNgn < 0 || customerAmountNgn < 0) {
        return { success: false, error: "Split amounts cannot be negative" };
      }

      const merchantKobo = ngnBoundaryToKoboInt(merchantAmountNgn);
      const customerKobo = ngnBoundaryToKoboInt(customerAmountNgn);
      const totalAmount = Number(escrow.amount);
      const totalKobo = ngnBoundaryToKoboInt(totalAmount);

      if (merchantKobo === 0 && customerKobo === 0) {
        return { success: false, error: "Total split amount must be greater than zero" };
      }
      if (merchantKobo + customerKobo !== totalKobo) {
        return {
          success: false,
          error: `Split amounts (₦${(merchantKobo + customerKobo) / 100}) must equal total escrow held balance (₦${totalKobo / 100}) so no funds are stranded`,
        };
      }

      // Atomic state claim BEFORE any external Paystack transfer/refund (prevents concurrent double-payout;
      // allows explicit resume only when already in 'releasing' from a prior partial split attempt).
      const claimedRows = escrow.status === "releasing"
        ? [escrow]
        : await sql<EscrowRecord[]>`
            UPDATE escrow_accounts
            SET status = 'releasing', updated_at = NOW()
            WHERE id = ${escrow.id} AND status = 'disputed'
            RETURNING *
          `;
      if (claimedRows.length === 0) {
        return { success: false, error: "Escrow split resolution already claimed or status changed" };
      }

      const paystackSecretKey = process.env.PAYSTACK_SECRET_KEY;
      const splitTransferRef = `escrow_split_rel_${escrow.id}`;
      const splitRefundRef = `escrow_split_ref_${escrow.id}`;
      let merchantTransferCompleted = Boolean(escrow.transfer_completed_at);
      let customerRefundCompleted = Boolean(escrow.refund_completed_at);

      // Helper to post ledger journals immediately upon leg completion
      const postSplitMerchantLedger = async () => {
        if (merchantKobo <= 0) return;
        await postLedgerJournal({
          orderId,
          currency: "NGN",
          idempotencyKey: `split_release:${orderId}:${splitTransferRef}`,
          description: `Dispute split partial release to merchant for order ${orderId}`,
          legs: buildEscrowReleaseLegs({
            merchantId: escrow.merchant_id,
            grossHeldKobo: merchantKobo,
            platformFeeKobo: 0,
            logisticsFeeKobo: 0,
          }),
          metadata: { splitTransferRef, totalKobo, merchantKobo, customerKobo },
        }).catch((err) => logger.warn(`[Escrow] Split release ledger warning for ${orderId}:`, err));
      };
      const postSplitCustomerLedger = async () => {
        if (customerKobo <= 0) return;
        await postLedgerJournal({
          orderId,
          currency: "NGN",
          idempotencyKey: `split_refund:${orderId}:${splitRefundRef}`,
          description: `Dispute split partial refund to customer for order ${orderId}`,
          legs: buildEscrowRefundLegs({
            merchantId: escrow.merchant_id,
            refundKobo: customerKobo,
          }),
          metadata: { splitRefundRef, totalKobo, merchantKobo, customerKobo },
        }).catch((err) => logger.warn(`[Escrow] Split refund ledger warning for ${orderId}:`, err));
      };

      // 1. Partial payout to merchant (only skip if transfer_completed_at is actually recorded)
      if (merchantKobo > 0 && !merchantTransferCompleted) {
        if (paystackSecretKey) {
          const merchantRows = await sql<{ paystack_recipient_code: string }[]>`
            SELECT paystack_recipient_code FROM merchants WHERE id = ${escrow.merchant_id} LIMIT 1
          `;
          const recipientCode = merchantRows[0]?.paystack_recipient_code;
          if (!recipientCode || recipientCode.includes("your_")) {
            if (!customerRefundCompleted) {
              await sql`UPDATE escrow_accounts SET status = 'disputed', updated_at = NOW() WHERE id = ${escrow.id} AND status = 'releasing'`.catch(() => {});
            }
            return { success: false, error: "Merchant payout recipient code is missing — cannot execute live split payout" };
          }
          try {
            const transferRes = await fetch("https://api.paystack.co/transfer", {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${paystackSecretKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                source: "balance",
                amount: merchantKobo,
                recipient: recipientCode,
                reference: splitTransferRef,
                reason: `Biblio Dispute Partial Settlement #${orderId}`,
              }),
              signal: AbortSignal.timeout(8000),
            });
            if (!transferRes.ok) {
              const errText = await transferRes.text();
              logger.error(`[Escrow] Partial split transfer to merchant rejected (${transferRes.status}): ${errText}`);
              if (!customerRefundCompleted) {
                await sql`UPDATE escrow_accounts SET status = 'disputed', updated_at = NOW() WHERE id = ${escrow.id} AND status = 'releasing'`.catch(() => {});
              }
              return { success: false, error: `Merchant split payout failed: ${errText}` };
            }
          } catch (err: any) {
            logger.error(`[Escrow] Network error in merchant split payout:`, err);
            if (!customerRefundCompleted) {
              await sql`UPDATE escrow_accounts SET status = 'disputed', updated_at = NOW() WHERE id = ${escrow.id} AND status = 'releasing'`.catch(() => {});
            }
            return { success: false, error: `Merchant split payout network error: ${err.message}` };
          }
        }
        await sql`
          UPDATE escrow_accounts
          SET transfer_reference = ${splitTransferRef}, transfer_completed_at = NOW(), updated_at = NOW()
          WHERE id = ${escrow.id}
        `;
        merchantTransferCompleted = true;
        await postSplitMerchantLedger();
      }

      // 2. Partial refund to customer
      if (customerKobo > 0 && !customerRefundCompleted) {
        if (paystackSecretKey) {
          const txRows = await sql<{ provider_ref: string }[]>`
            SELECT provider_ref FROM transactions WHERE order_id = ${orderId} LIMIT 1
          `;
          const providerRef = txRows[0]?.provider_ref;
          if (!providerRef) {
            if (!merchantTransferCompleted) {
              await sql`UPDATE escrow_accounts SET status = 'disputed', updated_at = NOW() WHERE id = ${escrow.id} AND status = 'releasing'`.catch(() => {});
            }
            return { success: false, error: "Original transaction reference missing — cannot execute live split refund" };
          }
          try {
            const refRes = await fetch("https://api.paystack.co/refund", {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${paystackSecretKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                transaction: providerRef,
                amount: customerKobo,
                merchant_note: `Dispute Split Partial Refund for Order #${orderId} [${splitRefundRef}]`,
              }),
              signal: AbortSignal.timeout(8000),
            });
            if (!refRes.ok) {
              const errText = await refRes.text();
              logger.error(`[Escrow] Customer split refund rejected (${refRes.status}): ${errText}`);
              if (!merchantTransferCompleted) {
                await sql`UPDATE escrow_accounts SET status = 'disputed', updated_at = NOW() WHERE id = ${escrow.id} AND status = 'releasing'`.catch(() => {});
              }
              return { success: false, error: `Customer split refund failed: ${errText}` };
            }
          } catch (err: any) {
            logger.error(`[Escrow] Customer split refund network error:`, err);
            if (!merchantTransferCompleted) {
              await sql`UPDATE escrow_accounts SET status = 'disputed', updated_at = NOW() WHERE id = ${escrow.id} AND status = 'releasing'`.catch(() => {});
            }
            return { success: false, error: `Customer split refund network error: ${err.message}` };
          }
        }
        await sql`
          UPDATE escrow_accounts
          SET refund_reference = ${splitRefundRef}, refund_completed_at = NOW(), updated_at = NOW()
          WHERE id = ${escrow.id}
        `;
        customerRefundCompleted = true;
        await postSplitCustomerLedger();
      }

      // Final atomic transition: releasing -> partially_released
      await sql`
        UPDATE escrow_accounts
        SET status = 'partially_released', released_at = NOW(), updated_at = NOW()
        WHERE id = ${escrow.id} AND status = 'releasing'
      `;

      logger.log(`[Escrow] Dispute resolved with split for order ${orderId}: Merchant: ₦${merchantAmountNgn}, Customer: ₦${customerAmountNgn}`);

      dataIntelligence.auditLog({
        service: "payment-verification",
        merchantId: escrow.merchant_id,
        action: "escrow_dispute_split_resolved",
        metadata: { orderId, escrowId: escrow.id, merchantAmountNgn, customerAmountNgn, totalAmount },
      }).catch(() => {});

      return { success: true, status: "partially_released", escrowId: escrow.id, amount: totalAmount };
    }

    return { success: false, error: "Unknown dispute resolution" };
  } finally {
    await releaseEscrowLock(lockKey, lockState.useRedis);
  }
}

/**
 * Refunds escrow funds back to customer (e.g. order cancelled or dispute upheld).
 * Protected against double-refund bugs.
 */
export async function refundEscrow(
  orderId: string,
  amountNgn?: number,
  reason: string = "order_cancelled"
): Promise<EscrowResult> {
  const lockKey = `lock:escrow_refund:${orderId}`;
  const lockState = await tryAcquireEscrowLock(lockKey, 30);
  if (!lockState.acquired) return { success: false, error: "Concurrent refund in progress" };

  try {
    const rows = await sql<EscrowRecord[]>`
      SELECT * FROM escrow_accounts
      WHERE order_id = ${orderId} AND status IN ('held', 'disputed')
      LIMIT 1
    `;
    const escrow = rows[0];
    if (!escrow) {
      const any = await sql<EscrowRecord[]>`SELECT status FROM escrow_accounts WHERE order_id = ${orderId} LIMIT 1`;
      return { success: false, error: `Cannot refund escrow: current status is ${any[0]?.status || 'unknown'}` };
    }

    const priorStatus = escrow.status;

    // Double-refund guard: atomic transition to refunding
    const updated = await sql<EscrowRecord[]>`
      UPDATE escrow_accounts
      SET status = 'refunding', updated_at = NOW()
      WHERE id = ${escrow.id} AND status IN ('held', 'disputed')
      RETURNING *
    `;
    if (updated.length === 0) {
      return { success: false, error: "Escrow already modified or refunded" };
    }

    const heldAmount = Number(escrow.amount);
    const refundAmount = Math.round((amountNgn ?? heldAmount) * 100) / 100;
    if (!Number.isFinite(refundAmount) || refundAmount <= 0 || refundAmount > heldAmount + 0.01) {
      await sql`
        UPDATE escrow_accounts SET status = ${priorStatus}, updated_at = NOW() WHERE id = ${escrow.id}
      `;
      return {
        success: false,
        error: `Invalid refund amount ₦${refundAmount}: exceeds held balance ₦${heldAmount}`,
      };
    }

    const refundRef = escrow.refund_reference || `escrow_ref_${escrow.id}`;
    await sql`
      UPDATE escrow_accounts
      SET refund_reference = COALESCE(refund_reference, ${refundRef})
      WHERE id = ${escrow.id}
    `;

    // Call provider refund API if configured
    const paystackSecretKey = process.env.PAYSTACK_SECRET_KEY;
    if (paystackSecretKey) {
      try {
        const txRows = await sql<{ provider_ref: string }[]>`
          SELECT provider_ref FROM transactions WHERE order_id = ${orderId} LIMIT 1
        `;
        const providerRef = txRows[0]?.provider_ref;
        if (providerRef) {
          const refRes = await fetch("https://api.paystack.co/refund", {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${paystackSecretKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              transaction: providerRef,
              amount: ngnToKobo(refundAmount),
              merchant_note: `Refund for Order #${orderId}: ${reason}`,
            }),
            signal: AbortSignal.timeout(8000),
          });
          if (!refRes.ok) {
            const errText = await refRes.text();
            logger.warn(`[Escrow] Paystack refund call returned status ${refRes.status}: ${errText}`);
            // Revert status to priorStatus (only if still in 'refunding')
            await sql`
              UPDATE escrow_accounts
              SET status = ${priorStatus}, updated_at = NOW()
              WHERE id = ${escrow.id} AND status = 'refunding'
            `;
            return { success: false, error: `Refund API rejected: ${errText}` };
          }
        }
      } catch (err: any) {
        logger.error(`[Escrow] Paystack refund API error for order ${orderId}:`, err);
        // Revert status to priorStatus (fix: was checking 'releasing' instead of 'refunding'!)
        await sql`
          UPDATE escrow_accounts
          SET status = ${priorStatus}, updated_at = NOW()
          WHERE id = ${escrow.id} AND status = 'refunding'
        `;
        return { success: false, error: `Refund network error: ${err.message}` };
      }
    }

    // Finalize refund in DB + append balanced double-entry refund journal in integer kobo
    await sql`
      UPDATE escrow_accounts
      SET status = 'refunded', updated_at = NOW()
      WHERE id = ${escrow.id} AND status = 'refunding'
    `;

    const refundKobo = ngnBoundaryToKoboInt(refundAmount);
    await postLedgerJournal({
      orderId,
      currency: "NGN",
      idempotencyKey: `refund:${orderId}:${refundRef}`,
      description: `Escrow refund to customer for order ${orderId}`,
      legs: buildEscrowRefundLegs({
        merchantId: escrow.merchant_id,
        refundKobo,
      }),
      metadata: { refundRef, reason },
    }).catch((err) => {
      logger.warn(`[Escrow] Ledger refund posting warning for order ${orderId}:`, err);
    });

    logger.log(`[Escrow] Escrow refunded for order ${orderId} (₦${refundAmount})`);

    // Synchronize order state + DB status column to cancelled if not already terminal
    try {
      const orderRows = await sql<{ id: string; state: any }[]>`
        SELECT id, state FROM orders WHERE id = ${orderId} LIMIT 1
      `;
      const currentStatus = orderRows[0]?.state?.status;
      if (orderRows.length && currentStatus !== "cancelled" && currentStatus !== "delivered") {
        const { applyOrderTransition } = await import("../../state-machine/src/applyOrderTransition.js");
        await applyOrderTransition({
          orderId,
          actor: "escrow_refund",
          event: { type: "ORDER_CANCELLED", reason: reason || "escrow_refunded" },
        });
      }
    } catch (orderUpdateErr) {
      logger.warn(`[Escrow] Could not update order state to cancelled for order ${orderId}:`, orderUpdateErr);
    }

    dataIntelligence.auditLog({
      service: "payment-verification",
      merchantId: escrow.merchant_id,
      action: "escrow_refunded",
      metadata: { orderId, escrowId: escrow.id, amount: refundAmount, reason },
    }).catch(() => {});

    return { success: true, status: "refunded", escrowId: escrow.id, amount: refundAmount };
  } finally {
    await releaseEscrowLock(lockKey, lockState.useRedis);
  }
}

/**
 * Auto-release cron worker: sweeps all 'held' escrows where auto_release_at <= NOW().
 * Runs periodically to release funds for completed orders with no disputes.
 */
export async function checkAutoReleaseEscrows(): Promise<number> {
  try {
    const expiredHolds = await sql<EscrowRecord[]>`
      SELECT ea.* FROM escrow_accounts ea
      JOIN orders o ON o.id = ea.order_id
      WHERE ea.status = 'held'
        AND ea.delivered_at IS NOT NULL
        AND ea.auto_release_at IS NOT NULL
        AND ea.auto_release_at <= NOW()
        AND (o.state->>'status') IN ('delivered', 'ready_for_pickup')
      LIMIT 20
    `;

    let releasedCount = 0;
    for (const hold of expiredHolds) {
      const res = await releaseEscrow(hold.order_id, { triggeredBy: "auto_release_cron" });
      if (res.success) releasedCount++;
    }

    if (releasedCount > 0) {
      logger.log(`[EscrowCron] Auto-released ${releasedCount} eligible escrow accounts`);
    }
    return releasedCount;
  } catch (err) {
    logger.error("[EscrowCron] Error checking auto-release escrows:", err);
    return 0;
  }
}

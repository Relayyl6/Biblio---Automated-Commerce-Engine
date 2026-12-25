// core/payment-verification/src/paymentTimerCron.ts
//
// Background payment timer and reservation manager:
//   1. Sends payment reminders for orders awaiting payment > 15m
//   2. Auto-cancels orders when payment window expires (> 60m or explicit expiresAt)
//   3. Restores inventory stock for uncancelled reservations
//   4. Resolves payment vs. cancellation race conditions at the boundary using unified locking
//   5. Triggers auto-release of mature 24hr escrow holds

import { logger } from "@ace/shared/logger.js";
import { sql, redis, jsonb } from "@ace/shared/clients";
import { transition } from "../../state-machine/src/orderStateMachine";
import { sendCustomerMessage } from "../../comms-router/src/outbound";
import type { OrderState } from "@ace/shared/types";
import { checkAutoReleaseEscrows } from "./escrowService";
import { reconcilePaymentsAndDispatches } from "./reconciliationCron";

let timerInterval: NodeJS.Timeout | null = null;

// Runs every 5 minutes to check for expired AWAITING_PAYMENT orders and mature escrows
export function startPaymentTimerCron() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(checkExpiredPayments, 5 * 60 * 1000);
  logger.log("[payment-timer] Cron started. Checking every 5m for unpaid orders and escrow auto-releases.");
}

export function stopPaymentTimerCron() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
    logger.log("[payment-timer] Cron stopped.");
  }
}

export async function checkExpiredPayments() {
  const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const nowMs = Date.now();

  try {
    // 1. Sweep mature micro-escrows (24h post-delivery auto-release)
    await checkAutoReleaseEscrows().catch(err =>
      logger.error("[payment-timer] checkAutoReleaseEscrows failed:", err)
    );

    // 1b. Scheduled ledger / payment / dispatch reconciliation sweep
    await reconcilePaymentsAndDispatches(48).catch(err =>
      logger.error("[payment-timer] reconcilePaymentsAndDispatches failed:", err)
    );

    // 2. Query open awaiting_payment orders
    const rows = await sql<{
      id: string;
      merchant_id: string;
      customer_id: string;
      state: OrderState;
      phone_number_id: string;
      updated_at: string;
      created_at: string;
    }[]>`
      select o.id, o.merchant_id, o.customer_id, o.state, o.updated_at, o.created_at, m.phone_number_id
      from orders o
      join merchants m on m.id = o.merchant_id
      where o.state->>'status' = 'awaiting_payment'
      and (
        o.updated_at < ${fifteenMinsAgo}
        or (
          o.state ? 'expiresAt'
          and (o.state->>'expiresAt') ~ '^[0-9]+$'
          and (o.state->>'expiresAt')::bigint <= ${nowMs}
        )
      )
    `;

    for (const order of rows) {
      // UNIFIED LOCK: Matches lock:payment:${orderId} in handlePayment (best-effort if Redis quota exhausted;
      // Postgres atomic UPDATE ... WHERE state->>'status' = 'awaiting_payment' guards cancellation).
      const lockKey = `lock:payment:${order.id}`;
      let acquiredRedisLock = false;
      try {
        const lock = await redis.set(lockKey, "1", "EX", 30, "NX");
        if (!lock) continue;
        acquiredRedisLock = true;
      } catch (lockErr: any) {
        logger.warn(`[payment-timer] Redis lock unavailable (${lockErr?.message}); continuing with PG atomic guard`);
      }

      try {
        // Re-verify current state under the lock to prevent acting on stale data
        const currentOrderRows = await sql<{ state: OrderState }[]>`
          select state from orders where id = ${order.id} limit 1
        `;
        const currentState = currentOrderRows[0]?.state;
        if (!currentState || currentState.status !== "awaiting_payment") {
          continue; // Order already transitioned (e.g. payment confirmed)
        }

        const reminderKey = `order_reminded:${order.id}`;
        const alreadyReminded =
          Boolean((currentState as any).reminderSentAt) ||
          Boolean(await redis.get(reminderKey).catch(() => null));

        const explicitExpiresAt = (currentState as any).expiresAt;
        const isExpiredByTimestamp = explicitExpiresAt && nowMs > explicitExpiresAt;
        const isOlderThan60 = new Date(order.updated_at || order.created_at || 0).getTime() < (nowMs - 60 * 60 * 1000);

        if (!alreadyReminded && !isExpiredByTimestamp) {
          // Persist reminderSentAt in Postgres BEFORE/after send so Redis quota loss never sends duplicate reminders
          const remState = { ...currentState, reminderSentAt: Date.now() };
          await sql`
            UPDATE orders SET state = ${jsonb(remState)}, updated_at = NOW()
            WHERE id = ${order.id} AND state->>'status' = 'awaiting_payment'
          `.catch(() => {});

          await sendCustomerMessage({
            toPhone: order.customer_id,
            text: "Hello! We noticed your payment for the order hasn't been completed yet. Please send the transfer so we can fulfill your order! 🙏"
          }, order.phone_number_id, order.merchant_id);

          await redis.set(reminderKey, "1", "EX", 60 * 60 * 24).catch(() => {});
          logger.log(`[payment-timer] Sent payment reminder for order ${order.id}`);
        } else if (alreadyReminded || isExpiredByTimestamp) {
          if (isOlderThan60 || isExpiredByTimestamp) {
            // Transition state via state machine and sync status + audit + outbox
            const newState = transition(currentState, { type: "PAYMENT_TIMEOUT" });

            // ATOMIC CONDITIONAL UPDATE: Only update if still awaiting_payment
            const cancelRows = await sql<{ id: string }[]>`
              update orders
              set state = ${jsonb(newState)},
                  status = 'cancelled'::order_status,
                  updated_at = now()
              where id = ${order.id}
                and state->>'status' = 'awaiting_payment'
              returning id
            `;

            if (cancelRows.length === 0) {
              logger.log(`[payment-timer] Order ${order.id} was paid right at expiration boundary — cancel aborted`);
              continue;
            }

            await sql`
              INSERT INTO order_audit_logs (id, order_id, tenant_id, previous_status, new_status, changed_at, metadata)
              VALUES (gen_random_uuid(), ${order.id}::uuid, ${order.merchant_id}::uuid, 'awaiting_payment', 'cancelled', NOW(), ${jsonb({ actor: 'payment_timer_cron', reason: 'payment_timeout' })})
            `.catch(() => {});

            await sql`
              INSERT INTO outbox_events (event_type, payload, status)
              VALUES ('payment.timeout', ${jsonb({ orderId: order.id, merchantId: order.merchant_id, customerId: order.customer_id, timestamp: Date.now() })}, 'pending')
            `.catch(() => {});

            // Restore reserved inventory stock
            const items = (currentState as any).items ?? [];
            for (const item of items) {
              if (item.sku && item.quantity > 0) {
                await sql`
                  UPDATE products
                  SET stock = stock + ${item.quantity}
                  WHERE sku = ${item.sku} AND merchant_id = ${order.merchant_id}
                `.catch(restockErr =>
                  logger.warn(`[payment-timer] Failed to restock SKU ${item.sku}:`, restockErr)
                );
              }
            }

            await sendCustomerMessage({
              toPhone: order.customer_id,
              text: "Your order has been cancelled because the payment window expired. Please message us again to create a new order."
            }, order.phone_number_id, order.merchant_id);

            logger.log(`[payment-timer] Auto-cancelled order ${order.id} due to payment timeout (Inventory restored)`);
          }
        }
      } catch (orderErr) {
        logger.error(`[payment-timer] Error processing order ${order.id}:`, orderErr);
      } finally {
        if (acquiredRedisLock) {
          await redis.del(lockKey).catch(() => {});
        }
      }
    }
  } catch (err) {
    logger.error("[payment-timer] Error running payment cron:", err);
  }
}

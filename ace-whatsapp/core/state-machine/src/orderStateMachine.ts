function mapStateToOrderStatus(status: string): string {
  switch (status) {
    case 'no_order':
    case 'draft':
    case 'awaiting_payment':
      return 'pending';
    case 'payment_verified':
      return 'confirmed';
    case 'ready_for_pickup':
    case 'rider_assigned':
      return 'processing';
    case 'out_for_delivery':
    case 'in_transit':
      return 'shipped';
    case 'delivered':
    case 'completed':
      return 'delivered';
    case 'cancelled':
      return 'cancelled';
    case 'needs_review':
      return 'needs_review';
    default:
      return 'pending';
  }
}

// core/state-machine/src/orderStateMachine.ts
//
// THE CORE IDEA: `transition` is a pure function. Given the current state
// and a proposed event, it returns either the new state or a
// TransitionError. It does NOT touch the database, NOT call WhatsApp,
// NOT call an LLM. That's deliberate — it's the one piece of this whole
// system you can unit-test with zero mocks, and the one piece where bugs
// are catastrophic (an illegal transition = money or inventory moving
// incorrectly).

import type { OrderState, OrderEvent } from "@ace/shared/types";
import { redis, sql } from "@ace/shared/clients.js";
import { Queue } from "bullmq";

export class TransitionError extends Error {
  constructor(
    public readonly fromStatus: OrderState["status"],
    public readonly eventType: OrderEvent["type"],
    reason: string,
  ) {
    super(
      `Illegal transition: ${eventType} from state ${fromStatus} — ${reason}`,
    );
    this.name = "TransitionError";
  }
}

/** Exhaustiveness helper: if a switch is missing a case, this line fails
 *  to compile because `x` can't be `never`. Delete a case above and you'll
 *  get a compile error pointing exactly here — that's the safety net. */
function assertNever(x: never): never {
  throw new Error(`Unhandled case: ${JSON.stringify(x)}`);
}

export function transition(
  state: OrderState,
  event: OrderEvent,
): OrderState {
  switch (state.status) {
    case "no_order": {
      if (event.type === "QUOTE_CREATED") {
        return {
          status: "draft",
          orderId: event.orderId,
          items: event.items,
          quotedTotal: event.total,
          fulfillmentType: event.fulfillmentType || "delivery",
          deliveryAddress: event.deliveryAddress,
          pickupAddress: event.pickupAddress,
        };
      }
      throw new TransitionError(
        state.status,
        event.type,
        "no order exists yet — only QUOTE_CREATED is valid here",
      );
    }

    case "draft": {
      if (event.type === "QUOTE_CREATED") {
        return {
          status: "draft",
          orderId: event.orderId,
          items: event.items,
          quotedTotal: event.total,
          fulfillmentType: event.fulfillmentType || state.fulfillmentType || "delivery",
          deliveryAddress: event.deliveryAddress || state.deliveryAddress,
          pickupAddress: event.pickupAddress || state.pickupAddress,
        };
      }
      if (event.type === "PAYMENT_LINK_ISSUED") {
        return {
          status: "awaiting_payment",
          orderId: state.orderId,
          items: state.items,
          total: state.quotedTotal,
          virtualAccountNumber: event.virtualAccountNumber,
          expiresAt: event.expiresAt,
          fulfillmentType: state.fulfillmentType || "delivery",
          deliveryAddress: state.deliveryAddress,
          pickupAddress: state.pickupAddress,
        };
      }
      if (event.type === "ORDER_CANCELLED") {
        return { status: "cancelled", orderId: state.orderId, reason: event.reason };
      }
      if (event.type === "FLAGGED_FOR_REVIEW") {
        return {
          status: "needs_review",
          orderId: state.orderId,
          previousStatus: "draft",
          reason: event.reason,
          flaggedAt: event.flaggedAt ?? Date.now(),
          items: state.items,
          total: state.quotedTotal,
          fulfillmentType: state.fulfillmentType,
          deliveryAddress: state.deliveryAddress,
          pickupAddress: state.pickupAddress,
        };
      }
      throw new TransitionError(
        state.status,
        event.type,
        "draft orders can only get a payment link, be cancelled, or be flagged for review",
      );
    }

    case "awaiting_payment": {
      if (event.type === "PAYMENT_CONFIRMED") {
        if (event.amount < state.total) {
          throw new TransitionError(
            state.status,
            event.type,
            `amount mismatch: expected ${state.total}, got ${event.amount}`,
          );
        }
        return {
          status: "payment_verified",
          orderId: state.orderId,
          items: state.items,
          total: state.total,
          paidAt: event.paidAt,
          fulfillmentType: state.fulfillmentType || "delivery",
          deliveryAddress: state.deliveryAddress,
          pickupAddress: state.pickupAddress,
        };
      }
      if (event.type === "PAYMENT_TIMEOUT") {
        return {
          status: "cancelled",
          orderId: state.orderId,
          reason: "payment window expired",
        };
      }
      if (event.type === "ORDER_CANCELLED") {
        return { status: "cancelled", orderId: state.orderId, reason: event.reason };
      }
      if (event.type === "FLAGGED_FOR_REVIEW") {
        return {
          status: "needs_review",
          orderId: state.orderId,
          previousStatus: "awaiting_payment",
          reason: event.reason,
          flaggedAt: event.flaggedAt ?? Date.now(),
          items: state.items,
          total: state.total,
          virtualAccountNumber: state.virtualAccountNumber,
          expiresAt: state.expiresAt,
          fulfillmentType: state.fulfillmentType,
          deliveryAddress: state.deliveryAddress,
          pickupAddress: state.pickupAddress,
        };
      }
      throw new TransitionError(
        state.status,
        event.type,
        "awaiting_payment can only resolve to payment_verified, timeout, cancellation, or needs_review",
      );
    }

    case "payment_verified": {
      if (event.type === "ORDER_READY_FOR_PICKUP") {
        return {
          status: "ready_for_pickup",
          orderId: state.orderId,
          items: state.items,
          total: state.total,
          paidAt: state.paidAt,
          pickupCode: event.pickupCode,
          pickupAddress: event.pickupAddress || state.pickupAddress || "Merchant Store Location",
        };
      }
      if (event.type === "PICKUP_CONFIRMED") {
        return { status: "delivered", orderId: state.orderId };
      }
      if (event.type === "RIDER_ASSIGNED") {
        return {
          status: "out_for_delivery",
          orderId: state.orderId,
          items: state.items,
          riderTrackingUrl: event.trackingUrl,
          total: state.total,
          paidAt: state.paidAt,
          fulfillmentType: state.fulfillmentType,
          deliveryAddress: state.deliveryAddress,
          pickupAddress: state.pickupAddress,
          dispatchId: event.dispatchId,
        };
      }
      if (event.type === "ORDER_CANCELLED") {
        return { status: "cancelled", orderId: state.orderId, reason: event.reason };
      }
      if (event.type === "FLAGGED_FOR_REVIEW") {
        return {
          status: "needs_review",
          orderId: state.orderId,
          previousStatus: "payment_verified",
          reason: event.reason,
          flaggedAt: event.flaggedAt ?? Date.now(),
          items: state.items,
          total: state.total,
          paidAt: state.paidAt,
          fulfillmentType: state.fulfillmentType,
          deliveryAddress: state.deliveryAddress,
          pickupAddress: state.pickupAddress,
        };
      }
      throw new TransitionError(
        state.status,
        event.type,
        "paid orders move to out_for_delivery via RIDER_ASSIGNED, or to ready_for_pickup/delivered for store pickup",
      );
    }

    case "ready_for_pickup": {
      if (event.type === "PICKUP_CONFIRMED") {
        return { status: "delivered", orderId: state.orderId };
      }
      if (event.type === "ORDER_CANCELLED") {
        return { status: "cancelled", orderId: state.orderId, reason: event.reason };
      }
      if (event.type === "FLAGGED_FOR_REVIEW") {
        return {
          status: "needs_review",
          orderId: state.orderId,
          previousStatus: "ready_for_pickup",
          reason: event.reason,
          flaggedAt: event.flaggedAt ?? Date.now(),
          items: state.items,
          total: state.total,
          paidAt: state.paidAt,
          fulfillmentType: "pickup",
          pickupAddress: state.pickupAddress,
        };
      }
      throw new TransitionError(
        state.status,
        event.type,
        "ready_for_pickup orders can only transition to delivered via PICKUP_CONFIRMED, cancelled, or needs_review",
      );
    }

    case "out_for_delivery": {
      if (event.type === "DELIVERY_CONFIRMED") {
        return { status: "delivered", orderId: state.orderId };
      }
      if (event.type === "RIDER_CANCELLED") {
        return {
          status: "payment_verified",
          orderId: state.orderId,
          items: state.items,
          total: state.total ?? 0,
          paidAt: state.paidAt ?? Date.now(),
          fulfillmentType: state.fulfillmentType || "delivery",
          deliveryAddress: state.deliveryAddress,
          pickupAddress: state.pickupAddress,
        };
      }
      if (event.type === "DELIVERY_FAILED") {
        return { status: "cancelled", orderId: state.orderId, reason: event.reason || "delivery_failed" };
      }
      if (event.type === "ORDER_CANCELLED") {
        return { status: "cancelled", orderId: state.orderId, reason: event.reason };
      }
      if (event.type === "FLAGGED_FOR_REVIEW") {
        return {
          status: "needs_review",
          orderId: state.orderId,
          previousStatus: "out_for_delivery",
          reason: event.reason,
          flaggedAt: event.flaggedAt ?? Date.now(),
          items: state.items,
          total: state.total,
          paidAt: state.paidAt,
          fulfillmentType: state.fulfillmentType,
          deliveryAddress: state.deliveryAddress,
          pickupAddress: state.pickupAddress,
          riderTrackingUrl: state.riderTrackingUrl,
          dispatchId: state.dispatchId,
        };
      }
      throw new TransitionError(
        state.status,
        event.type,
        "out_for_delivery can only resolve to delivered, rider_cancelled, delivery_failed, cancelled, or needs_review",
      );
    }

    case "needs_review": {
      if (event.type === "REVIEW_RESOLVED") {
        switch (event.targetStatus) {
          case "awaiting_payment":
            return {
              status: "awaiting_payment",
              orderId: state.orderId,
              items: state.items ?? [],
              total: state.total ?? 0,
              virtualAccountNumber: state.virtualAccountNumber ?? "manual_review",
              expiresAt: state.expiresAt ?? Date.now() + 30 * 60_000,
              fulfillmentType: state.fulfillmentType,
              deliveryAddress: state.deliveryAddress,
              pickupAddress: state.pickupAddress,
            };
          case "payment_verified":
            return {
              status: "payment_verified",
              orderId: state.orderId,
              items: state.items ?? [],
              total: state.total ?? 0,
              paidAt: state.paidAt ?? Date.now(),
              fulfillmentType: state.fulfillmentType,
              deliveryAddress: state.deliveryAddress,
              pickupAddress: state.pickupAddress,
            };
          case "ready_for_pickup":
            return {
              status: "ready_for_pickup",
              orderId: state.orderId,
              items: state.items ?? [],
              total: state.total ?? 0,
              paidAt: state.paidAt ?? Date.now(),
              pickupCode: "REVIEW",
              pickupAddress: state.pickupAddress ?? "Merchant Store Location",
            };
          case "out_for_delivery":
            return {
              status: "out_for_delivery",
              orderId: state.orderId,
              items: state.items ?? [],
              riderTrackingUrl: event.trackingUrl ?? state.riderTrackingUrl ?? "",
              total: state.total,
              paidAt: state.paidAt,
              fulfillmentType: state.fulfillmentType,
              deliveryAddress: state.deliveryAddress,
              pickupAddress: state.pickupAddress,
              dispatchId: event.dispatchId ?? state.dispatchId,
            };
          case "delivered":
            return { status: "delivered", orderId: state.orderId };
          case "cancelled":
            return { status: "cancelled", orderId: state.orderId, reason: event.resolutionNote };
        }
      }
      if (event.type === "ORDER_CANCELLED") {
        return { status: "cancelled", orderId: state.orderId, reason: event.reason };
      }
      throw new TransitionError(
        state.status,
        event.type,
        "needs_review orders can only transition via REVIEW_RESOLVED or ORDER_CANCELLED",
      );
    }

    case "delivered":
    case "cancelled": {
      throw new TransitionError(
        state.status,
        event.type,
        "order is in a terminal state — no further transitions allowed",
      );
    }

    default:
      return assertNever(state);
  }
}

const domainEventsQueue = new Queue("domain-events", {
  connection: { ...redis.options, maxRetriesPerRequest: null }
});

/**
 * Wraps the pure transition function to automatically save to DB and emit to Redis Pub/Sub.
 */
export async function transitionAndEmit(
  merchantId: string, 
  customerId: string, 
  orderId: string,
  currentState: OrderState, 
  event: OrderEvent
): Promise<OrderState | TransitionError> {
  const result = transition(currentState, event);
  
  if (!("code" in result)) {
    // It's a successful transition
    try {
      const dbStatus = mapStateToOrderStatus((result as any).status);
      await sql`
        UPDATE orders 
        SET state = ${sql.json(result as any)}, 
            status = ${dbStatus}::order_status, 
            updated_at = NOW() 
        WHERE id = ${orderId}::uuid
      `;

      // Record immutable audit log
      try {
        await sql`
          INSERT INTO order_audit_logs (
            id, order_id, tenant_id, previous_status, new_status, changed_at, metadata
          ) VALUES (
            gen_random_uuid(),
            ${orderId}::uuid,
            ${merchantId}::uuid,
            ${currentState.status},
            ${(result as any).status},
            NOW(),
            ${sql.json({ eventType: event.type, eventPayload: event } as any)}
          )
        `;
      } catch (auditErr) {
        console.error(`[orderStateMachine] Failed to record order_audit_log:`, auditErr);
      }
    } catch (err) {
      throw new Error(`Failed to update order state in DB: ${err}`);
    }

    // Emit event
    try {
      if (event.type === "PAYMENT_CONFIRMED") {
        await domainEventsQueue.add("payment_confirmed", { merchantId, customerId, orderId, timestamp: Date.now() }, { attempts: 5, backoff: { type: "exponential", delay: 2000 } });
      } else if ((event.type as string) === "ORDER_COMPLETED" || event.type === "PICKUP_CONFIRMED" || event.type === "DELIVERY_CONFIRMED") {
        await domainEventsQueue.add("order_completed", { merchantId, customerId, orderId, timestamp: Date.now() }, { attempts: 5, backoff: { type: "exponential", delay: 2000 } });
      }
    } catch (err) {
      console.error(`[orderStateMachine] Redis publish failed for event ${event.type}:`, err);
    }
  }
  
      // Telemetry and analytical state change capture
    try {
      const { dataIntelligence } = await import("@ace/shared/data-intelligence/engine.js");
      await dataIntelligence.captureOrderStateChange({
        merchantId,
        customerId,
        orderId,
        fromState: currentState.status,
        toState: (result as any).status,
        timestamp: Date.now()
      });
    } catch (telemetryErr) {
      // Non-blocking telemetry
    }

    return result;
}

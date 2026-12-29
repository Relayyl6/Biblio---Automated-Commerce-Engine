import { sql, jsonb } from '@ace/shared/clients.js';
import type { OrderEvent, OrderState } from '@ace/shared/types.js';
import { ngnBoundaryToKoboInt } from '@ace/shared/money.js';
import { transition, TransitionError } from './orderStateMachine.js';
import { toCanonicalOrderStatus } from './canonicalStateMachine.js';

export function mapStateToDbOrderStatus(status: OrderState['status'] | string): string {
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

export interface ApplyOrderTransitionInput {
  orderId: string;
  event: OrderEvent;
  actor: string;
  traceId?: string;
  metadata?: Record<string, unknown>;
  /** Optional guard so concurrent callers don't transition stale states. */
  expectedStatuses?: OrderState['status'][];
  /** Optional custom outbox event type override; defaults based on event.type. */
  outboxEventType?: string;
}

export interface ApplyOrderTransitionResult {
  previousState: OrderState;
  nextState: OrderState;
  merchantId: string;
  customerId: string;
  deliveryBudgetNgn: number | null;
}

function resolveOutboxEventType(event: OrderEvent, nextState: OrderState): string | null {
  switch (event.type) {
    case 'PAYMENT_CONFIRMED':
      return 'payment_confirmed';
    case 'PICKUP_CONFIRMED':
    case 'DELIVERY_CONFIRMED':
      return 'order_completed';
    case 'RIDER_ASSIGNED':
      return 'dispatch.rider_assigned';
    case 'RIDER_CANCELLED':
      return 'dispatch.rider_cancelled';
    case 'FLAGGED_FOR_REVIEW':
      return 'order.needs_review';
    case 'ORDER_CANCELLED':
    case 'DELIVERY_FAILED':
    case 'PAYMENT_TIMEOUT':
      return 'order.cancelled';
    case 'REVIEW_RESOLVED':
      return nextState.status === 'delivered'
        ? 'order_completed'
        : nextState.status === 'cancelled'
          ? 'order.cancelled'
          : 'order.review_resolved';
    default:
      return null;
  }
}

/**
 * Single atomic DB authority for mutating an order:
 * locks the row FOR UPDATE, validates transition(currentState, event),
 * updates `orders` (`state`, `status`, `needs_review_*`, `active_dispatch_id`),
 * writes `order_audit_logs`, and inserts `outbox_events` in the same transaction.
 */
export async function applyOrderTransition(
  input: ApplyOrderTransitionInput,
): Promise<ApplyOrderTransitionResult> {
  return sql.begin(async (tx) => {
    const q = tx as unknown as typeof sql;
    const rows = await q<{
      id: string;
      merchant_id: string;
      customer_id: string;
      state: OrderState;
      total_amount: string | number | null;
      amount_kobo: string | number | null;
      delivery_budget_ngn: string | number | null;
      delivery_budget_kobo: string | number | null;
      active_dispatch_id: string | null;
    }[]>`
      SELECT id, merchant_id, customer_id, state, total_amount, amount_kobo,
             delivery_budget_ngn, delivery_budget_kobo, active_dispatch_id
      FROM orders
      WHERE id = ${input.orderId}::uuid
      FOR UPDATE
    `;

    const row = rows[0];
    if (!row) {
      throw new Error(`Order ${input.orderId} not found`);
    }

    const previousState = row.state;
    if (
      input.expectedStatuses &&
      !input.expectedStatuses.includes(previousState.status)
    ) {
      throw new TransitionError(
        previousState.status,
        input.event.type,
        `expected order status in [${input.expectedStatuses.join(', ')}]`,
      );
    }

    const nextState = transition(previousState, input.event);
    const dbStatus = mapStateToDbOrderStatus(nextState.status);
    const canonicalFrom = toCanonicalOrderStatus(previousState.status, row.active_dispatch_id);
    const canonicalTo = toCanonicalOrderStatus(nextState.status, row.active_dispatch_id);

    let nextDispatchId = row.active_dispatch_id;
    if (input.event.type === 'RIDER_ASSIGNED') {
      nextDispatchId = input.event.dispatchId ?? row.active_dispatch_id;
    } else if (
      input.event.type === 'RIDER_CANCELLED' ||
      input.event.type === 'DELIVERY_CONFIRMED' ||
      input.event.type === 'DELIVERY_FAILED' ||
      input.event.type === 'ORDER_CANCELLED'
    ) {
      nextDispatchId = null;
    } else if (input.event.type === 'REVIEW_RESOLVED' && input.event.dispatchId !== undefined) {
      nextDispatchId = input.event.dispatchId;
    }

    const resolvedAmountKobo =
      row.amount_kobo !== null && row.amount_kobo !== undefined
        ? Number(row.amount_kobo)
        : Number((nextState as any).total ?? (nextState as any).quotedTotal ?? row.total_amount ?? 0) > 0
          ? ngnBoundaryToKoboInt(
              Number((nextState as any).total ?? (nextState as any).quotedTotal ?? row.total_amount),
            )
          : null;

    const resolvedBudgetKobo =
      row.delivery_budget_kobo !== null && row.delivery_budget_kobo !== undefined
        ? Number(row.delivery_budget_kobo)
        : row.delivery_budget_ngn !== null && row.delivery_budget_ngn !== undefined
          ? ngnBoundaryToKoboInt(Number(row.delivery_budget_ngn))
          : null;

    const reviewReason =
      nextState.status === 'needs_review' ? nextState.reason : null;

    if (nextState.status === 'needs_review') {
      await q`
        UPDATE orders
        SET state = ${jsonb(nextState as unknown as Record<string, unknown>)},
            status = ${dbStatus}::order_status,
            state_v2 = ${canonicalTo},
            amount_kobo = COALESCE(amount_kobo, ${resolvedAmountKobo}),
            delivery_budget_kobo = COALESCE(delivery_budget_kobo, ${resolvedBudgetKobo}),
            needs_review_reason = ${reviewReason},
            needs_review_at = COALESCE(needs_review_at, NOW()),
            active_dispatch_id = ${nextDispatchId},
            updated_at = NOW()
        WHERE id = ${input.orderId}::uuid
      `;
    } else {
      await q`
        UPDATE orders
        SET state = ${jsonb(nextState as unknown as Record<string, unknown>)},
            status = ${dbStatus}::order_status,
            state_v2 = ${canonicalTo},
            amount_kobo = COALESCE(amount_kobo, ${resolvedAmountKobo}),
            delivery_budget_kobo = COALESCE(delivery_budget_kobo, ${resolvedBudgetKobo}),
            needs_review_reason = NULL,
            needs_review_at = NULL,
            active_dispatch_id = ${nextDispatchId},
            updated_at = NOW()
        WHERE id = ${input.orderId}::uuid
      `;
    }

    // Append immutable event to `order_events` audit spine in same transaction
    const seqRows = await q<{ next_seq: number }[]>`
      SELECT COALESCE(MAX(sequence_num), 0) + 1 AS next_seq
      FROM order_events
      WHERE order_id = ${input.orderId}::uuid
    `;
    const nextSeq = Number(seqRows[0]?.next_seq ?? 1);
    await q`
      INSERT INTO order_events (
        order_id, sequence_num, from_status, to_status, event_type, payload, actor, trace_id
      ) VALUES (
        ${input.orderId}::uuid,
        ${nextSeq},
        ${canonicalFrom},
        ${canonicalTo},
        ${input.event.type},
        ${jsonb({ event: input.event, ...(input.metadata ?? {}) })},
        ${input.actor},
        ${input.traceId ?? null}
      )
    `;

    await q`
      INSERT INTO order_audit_logs (
        id, order_id, tenant_id, previous_status, new_status, changed_at, metadata
      ) VALUES (
        gen_random_uuid(),
        ${input.orderId}::uuid,
        ${row.merchant_id}::uuid,
        ${previousState.status},
        ${nextState.status},
        NOW(),
        ${jsonb({
          actor: input.actor,
          traceId: input.traceId ?? null,
          canonicalFrom,
          canonicalTo,
          eventType: input.event.type,
          eventPayload: input.event,
          ...(input.metadata ?? {}),
        })}
      )
    `;

    const outboxType =
      input.outboxEventType ?? resolveOutboxEventType(input.event, nextState);
    if (outboxType) {
      await q`
        INSERT INTO outbox_events (event_type, payload, status)
        VALUES (
          ${outboxType},
          ${jsonb({
            orderId: input.orderId,
            merchantId: row.merchant_id,
            customerId: row.customer_id,
            fromStatus: previousState.status,
            toStatus: nextState.status,
            canonicalFrom,
            canonicalTo,
            actor: input.actor,
            traceId: input.traceId ?? null,
            event: input.event,
            timestamp: Date.now(),
          })},
          'pending'
        )
      `;
    }

    return {
      previousState,
      nextState,
      merchantId: row.merchant_id,
      customerId: row.customer_id,
      deliveryBudgetNgn:
        row.delivery_budget_ngn !== null && row.delivery_budget_ngn !== undefined
          ? Number(row.delivery_budget_ngn)
          : null,
    };
  });
}

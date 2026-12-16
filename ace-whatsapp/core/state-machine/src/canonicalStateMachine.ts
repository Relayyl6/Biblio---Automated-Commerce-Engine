import type { OrderState } from '@ace/shared/types';

export const CANONICAL_ORDER_STATUSES = [
  'PENDING',
  'PAID',
  'DISPATCHING',
  'DISPATCHED',
  'DELIVERED',
  'PAYMENT_FAILED',
  'DISPATCH_FAILED',
  'REFUND_PENDING',
  'REFUNDED',
  'CANCELLED',
  'NEEDS_REVIEW',
] as const;

export type CanonicalOrderStatus = (typeof CANONICAL_ORDER_STATUSES)[number];

export type CanonicalTransitionEvent =
  | 'PAYMENT_CONFIRMED'
  | 'PAYMENT_SOFT_FAILED'
  | 'PAYMENT_RETRY_ISSUED'
  | 'DISPATCH_REQUESTED'
  | 'RIDER_ASSIGNED'
  | 'DISPATCH_PROVIDER_FAILED'
  | 'RIDER_TIMEOUT'
  | 'RIDER_CANCELLED'
  | 'DELIVERY_CONFIRMED'
  | 'REFUND_REQUESTED'
  | 'REFUND_CONFIRMED'
  | 'ORDER_CANCELLED'
  | 'FLAGGED_FOR_REVIEW'
  | 'REVIEW_RESOLVED';

export const TERMINAL_CANONICAL_STATUSES = new Set<CanonicalOrderStatus>([
  'DELIVERED',
  'REFUNDED',
  'CANCELLED',
]);

/**
 * Exhaustive typed transition table for the deterministic core.
 * An action missing from ALLOWED_TRANSITIONS is illegal and throws.
 */
export const ALLOWED_TRANSITIONS: Record<
  CanonicalOrderStatus,
  Partial<Record<CanonicalTransitionEvent, readonly CanonicalOrderStatus[]>>
> = {
  PENDING: {
    PAYMENT_CONFIRMED: ['PAID'],
    PAYMENT_SOFT_FAILED: ['PAYMENT_FAILED'],
    ORDER_CANCELLED: ['CANCELLED'],
    FLAGGED_FOR_REVIEW: ['NEEDS_REVIEW'],
  },
  PAYMENT_FAILED: {
    PAYMENT_RETRY_ISSUED: ['PENDING'],
    PAYMENT_CONFIRMED: ['PAID'],
    ORDER_CANCELLED: ['CANCELLED'],
    FLAGGED_FOR_REVIEW: ['NEEDS_REVIEW'],
  },
  PAID: {
    DISPATCH_REQUESTED: ['DISPATCHING'],
    RIDER_ASSIGNED: ['DISPATCHED'], // direct single-shot dispatch adapter path
    DELIVERY_CONFIRMED: ['DELIVERED'], // store pickup path
    REFUND_REQUESTED: ['REFUND_PENDING'],
    ORDER_CANCELLED: ['CANCELLED'],
    FLAGGED_FOR_REVIEW: ['NEEDS_REVIEW'],
  },
  DISPATCHING: {
    RIDER_ASSIGNED: ['DISPATCHED'],
    DISPATCH_PROVIDER_FAILED: ['DISPATCH_FAILED'],
    RIDER_TIMEOUT: ['DISPATCH_FAILED'],
    FLAGGED_FOR_REVIEW: ['NEEDS_REVIEW'],
  },
  DISPATCH_FAILED: {
    DISPATCH_REQUESTED: ['DISPATCHING'],
    RIDER_ASSIGNED: ['DISPATCHED'],
    REFUND_REQUESTED: ['REFUND_PENDING'],
    ORDER_CANCELLED: ['CANCELLED'],
    FLAGGED_FOR_REVIEW: ['NEEDS_REVIEW'],
  },
  DISPATCHED: {
    DELIVERY_CONFIRMED: ['DELIVERED'],
    RIDER_CANCELLED: ['DISPATCH_FAILED'],
    DISPATCH_PROVIDER_FAILED: ['DISPATCH_FAILED'],
    FLAGGED_FOR_REVIEW: ['NEEDS_REVIEW'],
  },
  REFUND_PENDING: {
    REFUND_CONFIRMED: ['REFUNDED'],
    FLAGGED_FOR_REVIEW: ['NEEDS_REVIEW'],
  },
  NEEDS_REVIEW: {
    REVIEW_RESOLVED: [
      'PENDING',
      'PAID',
      'DISPATCHING',
      'DISPATCHED',
      'DELIVERED',
      'REFUND_PENDING',
      'CANCELLED',
    ],
    ORDER_CANCELLED: ['CANCELLED'],
  },
  DELIVERED: {},
  REFUNDED: {},
  CANCELLED: {},
};

export class CanonicalTransitionError extends Error {
  constructor(
    public readonly fromStatus: CanonicalOrderStatus,
    public readonly eventType: CanonicalTransitionEvent,
    public readonly reason: string,
  ) {
    super(`Illegal canonical transition ${eventType} from ${fromStatus}: ${reason}`);
    this.name = 'CanonicalTransitionError';
  }
}

/**
 * Validates and resolves the next canonical status.
 * For REVIEW_RESOLVED, caller specifies explicit targetStatus from allowed human targets.
 */
export function transitionCanonical(
  fromStatus: CanonicalOrderStatus,
  eventType: CanonicalTransitionEvent,
  targetStatus?: CanonicalOrderStatus,
): CanonicalOrderStatus {
  const allowedTargets = ALLOWED_TRANSITIONS[fromStatus]?.[eventType];
  if (!allowedTargets || allowedTargets.length === 0) {
    throw new CanonicalTransitionError(
      fromStatus,
      eventType,
      'event is not allowed in this state',
    );
  }
  const resolved = targetStatus ?? allowedTargets[0];
  if (!allowedTargets.includes(resolved)) {
    throw new CanonicalTransitionError(
      fromStatus,
      eventType,
      `target status ${resolved} not in [${allowedTargets.join(', ')}]`,
    );
  }
  return resolved;
}

/** Maps legacy OrderState status or DB status into canonical v2 state. */
export function toCanonicalOrderStatus(
  status: OrderState['status'] | CanonicalOrderStatus | string,
  activeDispatchId?: string | null,
): CanonicalOrderStatus {
  switch (status) {
    case 'PENDING':
    case 'no_order':
    case 'draft':
    case 'awaiting_payment':
      return 'PENDING';
    case 'PAYMENT_FAILED':
    case 'failed':
      return 'PAYMENT_FAILED';
    case 'PAID':
    case 'payment_verified':
    case 'confirmed':
    case 'ready_for_pickup':
      return 'PAID';
    case 'DISPATCHING':
    case 'processing':
      return 'DISPATCHING';
    case 'DISPATCH_FAILED':
      return 'DISPATCH_FAILED';
    case 'DISPATCHED':
    case 'out_for_delivery':
    case 'shipped':
      return 'DISPATCHED';
    case 'DELIVERED':
    case 'delivered':
    case 'completed':
      return 'DELIVERED';
    case 'REFUND_PENDING':
      return 'REFUND_PENDING';
    case 'REFUNDED':
    case 'refunded':
      return 'REFUNDED';
    case 'CANCELLED':
    case 'cancelled':
      return 'CANCELLED';
    case 'NEEDS_REVIEW':
    case 'needs_review':
      return 'NEEDS_REVIEW';
    default:
      return activeDispatchId ? 'DISPATCHED' : 'PENDING';
  }
}

export interface RecordedOrderEvent {
  sequenceNum: number;
  eventType: CanonicalTransitionEvent;
  toStatus: CanonicalOrderStatus;
}

/**
 * Pure projection of canonical order state from an append-only sequence of order_events.
 */
export function projectOrderStateFromEvents(
  events: RecordedOrderEvent[],
  initialStatus: CanonicalOrderStatus = 'PENDING',
): CanonicalOrderStatus {
  const sorted = [...events].sort((a, b) => a.sequenceNum - b.sequenceNum);
  let status = initialStatus;
  for (let i = 0; i < sorted.length; i++) {
    const evt = sorted[i];
    status = transitionCanonical(status, evt.eventType, evt.toStatus);
  }
  return status;
}

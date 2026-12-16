import { describe, expect, it } from 'vitest';
import {
  ALLOWED_TRANSITIONS,
  CANONICAL_ORDER_STATUSES,
  CanonicalTransitionError,
  projectOrderStateFromEvents,
  TERMINAL_CANONICAL_STATUSES,
  toCanonicalOrderStatus,
  transitionCanonical,
  type CanonicalOrderStatus,
  type CanonicalTransitionEvent,
  type RecordedOrderEvent,
} from './canonicalStateMachine';

const ALL_EVENTS: CanonicalTransitionEvent[] = [
  'PAYMENT_CONFIRMED',
  'PAYMENT_SOFT_FAILED',
  'PAYMENT_RETRY_ISSUED',
  'DISPATCH_REQUESTED',
  'RIDER_ASSIGNED',
  'DISPATCH_PROVIDER_FAILED',
  'RIDER_TIMEOUT',
  'RIDER_CANCELLED',
  'DELIVERY_CONFIRMED',
  'REFUND_REQUESTED',
  'REFUND_CONFIRMED',
  'ORDER_CANCELLED',
  'FLAGGED_FOR_REVIEW',
  'REVIEW_RESOLVED',
];

describe('Canonical state machine & event projection property tests', () => {
  it('exhaustive check: every (status, event) not in ALLOWED_TRANSITIONS throws CanonicalTransitionError', () => {
    for (const status of CANONICAL_ORDER_STATUSES) {
      for (const evt of ALL_EVENTS) {
        const legal = ALLOWED_TRANSITIONS[status]?.[evt];
        if (!legal || legal.length === 0) {
          expect(() => transitionCanonical(status, evt)).toThrow(CanonicalTransitionError);
        } else {
          const target = legal[0];
          expect(transitionCanonical(status, evt, target)).toBe(target);
        }
      }
    }
  });

  it('terminal states (DELIVERED, REFUNDED, CANCELLED) cannot transition onward', () => {
    for (const terminal of TERMINAL_CANONICAL_STATUSES) {
      for (const evt of ALL_EVENTS) {
        expect(() => transitionCanonical(terminal, evt)).toThrow(CanonicalTransitionError);
      }
    }
  });

  it('projects identical canonical status even when events arrive out-of-order in array before sequence sort', () => {
    const events: RecordedOrderEvent[] = [
      { sequenceNum: 3, eventType: 'DISPATCH_REQUESTED', toStatus: 'DISPATCHING' },
      { sequenceNum: 1, eventType: 'PAYMENT_SOFT_FAILED', toStatus: 'PAYMENT_FAILED' },
      { sequenceNum: 5, eventType: 'DELIVERY_CONFIRMED', toStatus: 'DELIVERED' },
      { sequenceNum: 2, eventType: 'PAYMENT_CONFIRMED', toStatus: 'PAID' },
      { sequenceNum: 4, eventType: 'RIDER_ASSIGNED', toStatus: 'DISPATCHED' },
    ];
    expect(projectOrderStateFromEvents(events, 'PENDING')).toBe('DELIVERED');
  });

  it('rejects corrupt event logs containing illegal transitions', () => {
    expect(() =>
      projectOrderStateFromEvents(
        [{ sequenceNum: 1, eventType: 'DELIVERY_CONFIRMED', toStatus: 'DELIVERED' }],
        'PENDING',
      ),
    ).toThrow(CanonicalTransitionError);
  });

  it('maps legacy statuses accurately to canonical v2 statuses', () => {
    const pairs: Array<[string, CanonicalOrderStatus]> = [
      ['awaiting_payment', 'PENDING'],
      ['payment_verified', 'PAID'],
      ['out_for_delivery', 'DISPATCHED'],
      ['delivered', 'DELIVERED'],
      ['needs_review', 'NEEDS_REVIEW'],
      ['cancelled', 'CANCELLED'],
    ];
    for (const [legacy, canonical] of pairs) {
      expect(toCanonicalOrderStatus(legacy)).toBe(canonical);
    }
  });
});

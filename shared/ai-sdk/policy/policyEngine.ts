import { z } from 'zod';
import { computeOverBudgetBps } from '@ace/shared/money.js';
import type { CanonicalOrderStatus } from '../../../ace-whatsapp/core/state-machine/src/canonicalStateMachine.js';

export const ALLOWED_LOGISTICS_PROVIDERS_V2 = [
  'fez',
  'sendbox',
  'kwik',
  'gokada',
  'max',
] as const;

export const ALLOWED_PAYMENT_PROVIDERS_V2 = ['paystack', 'flutterwave'] as const;

export const REASON_CODES = [
  'PAYMENT_SOFT_DECLINE',
  'PAYMENT_TIMEOUT_EXPIRED',
  'RIDER_NO_SHOW',
  'RIDER_CANCELLED',
  'COURIER_QUOTE_UNAVAILABLE',
  'QUOTE_OVER_BUDGET',
  'INVENTORY_SHORTAGE',
  'MAX_RETRIES_EXCEEDED',
  'AMBIGUOUS_PROVIDER_STATE',
  'IN_FLIGHT_ADDRESS_DELTA',
  'MODEL_OUTAGE_FALLBACK',
] as const;

export type ReasonCode = (typeof REASON_CODES)[number];

export const WriteActionNameSchema = z.enum([
  'RETRY_PAYMENT_LINK',
  'EXTEND_RESERVATION',
  'BOOK_RIDER',
  'CANCEL_DISPATCH',
  'RECOMPUTE_FEE_OR_PARTIAL_REFUND',
  'NOTIFY_CUSTOMER_TEMPLATE',
  'ESCALATE_NEEDS_REVIEW',
]);
export type WriteActionName = z.infer<typeof WriteActionNameSchema>;

export const WriteActionIntentSchema = z.object({
  orderId: z.string().min(1),
  action: WriteActionNameSchema,
  reasonCode: z.enum(REASON_CODES),
  shortRationale: z.string().min(5).max(300),
  params: z.object({
    provider: z.string().optional(),
    quotedFeeKobo: z.number().int().nonnegative().optional(),
    extraMinutes: z.number().int().optional(),
    dispatchId: z.string().optional(),
    refundKobo: z.number().int().nonnegative().optional(),
    templateId: z.string().optional(),
    escalationReason: z.string().optional(),
  }),
});
export type WriteActionIntent = z.infer<typeof WriteActionIntentSchema>;

export interface PolicyOrderSnapshot {
  orderId: string;
  canonicalStatus: CanonicalOrderStatus;
  amountKobo: number;
  deliveryBudgetKobo: number | null;
  verifiedPaidKobo: number;
  alreadyRefundedKobo: number;
  activeDispatchId: string | null;
  attemptsByKind: {
    payment_retry: number;
    dispatch_booking: number;
    rider_fallback: number;
  };
  totalWriteActionsOnOrder: number;
  dailyRefundedForMerchantKobo: number;
  dailyWriteActionsForMerchant: number;
  openCircuitProviders?: string[];
}

export interface PolicyConfig {
  maxTransactionKobo: number;
  maxAbsoluteDeliveryFeeKobo: number;
  maxDeliveryVarianceBps: number; // 1000 bps = 10%
  maxRetriesPerKind: number;
  maxWriteActionsPerOrder: number;
  maxDailyWriteActionsPerMerchant: number;
  maxDailyRefundKoboPerMerchant: number;
}

export function getDefaultPolicyConfig(): PolicyConfig {
  const variancePct = Number(process.env.MAX_DELIVERY_BUDGET_VARIANCE || 0.10);
  return {
    maxTransactionKobo: Number(process.env.MAX_TX_AMOUNT_KOBO || 500_000_000), // ₦5,000,000
    maxAbsoluteDeliveryFeeKobo: Number(process.env.MAX_DELIVERY_FEE_KOBO || 2_500_000), // ₦25,000
    maxDeliveryVarianceBps: Math.max(0, Math.round(variancePct * 10_000)),
    maxRetriesPerKind: Number(process.env.SUPERVISOR_MAX_RETRIES || 3),
    maxWriteActionsPerOrder: Number(process.env.MAX_WRITE_ACTIONS_PER_ORDER || 6),
    maxDailyWriteActionsPerMerchant: Number(process.env.MAX_DAILY_WRITE_ACTIONS || 200),
    maxDailyRefundKoboPerMerchant: Number(process.env.MAX_DAILY_REFUND_KOBO || 100_000_000), // ₦1,000,000
  };
}

export type PolicyVerdict =
  | { allowed: true }
  | {
      allowed: false;
      violationCode:
        | 'ILLEGAL_STATE'
        | 'ACTIVE_DISPATCH_EXISTS'
        | 'PROVIDER_NOT_ALLOWED'
        | 'PROVIDER_CIRCUIT_OPEN'
        | 'MAX_TX_EXCEEDED'
        | 'DELIVERY_OVER_BUDGET'
        | 'RETRY_LIMIT_EXCEEDED'
        | 'ORDER_ACTION_CAP_EXCEEDED'
        | 'DAILY_ACTION_CAP_EXCEEDED'
        | 'REFUND_LIMIT_EXCEEDED'
        | 'INVALID_PARAMS';
      reason: string;
      shouldEscalate: boolean;
    };

/**
 * Single policy choke point: EVERY proposed agent write intent passes here before queueing/execution.
 * Pure deterministic code — never delegates enforcement to prompts.
 */
export function evaluateWriteIntentPolicy(
  snapshot: PolicyOrderSnapshot,
  intent: WriteActionIntent,
  config: PolicyConfig = getDefaultPolicyConfig(),
): PolicyVerdict {
  if (intent.orderId !== snapshot.orderId) {
    return {
      allowed: false,
      violationCode: 'ILLEGAL_STATE',
      reason: 'Intent orderId does not match locked order snapshot',
      shouldEscalate: true,
    };
  }

  if (intent.action === 'ESCALATE_NEEDS_REVIEW') {
    if (
      snapshot.canonicalStatus === 'DELIVERED' ||
      snapshot.canonicalStatus === 'CANCELLED' ||
      snapshot.canonicalStatus === 'REFUNDED'
    ) {
      return {
        allowed: false,
        violationCode: 'ILLEGAL_STATE',
        reason: `Cannot escalate terminal order in status ${snapshot.canonicalStatus}`,
        shouldEscalate: false,
      };
    }
    return { allowed: true };
  }

  if (snapshot.totalWriteActionsOnOrder >= config.maxWriteActionsPerOrder) {
    return {
      allowed: false,
      violationCode: 'ORDER_ACTION_CAP_EXCEEDED',
      reason: `Per-order action cap (${config.maxWriteActionsPerOrder}) exceeded`,
      shouldEscalate: true,
    };
  }

  if (snapshot.dailyWriteActionsForMerchant >= config.maxDailyWriteActionsPerMerchant) {
    return {
      allowed: false,
      violationCode: 'DAILY_ACTION_CAP_EXCEEDED',
      reason: `Per-day merchant action cap (${config.maxDailyWriteActionsPerMerchant}) exceeded`,
      shouldEscalate: true,
    };
  }

  if (snapshot.amountKobo > config.maxTransactionKobo) {
    return {
      allowed: false,
      violationCode: 'MAX_TX_EXCEEDED',
      reason: `Order amount ${snapshot.amountKobo} kobo exceeds max tx limit ${config.maxTransactionKobo} kobo`,
      shouldEscalate: true,
    };
  }

  switch (intent.action) {
    case 'RETRY_PAYMENT_LINK': {
      if (
        snapshot.canonicalStatus !== 'PENDING' &&
        snapshot.canonicalStatus !== 'PAYMENT_FAILED'
      ) {
        return {
          allowed: false,
          violationCode: 'ILLEGAL_STATE',
          reason: `RETRY_PAYMENT_LINK invalid in status ${snapshot.canonicalStatus}`,
          shouldEscalate: false,
        };
      }
      if (snapshot.attemptsByKind.payment_retry >= config.maxRetriesPerKind) {
        return {
          allowed: false,
          violationCode: 'RETRY_LIMIT_EXCEEDED',
          reason: `Payment retry limit (${config.maxRetriesPerKind}) exceeded`,
          shouldEscalate: true,
        };
      }
      if (
        intent.params.provider &&
        !(ALLOWED_PAYMENT_PROVIDERS_V2 as readonly string[]).includes(
          intent.params.provider,
        )
      ) {
        return {
          allowed: false,
          violationCode: 'PROVIDER_NOT_ALLOWED',
          reason: `Payment provider '${intent.params.provider}' is not allowlisted`,
          shouldEscalate: true,
        };
      }
      return { allowed: true };
    }

    case 'EXTEND_RESERVATION': {
      if (
        snapshot.canonicalStatus !== 'PENDING' &&
        snapshot.canonicalStatus !== 'PAYMENT_FAILED'
      ) {
        return {
          allowed: false,
          violationCode: 'ILLEGAL_STATE',
          reason: `EXTEND_RESERVATION invalid in status ${snapshot.canonicalStatus}`,
          shouldEscalate: false,
        };
      }
      const mins = intent.params.extraMinutes ?? 0;
      if (!Number.isInteger(mins) || mins < 5 || mins > 60) {
        return {
          allowed: false,
          violationCode: 'INVALID_PARAMS',
          reason: `extraMinutes (${mins}) must be an integer between 5 and 60`,
          shouldEscalate: false,
        };
      }
      return { allowed: true };
    }

    case 'BOOK_RIDER': {
      if (
        snapshot.canonicalStatus !== 'PAID' &&
        snapshot.canonicalStatus !== 'DISPATCH_FAILED'
      ) {
        return {
          allowed: false,
          violationCode: 'ILLEGAL_STATE',
          reason: `BOOK_RIDER invalid in status ${snapshot.canonicalStatus}`,
          shouldEscalate: false,
        };
      }
      if (snapshot.activeDispatchId) {
        return {
          allowed: false,
          violationCode: 'ACTIVE_DISPATCH_EXISTS',
          reason: `Active dispatch '${snapshot.activeDispatchId}' already exists; cancel first`,
          shouldEscalate: false,
        };
      }
      const provider = intent.params.provider;
      if (
        !provider ||
        !(ALLOWED_LOGISTICS_PROVIDERS_V2 as readonly string[]).includes(provider)
      ) {
        return {
          allowed: false,
          violationCode: 'PROVIDER_NOT_ALLOWED',
          reason: `Logistics provider '${provider ?? 'none'}' not in allowlist`,
          shouldEscalate: true,
        };
      }
      if (snapshot.openCircuitProviders?.includes(provider)) {
        return {
          allowed: false,
          violationCode: 'PROVIDER_CIRCUIT_OPEN',
          reason: `Adapter circuit breaker is OPEN for '${provider}'`,
          shouldEscalate: false,
        };
      }
      if (snapshot.attemptsByKind.dispatch_booking >= config.maxRetriesPerKind) {
        return {
          allowed: false,
          violationCode: 'RETRY_LIMIT_EXCEEDED',
          reason: `Dispatch retry limit (${config.maxRetriesPerKind}) exceeded`,
          shouldEscalate: true,
        };
      }
      const quotedKobo = intent.params.quotedFeeKobo;
      if (!quotedKobo || !Number.isInteger(quotedKobo) || quotedKobo <= 0) {
        return {
          allowed: false,
          violationCode: 'INVALID_PARAMS',
          reason: 'BOOK_RIDER requires positive integer quotedFeeKobo',
          shouldEscalate: false,
        };
      }
      if (snapshot.deliveryBudgetKobo && snapshot.deliveryBudgetKobo > 0) {
        const overBps = computeOverBudgetBps(quotedKobo, snapshot.deliveryBudgetKobo);
        if (overBps > config.maxDeliveryVarianceBps) {
          return {
            allowed: false,
            violationCode: 'DELIVERY_OVER_BUDGET',
            reason: `Quoted fee ${quotedKobo} kobo exceeds budget ${snapshot.deliveryBudgetKobo} kobo by ${(overBps / 100).toFixed(2)}%`,
            shouldEscalate: true,
          };
        }
      } else if (quotedKobo > config.maxAbsoluteDeliveryFeeKobo) {
        return {
          allowed: false,
          violationCode: 'DELIVERY_OVER_BUDGET',
          reason: `Quoted fee ${quotedKobo} kobo exceeds max cap ${config.maxAbsoluteDeliveryFeeKobo} kobo`,
          shouldEscalate: true,
        };
      }
      return { allowed: true };
    }

    case 'CANCEL_DISPATCH': {
      if (
        snapshot.canonicalStatus !== 'DISPATCHING' &&
        snapshot.canonicalStatus !== 'DISPATCHED'
      ) {
        return {
          allowed: false,
          violationCode: 'ILLEGAL_STATE',
          reason: `CANCEL_DISPATCH invalid in status ${snapshot.canonicalStatus}`,
          shouldEscalate: false,
        };
      }
      if (!snapshot.activeDispatchId && !intent.params.dispatchId) {
        return {
          allowed: false,
          violationCode: 'INVALID_PARAMS',
          reason: 'CANCEL_DISPATCH requires activeDispatchId',
          shouldEscalate: false,
        };
      }
      return { allowed: true };
    }

    case 'RECOMPUTE_FEE_OR_PARTIAL_REFUND': {
      if (
        snapshot.canonicalStatus !== 'PAID' &&
        snapshot.canonicalStatus !== 'DISPATCH_FAILED'
      ) {
        return {
          allowed: false,
          violationCode: 'ILLEGAL_STATE',
          reason: `RECOMPUTE_FEE_OR_PARTIAL_REFUND invalid in status ${snapshot.canonicalStatus}`,
          shouldEscalate: true,
        };
      }
      const refundKobo = intent.params.refundKobo ?? 0;
      const availableRefundable =
        snapshot.verifiedPaidKobo - snapshot.alreadyRefundedKobo;
      if (!Number.isInteger(refundKobo) || refundKobo <= 0 || refundKobo > availableRefundable) {
        return {
          allowed: false,
          violationCode: 'REFUND_LIMIT_EXCEEDED',
          reason: `Requested refund ${refundKobo} kobo exceeds refundable balance ${availableRefundable} kobo`,
          shouldEscalate: true,
        };
      }
      if (
        snapshot.dailyRefundedForMerchantKobo + refundKobo >
        config.maxDailyRefundKoboPerMerchant
      ) {
        return {
          allowed: false,
          violationCode: 'REFUND_LIMIT_EXCEEDED',
          reason: `Daily merchant refund limit exceeded`,
          shouldEscalate: true,
        };
      }
      return { allowed: true };
    }

    case 'NOTIFY_CUSTOMER_TEMPLATE': {
      const allowedTemplates = [
        'payment_retry_sent',
        'hold_extended',
        'rider_reassigned',
        'manual_review_notice',
      ];
      if (!intent.params.templateId || !allowedTemplates.includes(intent.params.templateId)) {
        return {
          allowed: false,
          violationCode: 'INVALID_PARAMS',
          reason: `Unsupported notification template '${intent.params.templateId ?? ''}'`,
          shouldEscalate: false,
        };
      }
      return { allowed: true };
    }
  }
}

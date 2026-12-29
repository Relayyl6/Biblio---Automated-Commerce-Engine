import { tool } from 'ai';
import { z } from 'zod';
import type { OrderEvent, OrderState } from '@ace/shared/types';
import type { EscalationAlertPayload } from '../telemetry.js';

export const ALLOWED_LOGISTICS_PROVIDERS = [
  'fez',
  'sendbox',
  'kwik',
  'gokada',
  'max',
] as const;

export type AllowedLogisticsProvider = (typeof ALLOWED_LOGISTICS_PROVIDERS)[number];

export const MAX_RETRIES_PER_KIND = Number(process.env.SUPERVISOR_MAX_RETRIES || 3);
export const MAX_DELIVERY_VARIANCE = Number(process.env.MAX_DELIVERY_BUDGET_VARIANCE || 0.10);
export const MAX_ABSOLUTE_DELIVERY_FEE_NGN = Number(process.env.MAX_DELIVERY_FEE_NGN || 25000);

export interface SupervisorOrderRecord {
  orderId: string;
  merchantId: string;
  customerId: string;
  phoneNumberId?: string;
  state: OrderState;
  deliveryBudgetNgn: number | null;
  activeDispatchId: string | null;
}

export interface DeliveryQuote {
  provider: AllowedLogisticsProvider;
  quotedFeeNgn: number;
  etaMinutes: number;
  available: boolean;
  reason?: string;
}

export interface PaymentStatusResult {
  paid: boolean;
  status: 'confirmed' | 'pending' | 'soft_failed' | 'expired' | 'not_found';
  amountNgn?: number;
  providerRef?: string;
  softErrorCode?: string;
}

export interface IdempotencyClaim {
  claimed: boolean;
  priorStatus?: string;
  priorResponse?: Record<string, unknown> | null;
}

export interface SupervisorAttemptInput {
  orderId: string;
  merchantId: string;
  attemptKind: 'payment_retry' | 'dispatch_booking' | 'rider_fallback';
  attemptNumber: number;
  provider?: string;
  idempotencyKey?: string;
  status: 'started' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';
  errorCode?: string;
  errorMessage?: string;
  quotedFeeNgn?: number;
  metadata?: Record<string, unknown>;
}

export interface SupervisorBackend {
  loadOrder(orderId: string): Promise<SupervisorOrderRecord | null>;
  claimIdempotency(
    key: string,
    scope: string,
    orderId: string,
  ): Promise<IdempotencyClaim>;
  completeIdempotency(
    key: string,
    status: 'completed' | 'failed',
    responseJson: Record<string, unknown>,
  ): Promise<void>;
  countAttempts(
    orderId: string,
    attemptKind: SupervisorAttemptInput['attemptKind'],
  ): Promise<number>;
  recordAttempt(attempt: SupervisorAttemptInput): Promise<void>;
  transitionOrder(
    orderId: string,
    event: OrderEvent,
    actor: string,
    metadata?: Record<string, unknown>,
    outboxEventType?: string,
  ): Promise<{ previousState: OrderState; nextState: OrderState }>;
  checkPaymentStatus(order: SupervisorOrderRecord): Promise<PaymentStatusResult>;
  sendPaymentRetryLink(
    order: SupervisorOrderRecord,
    idempotencyKey: string,
  ): Promise<{ ok: boolean; paymentUrl?: string; reason?: string }>;
  extendInventoryHold(
    order: SupervisorOrderRecord,
    extraMinutes: number,
    idempotencyKey: string,
  ): Promise<{ ok: boolean; newExpiresAt?: number; reason?: string }>;
  getDeliveryQuotes(
    order: SupervisorOrderRecord,
    excludeProviders?: AllowedLogisticsProvider[],
  ): Promise<DeliveryQuote[]>;
  bookRider(
    order: SupervisorOrderRecord,
    provider: AllowedLogisticsProvider,
    quotedFeeNgn: number,
    idempotencyKey: string,
  ): Promise<{
    ok: boolean;
    dispatchId?: string;
    trackingUrl?: string;
    provider?: AllowedLogisticsProvider;
    costNgn?: number;
    reason?: string;
  }>;
  cancelDispatch(
    order: SupervisorOrderRecord,
    dispatchId: string,
    reason: string,
    idempotencyKey: string,
  ): Promise<{ ok: boolean; reason?: string }>;
  notifyUser(
    order: SupervisorOrderRecord,
    message: string,
    idempotencyKey: string,
  ): Promise<{ ok: boolean; reason?: string }>;
  alertOperator(payload: EscalationAlertPayload): Promise<void>;
}

export type SupervisorToolName =
  | 'checkPaymentStatus'
  | 'sendPaymentRetryLink'
  | 'extendInventoryHold'
  | 'getDeliveryQuotes'
  | 'bookRider'
  | 'cancelDispatch'
  | 'notifyUser'
  | 'escalateToNeedsReview';

/**
 * State-gated tool visibility enforced deterministically in TypeScript before every model step.
 */
export function getAllowedToolsForOrder(
  state: OrderState,
  activeDispatchId: string | null,
): SupervisorToolName[] {
  switch (state.status) {
    case 'awaiting_payment':
      return [
        'checkPaymentStatus',
        'sendPaymentRetryLink',
        'extendInventoryHold',
        'notifyUser',
        'escalateToNeedsReview',
      ];
    case 'payment_verified':
      return activeDispatchId
        ? ['cancelDispatch', 'notifyUser', 'escalateToNeedsReview']
        : ['getDeliveryQuotes', 'bookRider', 'notifyUser', 'escalateToNeedsReview'];
    case 'out_for_delivery':
      return ['cancelDispatch', 'notifyUser', 'escalateToNeedsReview'];
    case 'draft':
    case 'ready_for_pickup':
      return ['notifyUser', 'escalateToNeedsReview'];
    case 'needs_review':
    case 'delivered':
    case 'cancelled':
    case 'no_order':
      return [];
  }
}

export interface SupervisorToolContext {
  orderId: string;
  runId: string;
  triggerEvent: string;
  backend: SupervisorBackend;
  onEscalated?: (reason: string) => void;
  onResolved?: (summary: string) => void;
}

const BaseResultSchema = z.object({
  ok: z.boolean(),
  idempotentReplay: z.boolean().optional(),
  reason: z.string().optional(),
  escalatedToReview: z.boolean().optional(),
});

async function runEscalation(
  ctx: SupervisorToolContext,
  order: SupervisorOrderRecord,
  reason: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  if (
    order.state.status !== 'needs_review' &&
    order.state.status !== 'delivered' &&
    order.state.status !== 'cancelled' &&
    order.state.status !== 'no_order'
  ) {
    await ctx.backend.transitionOrder(
      order.orderId,
      { type: 'FLAGGED_FOR_REVIEW', reason },
      'order_exception_supervisor',
      { runId: ctx.runId, triggerEvent: ctx.triggerEvent, ...(metadata ?? {}) },
      'order.needs_review',
    );
  }

  await ctx.backend.alertOperator({
    orderId: order.orderId,
    merchantId: order.merchantId,
    customerId: order.customerId,
    reason,
    triggerEvent: ctx.triggerEvent,
    runId: ctx.runId,
    metadata,
  });

  ctx.onEscalated?.(reason);
}

/**
 * Executes an idempotent action wrapped in durable `idempotency_keys` tracking.
 */
async function withIdempotency<T extends Record<string, unknown>>(
  backend: SupervisorBackend,
  key: string,
  scope: string,
  orderId: string,
  work: () => Promise<T>,
): Promise<T & { idempotentReplay?: boolean }> {
  const claim = await backend.claimIdempotency(key, scope, orderId);
  if (!claim.claimed) {
    if (claim.priorResponse && typeof claim.priorResponse === 'object') {
      return {
        ...(claim.priorResponse as T),
        idempotentReplay: true,
      };
    }
    return {
      ok: claim.priorStatus === 'completed',
      idempotentReplay: true,
      reason: `Idempotent replay for key ${key} (prior status: ${claim.priorStatus ?? 'unknown'})`,
    } as unknown as T & { idempotentReplay?: boolean };
  }

  try {
    const out = await work();
    await backend.completeIdempotency(
      key,
      out.ok === false ? 'failed' : 'completed',
      out,
    );
    return out;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const failOut = { ok: false, reason } as unknown as T;
    await backend.completeIdempotency(key, 'failed', failOut).catch(() => {});
    return failOut;
  }
}

/**
 * Builds the narrow, schema-validated, state-gated toolset for the Order Exception Supervisor.
 */
export function createSupervisorTools(ctx: SupervisorToolContext) {
  return {
    checkPaymentStatus: tool({
      description:
        'Check latest gateway and ledger status for an order in awaiting_payment state. Never mutates balances.',
      inputSchema: z.object({
        orderId: z.string().min(1),
      }),
      outputSchema: BaseResultSchema.extend({
        paymentStatus: z
          .enum(['confirmed', 'pending', 'soft_failed', 'expired', 'not_found'])
          .optional(),
        amountNgn: z.number().optional(),
        providerRef: z.string().optional(),
        softErrorCode: z.string().optional(),
      }),
      execute: async ({ orderId }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order tool access denied' };
        }
        const order = await ctx.backend.loadOrder(orderId);
        if (!order) return { ok: false, reason: 'Order not found' };
        if (order.state.status !== 'awaiting_payment') {
          return {
            ok: false,
            reason: `State gate rejected checkPaymentStatus: current status is ${order.state.status}`,
          };
        }
        const status = await ctx.backend.checkPaymentStatus(order);
        return {
          ok: true,
          paymentStatus: status.status,
          amountNgn: status.amountNgn,
          providerRef: status.providerRef,
          softErrorCode: status.softErrorCode,
        };
      },
    }),

    sendPaymentRetryLink: tool({
      description:
        'Send a fresh idempotent payment retry link or virtual-account transfer reminder for an awaiting_payment order. Enforces max 3 retries circuit breaker.',
      inputSchema: z.object({
        orderId: z.string().min(1),
        reason: z.string().min(3).max(200),
        idempotencyKey: z.string().min(8).max(120),
      }),
      outputSchema: BaseResultSchema.extend({
        paymentUrl: z.string().optional(),
        attemptNumber: z.number().int().optional(),
      }),
      execute: async ({ orderId, reason, idempotencyKey }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order tool access denied' };
        }
        const order = await ctx.backend.loadOrder(orderId);
        if (!order) return { ok: false, reason: 'Order not found' };
        if (order.state.status !== 'awaiting_payment') {
          return {
            ok: false,
            reason: `State gate rejected sendPaymentRetryLink: current status is ${order.state.status}`,
          };
        }

        const existingAttempts = await ctx.backend.countAttempts(
          orderId,
          'payment_retry',
        );
        if (existingAttempts >= MAX_RETRIES_PER_KIND) {
          const escalationReason = `Payment retry circuit breaker tripped (${existingAttempts}/${MAX_RETRIES_PER_KIND} attempts): ${reason}`;
          await runEscalation(ctx, order, escalationReason, {
            existingAttempts,
            lastReason: reason,
          });
          return {
            ok: false,
            reason: escalationReason,
            escalatedToReview: true,
          };
        }

        return withIdempotency(
          ctx.backend,
          idempotencyKey,
          'payment_retry',
          orderId,
          async () => {
            const attemptNumber = existingAttempts + 1;
            const res = await ctx.backend.sendPaymentRetryLink(
              order,
              idempotencyKey,
            );
            await ctx.backend.recordAttempt({
              orderId,
              merchantId: order.merchantId,
              attemptKind: 'payment_retry',
              attemptNumber,
              provider: 'paystack',
              idempotencyKey,
              status: res.ok ? 'succeeded' : 'failed',
              errorMessage: res.reason,
              metadata: { reason, runId: ctx.runId },
            });
            if (res.ok) {
              ctx.onResolved?.(`Sent payment retry #${attemptNumber}`);
            }
            return {
              ok: res.ok,
              paymentUrl: res.paymentUrl,
              attemptNumber,
              reason: res.reason,
            };
          },
        );
      },
    }),

    extendInventoryHold: tool({
      description:
        'Extend the inventory & payment reservation window by 15 to 60 minutes for an awaiting_payment order.',
      inputSchema: z.object({
        orderId: z.string().min(1),
        extraMinutes: z.number().int().min(5).max(60),
        idempotencyKey: z.string().min(8).max(120),
      }),
      outputSchema: BaseResultSchema.extend({
        newExpiresAt: z.number().optional(),
      }),
      execute: async ({ orderId, extraMinutes, idempotencyKey }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order tool access denied' };
        }
        const order = await ctx.backend.loadOrder(orderId);
        if (!order) return { ok: false, reason: 'Order not found' };
        if (order.state.status !== 'awaiting_payment') {
          return {
            ok: false,
            reason: `State gate rejected extendInventoryHold: current status is ${order.state.status}`,
          };
        }

        return withIdempotency(
          ctx.backend,
          idempotencyKey,
          'extend_hold',
          orderId,
          async () => {
            const res = await ctx.backend.extendInventoryHold(
              order,
              extraMinutes,
              idempotencyKey,
            );
            return {
              ok: res.ok,
              newExpiresAt: res.newExpiresAt,
              reason: res.reason,
            };
          },
        );
      },
    }),

    getDeliveryQuotes: tool({
      description:
        'Query live quotes and ETA from approved logistics providers for a payment_verified order with no active dispatch.',
      inputSchema: z.object({
        orderId: z.string().min(1),
        excludeProviders: z
          .array(z.enum(ALLOWED_LOGISTICS_PROVIDERS))
          .optional(),
      }),
      outputSchema: BaseResultSchema.extend({
        quotes: z
          .array(
            z.object({
              provider: z.enum(ALLOWED_LOGISTICS_PROVIDERS),
              quotedFeeNgn: z.number(),
              etaMinutes: z.number(),
              available: z.boolean(),
              withinBudget: z.boolean(),
              reason: z.string().optional(),
            }),
          )
          .optional(),
        deliveryBudgetNgn: z.number().nullable().optional(),
      }),
      execute: async ({ orderId, excludeProviders }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order tool access denied' };
        }
        const order = await ctx.backend.loadOrder(orderId);
        if (!order) return { ok: false, reason: 'Order not found' };
        if (order.state.status !== 'payment_verified') {
          return {
            ok: false,
            reason: `State gate rejected getDeliveryQuotes: order status is ${order.state.status}`,
          };
        }
        if (order.activeDispatchId) {
          return {
            ok: false,
            reason: `Active dispatch ${order.activeDispatchId} already exists; cancel it before fetching re-dispatch quotes`,
          };
        }

        const rawQuotes = await ctx.backend.getDeliveryQuotes(
          order,
          excludeProviders,
        );
        const maxAllowedFee =
          order.deliveryBudgetNgn && order.deliveryBudgetNgn > 0
            ? order.deliveryBudgetNgn * (1 + MAX_DELIVERY_VARIANCE)
            : MAX_ABSOLUTE_DELIVERY_FEE_NGN;

        const quotes = rawQuotes.map((q) => ({
          ...q,
          withinBudget: q.available && q.quotedFeeNgn <= maxAllowedFee,
        }));

        return {
          ok: true,
          quotes,
          deliveryBudgetNgn: order.deliveryBudgetNgn,
        };
      },
    }),

    bookRider: tool({
      description:
        'Book an approved logistics courier for a payment_verified order with no active dispatch. Enforces allowlist, <=10% delivery budget variance, idempotency, and max 3 retry circuit breaker.',
      inputSchema: z.object({
        orderId: z.string().min(1),
        provider: z.enum(ALLOWED_LOGISTICS_PROVIDERS),
        quotedFeeNgn: z.number().positive(),
        idempotencyKey: z.string().min(8).max(120),
      }),
      outputSchema: BaseResultSchema.extend({
        dispatchId: z.string().optional(),
        trackingUrl: z.string().optional(),
        provider: z.enum(ALLOWED_LOGISTICS_PROVIDERS).optional(),
        costNgn: z.number().optional(),
      }),
      execute: async ({ orderId, provider, quotedFeeNgn, idempotencyKey }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order tool access denied' };
        }
        const order = await ctx.backend.loadOrder(orderId);
        if (!order) return { ok: false, reason: 'Order not found' };

        // State gate + single-active-dispatch invariant
        if (order.state.status !== 'payment_verified') {
          return {
            ok: false,
            reason: `State gate rejected bookRider: order status must be payment_verified (got ${order.state.status})`,
          };
        }
        if (order.activeDispatchId) {
          return {
            ok: false,
            reason: `Order already has active dispatch ${order.activeDispatchId}. Cancel existing dispatch first.`,
          };
        }

        // Circuit breaker: max 3 dispatch attempts per order
        const priorAttempts = await ctx.backend.countAttempts(
          orderId,
          'dispatch_booking',
        );
        if (priorAttempts >= MAX_RETRIES_PER_KIND) {
          const escalationReason = `Dispatch retry circuit breaker tripped (${priorAttempts}/${MAX_RETRIES_PER_KIND} attempts)`;
          await runEscalation(ctx, order, escalationReason, {
            priorAttempts,
            requestedProvider: provider,
          });
          return {
            ok: false,
            reason: escalationReason,
            escalatedToReview: true,
          };
        }

        // Hard limit: delivery budget variance <= 10%
        if (order.deliveryBudgetNgn && order.deliveryBudgetNgn > 0) {
          const maxAllowed = order.deliveryBudgetNgn * (1 + MAX_DELIVERY_VARIANCE);
          if (quotedFeeNgn > maxAllowed) {
            const variancePct = Math.round(
              ((quotedFeeNgn - order.deliveryBudgetNgn) / order.deliveryBudgetNgn) * 100,
            );
            const escalationReason = `Quoted fee ₦${quotedFeeNgn} exceeds delivery budget ₦${order.deliveryBudgetNgn} by ${variancePct}% (>10% cap)`;
            await ctx.backend.recordAttempt({
              orderId,
              merchantId: order.merchantId,
              attemptKind: 'dispatch_booking',
              attemptNumber: priorAttempts + 1,
              provider,
              status: 'failed',
              errorCode: 'budget_variance_exceeded',
              errorMessage: escalationReason,
              quotedFeeNgn,
            });
            await runEscalation(ctx, order, escalationReason, {
              provider,
              quotedFeeNgn,
              deliveryBudgetNgn: order.deliveryBudgetNgn,
            });
            return {
              ok: false,
              reason: escalationReason,
              escalatedToReview: true,
            };
          }
        } else if (quotedFeeNgn > MAX_ABSOLUTE_DELIVERY_FEE_NGN) {
          const escalationReason = `Quoted fee ₦${quotedFeeNgn} exceeds hard max fee cap ₦${MAX_ABSOLUTE_DELIVERY_FEE_NGN}`;
          await runEscalation(ctx, order, escalationReason, {
            provider,
            quotedFeeNgn,
          });
          return {
            ok: false,
            reason: escalationReason,
            escalatedToReview: true,
          };
        }

        return withIdempotency(
          ctx.backend,
          idempotencyKey,
          'book_rider',
          orderId,
          async () => {
            const attemptNumber = priorAttempts + 1;
            const res = await ctx.backend.bookRider(
              order,
              provider,
              quotedFeeNgn,
              idempotencyKey,
            );

            await ctx.backend.recordAttempt({
              orderId,
              merchantId: order.merchantId,
              attemptKind: 'dispatch_booking',
              attemptNumber,
              provider,
              idempotencyKey,
              status: res.ok ? 'succeeded' : 'failed',
              errorMessage: res.reason,
              quotedFeeNgn: res.costNgn ?? quotedFeeNgn,
              metadata: { dispatchId: res.dispatchId, trackingUrl: res.trackingUrl },
            });

            if (!res.ok || !res.trackingUrl) {
              return {
                ok: false,
                reason: res.reason || `Provider ${provider} failed to book rider`,
              };
            }

            await ctx.backend.transitionOrder(
              orderId,
              {
                type: 'RIDER_ASSIGNED',
                trackingUrl: res.trackingUrl,
                dispatchId: res.dispatchId,
                provider: res.provider ?? provider,
              },
              'order_exception_supervisor',
              { runId: ctx.runId, provider, quotedFeeNgn: res.costNgn ?? quotedFeeNgn },
            );

            ctx.onResolved?.(
              `Dispatched ${res.provider ?? provider} (${res.dispatchId ?? res.trackingUrl})`,
            );

            return {
              ok: true,
              dispatchId: res.dispatchId,
              trackingUrl: res.trackingUrl,
              provider: res.provider ?? provider,
              costNgn: res.costNgn ?? quotedFeeNgn,
            };
          },
        );
      },
    }),

    cancelDispatch: tool({
      description:
        'Cancel a stale or failing active rider assignment on an out_for_delivery order (or active dispatch) so a fallback provider can be booked.',
      inputSchema: z.object({
        orderId: z.string().min(1),
        dispatchId: z.string().min(1),
        reason: z.string().min(3).max(200),
        idempotencyKey: z.string().min(8).max(120),
      }),
      outputSchema: BaseResultSchema.extend({
        cancelledDispatchId: z.string().optional(),
      }),
      execute: async ({ orderId, dispatchId, reason, idempotencyKey }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order tool access denied' };
        }
        const order = await ctx.backend.loadOrder(orderId);
        if (!order) return { ok: false, reason: 'Order not found' };

        if (
          order.state.status !== 'out_for_delivery' &&
          !(order.state.status === 'payment_verified' && order.activeDispatchId)
        ) {
          return {
            ok: false,
            reason: `State gate rejected cancelDispatch: no cancellable dispatch in status ${order.state.status}`,
          };
        }

        return withIdempotency(
          ctx.backend,
          idempotencyKey,
          'cancel_dispatch',
          orderId,
          async () => {
            const res = await ctx.backend.cancelDispatch(
              order,
              dispatchId,
              reason,
              idempotencyKey,
            );
            if (!res.ok) {
              return { ok: false, reason: res.reason || 'Cancel dispatch failed' };
            }

            if (order.state.status === 'out_for_delivery') {
              await ctx.backend.transitionOrder(
                orderId,
                { type: 'RIDER_CANCELLED', reason, dispatchId },
                'order_exception_supervisor',
                { runId: ctx.runId, cancelledDispatchId: dispatchId },
              );
            }

            return { ok: true, cancelledDispatchId: dispatchId };
          },
        );
      },
    }),

    notifyUser: tool({
      description:
        'Send a concise transactional customer update via WhatsApp/preferred channel (e.g., retry link sent, rider reassigned).',
      inputSchema: z.object({
        orderId: z.string().min(1),
        message: z.string().min(5).max(500),
        idempotencyKey: z.string().min(8).max(120),
      }),
      outputSchema: BaseResultSchema,
      execute: async ({ orderId, message, idempotencyKey }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order tool access denied' };
        }
        const order = await ctx.backend.loadOrder(orderId);
        if (!order) return { ok: false, reason: 'Order not found' };

        return withIdempotency(
          ctx.backend,
          idempotencyKey,
          'notify_user',
          orderId,
          async () => ctx.backend.notifyUser(order, message, idempotencyKey),
        );
      },
    }),

    escalateToNeedsReview: tool({
      description:
        'Pause autonomous execution and escalate order to needs_review for human operator intervention with an alert.',
      inputSchema: z.object({
        orderId: z.string().min(1),
        reason: z.string().min(5).max(300),
      }),
      outputSchema: BaseResultSchema,
      execute: async ({ orderId, reason }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order tool access denied' };
        }
        const order = await ctx.backend.loadOrder(orderId);
        if (!order) return { ok: false, reason: 'Order not found' };
        await runEscalation(ctx, order, reason);
        return { ok: true, escalatedToReview: true, reason };
      },
    }),
  };
}

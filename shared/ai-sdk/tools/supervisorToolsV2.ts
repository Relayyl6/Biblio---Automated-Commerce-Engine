import { tool } from 'ai';
import { z } from 'zod';
import {
  ALLOWED_LOGISTICS_PROVIDERS_V2,
  evaluateWriteIntentPolicy,
  getDefaultPolicyConfig,
  WriteActionIntentSchema,
  type PolicyConfig,
  type PolicyOrderSnapshot,
  type PolicyVerdict,
  type WriteActionIntent,
} from '../policy/policyEngine.js';
import {
  minimizeAddressToZone,
  sanitizeUntrustedText,
} from '../security/promptSecurity.js';

export interface SupervisorReadPort {
  loadOrderSnapshot(orderId: string): Promise<{
    policySnapshot: PolicyOrderSnapshot;
    zoneLabel: string;
    itemCount: number;
    itemsSummary: Array<{ sku: string; quantity: number; unitPriceKobo: number }>;
  } | null>;
  checkPaymentStatus(orderId: string): Promise<{
    paid: boolean;
    gatewayStatus: 'confirmed' | 'pending' | 'soft_failed' | 'expired' | 'not_found';
    paidKobo?: number;
    softErrorCode?: string;
  }>;
  checkInventory(orderId: string): Promise<{
    allAvailable: boolean;
    shortages: Array<{ sku: string; requested: number; available: number }>;
  }>;
  getDeliveryQuotes(
    orderId: string,
    excludeProviders?: string[],
  ): Promise<
    Array<{
      provider: (typeof ALLOWED_LOGISTICS_PROVIDERS_V2)[number];
      quotedFeeKobo: number;
      etaMinutes: number;
      available: boolean;
      reason?: string;
    }>
  >;
}

export interface ProposedIntentRecord {
  intent: WriteActionIntent;
  verdict: PolicyVerdict;
  proposedAt: number;
}

export interface SupervisorToolsV2Context {
  orderId: string;
  readPort: SupervisorReadPort;
  policyConfig?: PolicyConfig;
  proposals: ProposedIntentRecord[];
}

export function createSupervisorToolsV2(ctx: SupervisorToolsV2Context) {
  const config = ctx.policyConfig ?? getDefaultPolicyConfig();

  return {
    getOrderSnapshot: tool({
      description:
        'Read PII-minimized order snapshot in canonical state and integer kobo amounts.',
      inputSchema: z.object({
        orderId: z.string().min(1),
      }),
      outputSchema: z.object({
        ok: z.boolean(),
        status: z.string().optional(),
        amountKobo: z.number().int().optional(),
        deliveryBudgetKobo: z.number().int().nullable().optional(),
        zoneLabel: z.string().optional(),
        activeDispatchId: z.string().nullable().optional(),
        attemptsByKind: z
          .object({
            payment_retry: z.number().int(),
            dispatch_booking: z.number().int(),
            rider_fallback: z.number().int(),
          })
          .optional(),
        reason: z.string().optional(),
      }),
      execute: async ({ orderId }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order read denied' };
        }
        const snap = await ctx.readPort.loadOrderSnapshot(orderId);
        if (!snap) return { ok: false, reason: 'Order not found' };
        return {
          ok: true,
          status: snap.policySnapshot.canonicalStatus,
          amountKobo: snap.policySnapshot.amountKobo,
          deliveryBudgetKobo: snap.policySnapshot.deliveryBudgetKobo,
          zoneLabel: minimizeAddressToZone(snap.zoneLabel),
          activeDispatchId: snap.policySnapshot.activeDispatchId,
          attemptsByKind: snap.policySnapshot.attemptsByKind,
        };
      },
    }),

    checkPaymentStatus: tool({
      description:
        'Read gateway/ledger payment status in kobo with sanitized error code. Zero side effects.',
      inputSchema: z.object({
        orderId: z.string().min(1),
      }),
      outputSchema: z.object({
        ok: z.boolean(),
        paid: z.boolean().optional(),
        gatewayStatus: z
          .enum(['confirmed', 'pending', 'soft_failed', 'expired', 'not_found'])
          .optional(),
        paidKobo: z.number().int().optional(),
        softErrorCode: z.string().optional(),
        reason: z.string().optional(),
      }),
      execute: async ({ orderId }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order read denied' };
        }
        const res = await ctx.readPort.checkPaymentStatus(orderId);
        return {
          ok: true,
          paid: res.paid,
          gatewayStatus: res.gatewayStatus,
          paidKobo: res.paidKobo,
          softErrorCode: res.softErrorCode
            ? sanitizeUntrustedText(res.softErrorCode, 120)
            : undefined,
        };
      },
    }),

    checkInventory: tool({
      description: 'Check current catalog stock availability for items in this order.',
      inputSchema: z.object({
        orderId: z.string().min(1),
      }),
      outputSchema: z.object({
        ok: z.boolean(),
        allAvailable: z.boolean().optional(),
        shortages: z
          .array(
            z.object({
              sku: z.string(),
              requested: z.number().int(),
              available: z.number().int(),
            }),
          )
          .optional(),
        reason: z.string().optional(),
      }),
      execute: async ({ orderId }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order read denied' };
        }
        const inv = await ctx.readPort.checkInventory(orderId);
        return {
          ok: true,
          allAvailable: inv.allAvailable,
          shortages: inv.shortages,
        };
      },
    }),

    getDeliveryQuotes: tool({
      description:
        'Fetch courier quotes (quotedFeeKobo & ETA) from allowlisted logistics providers. Zero side effects.',
      inputSchema: z.object({
        orderId: z.string().min(1),
        excludeProviders: z
          .array(z.enum(ALLOWED_LOGISTICS_PROVIDERS_V2))
          .optional(),
      }),
      outputSchema: z.object({
        ok: z.boolean(),
        deliveryBudgetKobo: z.number().int().nullable().optional(),
        quotes: z
          .array(
            z.object({
              provider: z.enum(ALLOWED_LOGISTICS_PROVIDERS_V2),
              quotedFeeKobo: z.number().int(),
              etaMinutes: z.number().int(),
              available: z.boolean(),
              withinBudget: z.boolean(),
              reason: z.string().optional(),
            }),
          )
          .optional(),
        reason: z.string().optional(),
      }),
      execute: async ({ orderId, excludeProviders }) => {
        if (orderId !== ctx.orderId) {
          return { ok: false, reason: 'Cross-order read denied' };
        }
        const snap = await ctx.readPort.loadOrderSnapshot(orderId);
        if (!snap) return { ok: false, reason: 'Order not found' };
        const ps = snap.policySnapshot;
        if (ps.canonicalStatus !== 'PAID' && ps.canonicalStatus !== 'DISPATCH_FAILED') {
          return {
            ok: false,
            reason: `Quotes unavailable in state ${ps.canonicalStatus}`,
          };
        }
        if (ps.activeDispatchId) {
          return {
            ok: false,
            reason: `Cancel active dispatch ${ps.activeDispatchId} before fetching fallback quotes`,
          };
        }

        const rawQuotes = await ctx.readPort.getDeliveryQuotes(orderId, excludeProviders);
        const budget = ps.deliveryBudgetKobo;
        const maxAllowed =
          budget && budget > 0
            ? Math.floor((budget * (10_000 + config.maxDeliveryVarianceBps)) / 10_000)
            : config.maxAbsoluteDeliveryFeeKobo;

        const quotes = rawQuotes.map((q) => ({
          ...q,
          withinBudget:
            q.available &&
            !ps.openCircuitProviders?.includes(q.provider) &&
            q.quotedFeeKobo <= maxAllowed,
          reason: q.reason ? sanitizeUntrustedText(q.reason, 100) : undefined,
        }));

        return {
          ok: true,
          deliveryBudgetKobo: budget,
          quotes,
        };
      },
    }),

    proposeActionIntent: tool({
      description:
        'Propose a state-changing action intent (validate -> separate durable execution). Never mutates money or dispatches directly inside this step.',
      inputSchema: WriteActionIntentSchema,
      outputSchema: z.object({
        ok: z.boolean(),
        accepted: z.boolean(),
        violationCode: z.string().optional(),
        shouldEscalate: z.boolean().optional(),
        reason: z.string().optional(),
      }),
      execute: async (intent) => {
        const snap = await ctx.readPort.loadOrderSnapshot(ctx.orderId);
        if (!snap) {
          return { ok: false, accepted: false, reason: 'Order not found' };
        }

        const verdict = evaluateWriteIntentPolicy(
          snap.policySnapshot,
          intent,
          config,
        );
        ctx.proposals.push({
          intent,
          verdict,
          proposedAt: Date.now(),
        });

        if (!verdict.allowed) {
          return {
            ok: false,
            accepted: false,
            violationCode: verdict.violationCode,
            shouldEscalate: verdict.shouldEscalate,
            reason: verdict.reason,
          };
        }

        return {
          ok: true,
          accepted: true,
          reason: `Policy accepted ${intent.action} (${intent.reasonCode}); queued for durable execution`,
        };
      },
    }),
  };
}

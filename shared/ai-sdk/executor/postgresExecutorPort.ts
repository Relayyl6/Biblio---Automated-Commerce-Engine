import { sql, jsonb } from '@ace/shared/clients';
import { koboIntToNgn, ngnBoundaryToKoboInt } from '@ace/shared/money.js';
import type { OrderState } from '@ace/shared/types';
import { getMerchantApiKey } from '@ace/shared/integrations/credentials.js';
import { applyOrderTransition } from '../../../ace-whatsapp/core/state-machine/src/applyOrderTransition.js';
import { toCanonicalOrderStatus } from '../../../ace-whatsapp/core/state-machine/src/canonicalStateMachine.js';
import { sendCustomerMessage } from '../../../ace-whatsapp/core/comms-router/src/outbound.js';
import { KwikAdapter } from '../../../ace-whatsapp/core/logistics-coordination/src/adapters/kwik.js';
import { SendboxAdapter } from '../../../ace-whatsapp/core/logistics-coordination/src/adapters/sendbox.js';
import { FezAdapter } from '../../../ace-whatsapp/core/logistics-coordination/src/adapters/fez.js';
import { bookRider as dispatchBookRider } from '../../../ace-whatsapp/core/logistics/src/dispatchService.js';
import { refundEscrow } from '../../../ace-whatsapp/core/payment-verification/src/escrowService.js';
import { recordSagaForwardStep } from '../../../ace-whatsapp/core/payment-verification/src/orderSaga.js';
import { executeWithProviderBreaker, listOpenCircuitProviders } from '../adapters/providerCircuitBreaker.js';
import { ALLOWED_LOGISTICS_PROVIDERS_V2, type PolicyOrderSnapshot } from '../policy/policyEngine.js';
import { sendNeedsReviewAlert } from '../telemetry.js';
import type { DurableActionExecutorPort } from './actionExecutor.js';
import type { SupervisorReadPort } from '../tools/supervisorToolsV2.js';

export function createPostgresReadAndExecutePorts(): {
  readPort: SupervisorReadPort;
  executorPort: DurableActionExecutorPort;
} {
  async function buildPolicySnapshot(orderId: string): Promise<{
    row: {
      id: string;
      merchant_id: string;
      customer_id: string;
      phone_number_id: string | null;
      state: OrderState;
      amount_kobo: string | number | null;
      delivery_budget_ngn: string | number | null;
      delivery_budget_kobo: string | number | null;
      active_dispatch_id: string | null;
    };
    policySnapshot: PolicyOrderSnapshot;
  } | null> {
    const rows = await sql<any[]>`
      SELECT o.id, o.merchant_id, o.customer_id, m.phone_number_id,
             o.state, o.amount_kobo, o.delivery_budget_ngn, o.delivery_budget_kobo,
             o.active_dispatch_id
      FROM orders o
      LEFT JOIN merchants m ON m.id = o.merchant_id
      WHERE o.id = ${orderId}::uuid
      LIMIT 1
    `;
    const r = rows[0];
    if (!r) return null;

    const [attemptRows, paidRows, dailyRows, openCircuits] = await Promise.all([
      sql<{ attempt_kind: string; cnt: string | number }[]>`
        SELECT attempt_kind, COUNT(*) AS cnt
        FROM order_attempts
        WHERE order_id = ${orderId}::uuid
        GROUP BY attempt_kind
      `,
      sql<{ paid_kobo: string | number }[]>`
        SELECT COALESCE(SUM(ROUND(amount * 100)), 0) AS paid_kobo
        FROM transactions
        WHERE order_id = ${orderId}::uuid AND status IN ('confirmed', 'overpaid')
      `,
      sql<{ total_writes: string | number; total_refunds_kobo: string | number }[]>`
        SELECT
          COUNT(*) AS total_writes,
          COALESCE(SUM(CASE WHEN scope = 'RECOMPUTE_FEE_OR_PARTIAL_REFUND' THEN COALESCE((response_json->>'refundKobo')::bigint, 0) ELSE 0 END), 0) AS total_refunds_kobo
        FROM idempotency_keys ik
        JOIN orders o ON o.id = ik.order_id
        WHERE o.merchant_id = ${r.merchant_id}::uuid
          AND ik.created_at >= date_trunc('day', NOW())
      `,
      listOpenCircuitProviders(ALLOWED_LOGISTICS_PROVIDERS_V2),
    ]);

    const attemptsByKind = { payment_retry: 0, dispatch_booking: 0, rider_fallback: 0 };
    for (const ar of attemptRows) {
      if (ar.attempt_kind === 'payment_retry') attemptsByKind.payment_retry = Number(ar.cnt);
      if (ar.attempt_kind === 'dispatch_booking') attemptsByKind.dispatch_booking = Number(ar.cnt);
      if (ar.attempt_kind === 'rider_fallback') attemptsByKind.rider_fallback = Number(ar.cnt);
    }

    const totalFromState = Number((r.state as any)?.total ?? (r.state as any)?.quotedTotal ?? 0);
    const amountKobo =
      r.amount_kobo !== null && r.amount_kobo !== undefined
        ? Number(r.amount_kobo)
        : totalFromState > 0
          ? ngnBoundaryToKoboInt(totalFromState)
          : 0;

    const deliveryBudgetKobo =
      r.delivery_budget_kobo !== null && r.delivery_budget_kobo !== undefined
        ? Number(r.delivery_budget_kobo)
        : r.delivery_budget_ngn !== null && r.delivery_budget_ngn !== undefined
          ? ngnBoundaryToKoboInt(Number(r.delivery_budget_ngn))
          : null;

    const canonicalStatus = toCanonicalOrderStatus(r.state?.status ?? 'PENDING', r.active_dispatch_id);
    const totalWriteActionsOnOrder =
      attemptsByKind.payment_retry + attemptsByKind.dispatch_booking + attemptsByKind.rider_fallback;

    return {
      row: r,
      policySnapshot: {
        orderId: r.id,
        canonicalStatus,
        amountKobo,
        deliveryBudgetKobo,
        verifiedPaidKobo: Number(paidRows[0]?.paid_kobo ?? 0),
        alreadyRefundedKobo: 0,
        activeDispatchId: r.active_dispatch_id ?? (r.state as any)?.dispatchId ?? null,
        attemptsByKind,
        totalWriteActionsOnOrder,
        dailyRefundedForMerchantKobo: Number(dailyRows[0]?.total_refunds_kobo ?? 0),
        dailyWriteActionsForMerchant: Number(dailyRows[0]?.total_writes ?? 0),
        openCircuitProviders: openCircuits,
      },
    };
  }

  const readPort: SupervisorReadPort = {
    async loadOrderSnapshot(orderId: string) {
      const built = await buildPolicySnapshot(orderId);
      if (!built) return null;
      const items = ((built.row.state as any)?.items || []) as any[];
      return {
        policySnapshot: built.policySnapshot,
        zoneLabel: String((built.row.state as any)?.deliveryAddress || 'Lagos'),
        itemCount: items.length,
        itemsSummary: items.map((it) => ({
          sku: String(it.sku || ''),
          quantity: Number(it.quantity || 1),
          unitPriceKobo: ngnBoundaryToKoboInt(Number(it.unitPrice || 0)),
        })),
      };
    },

    async checkPaymentStatus(orderId: string) {
      const rows = await sql<{ status: string; amount: number }[]>`
        SELECT status, amount FROM transactions
        WHERE order_id = ${orderId}::uuid
        ORDER BY created_at DESC LIMIT 1
      `;
      if (rows[0]?.status === 'confirmed' || rows[0]?.status === 'overpaid') {
        return {
          paid: true,
          gatewayStatus: 'confirmed',
          paidKobo: ngnBoundaryToKoboInt(Number(rows[0].amount)),
        };
      }
      const oRows = await sql<{ state: OrderState }[]>`
        SELECT state FROM orders WHERE id = ${orderId}::uuid LIMIT 1
      `;
      const st = oRows[0]?.state as any;
      if (st?.status === 'awaiting_payment' && st.expiresAt && st.expiresAt < Date.now()) {
        return { paid: false, gatewayStatus: 'expired' };
      }
      return { paid: false, gatewayStatus: rows[0] ? 'soft_failed' : 'pending' };
    },

    async checkInventory(orderId: string) {
      const oRows = await sql<{ merchant_id: string; state: OrderState }[]>`
        SELECT merchant_id, state FROM orders WHERE id = ${orderId}::uuid LIMIT 1
      `;
      const o = oRows[0];
      if (!o) return { allAvailable: false, shortages: [] };
      const items = ((o.state as any)?.items || []) as Array<{ sku: string; quantity: number }>;
      const shortages: Array<{ sku: string; requested: number; available: number }> = [];
      for (const item of items) {
        if (!item.sku) continue;
        const pRows = await sql<{ stock: number }[]>`
          SELECT COALESCE(stock, quantity, 0) AS stock FROM products
          WHERE merchant_id = ${o.merchant_id}::uuid AND sku = ${item.sku} LIMIT 1
        `;
        const available = Number(pRows[0]?.stock ?? 0);
        if (available < (item.quantity || 1)) {
          shortages.push({ sku: item.sku, requested: item.quantity || 1, available });
        }
      }
      return { allAvailable: shortages.length === 0, shortages };
    },

    async getDeliveryQuotes(orderId: string, excludeProviders: string[] = []) {
      const built = await buildPolicySnapshot(orderId);
      if (!built) return [];
      const budgetKobo = built.policySnapshot.deliveryBudgetKobo ?? 250_000;
      const baseTable: Array<{ provider: (typeof ALLOWED_LOGISTICS_PROVIDERS_V2)[number]; mult: number; eta: number }> = [
        { provider: 'fez', mult: 0.95, eta: 40 },
        { provider: 'sendbox', mult: 1.0, eta: 55 },
        { provider: 'kwik', mult: 1.03, eta: 30 },
        { provider: 'gokada', mult: 1.06, eta: 35 },
        { provider: 'max', mult: 1.08, eta: 45 },
      ];
      const excluded = new Set(excludeProviders);
      const quotes: Array<{
        provider: (typeof ALLOWED_LOGISTICS_PROVIDERS_V2)[number];
        quotedFeeKobo: number;
        etaMinutes: number;
        available: boolean;
        reason?: string;
      }> = [];
      for (const item of baseTable) {
        if (excluded.has(item.provider)) continue;
        const envKey =
          process.env[`${item.provider.toUpperCase()}_API_KEY`] ||
          (await getMerchantApiKey(built.row.merchant_id, item.provider === 'sendbox' ? 'sendstack' : item.provider));
        const configured = Boolean(envKey && !envKey.includes('your_'));
        quotes.push({
          provider: item.provider,
          quotedFeeKobo: Math.round(budgetKobo * item.mult),
          etaMinutes: item.eta,
          available: configured || process.env.LOGISTICS_ALLOW_SANDBOX === 'true',
          reason: configured ? undefined : 'provider_api_key_unconfigured',
        });
      }
      return quotes;
    },
  };

  const executorPort: DurableActionExecutorPort = {
    async loadPolicySnapshot(orderId: string) {
      const built = await buildPolicySnapshot(orderId);
      return built?.policySnapshot ?? null;
    },

    async claimAttemptIdempotency({ orderId, scope, attemptKey }) {
      const key = `${orderId}:${scope}:${attemptKey}`;
      const inserted = await sql<{ key: string }[]>`
        INSERT INTO idempotency_keys (key, scope, order_id, attempt_key, status)
        VALUES (${key}, ${scope}, ${orderId}::uuid, ${attemptKey}, 'pending')
        ON CONFLICT DO NOTHING
        RETURNING key
      `;
      if (inserted.length > 0) return { claimed: true };
      const existing = await sql<{ response_json: Record<string, unknown> | null }[]>`
        SELECT response_json FROM idempotency_keys
        WHERE order_id = ${orderId}::uuid AND scope = ${scope} AND attempt_key = ${attemptKey}
        LIMIT 1
      `;
      return { claimed: false, priorResponse: existing[0]?.response_json ?? null };
    },

    async completeAttemptIdempotency({ orderId, scope, attemptKey, status, response }) {
      await sql`
        UPDATE idempotency_keys
        SET status = ${status},
            response_json = ${jsonb(response)},
            updated_at = NOW()
        WHERE order_id = ${orderId}::uuid AND scope = ${scope} AND attempt_key = ${attemptKey}
      `;
    },

    async executeRetryPaymentLink(orderId: string, attemptKey: string, reasonCode: string) {
      const built = await buildPolicySnapshot(orderId);
      if (!built) return { ok: false, reason: 'Order not found' };
      const { row, policySnapshot } = built;

      let paymentUrl: string | undefined;
      const paystackKey = process.env.PAYSTACK_SECRET_KEY;
      if (!paystackKey || paystackKey.includes('your_')) {
        await sql`
          INSERT INTO order_attempts (order_id, merchant_id, attempt_kind, attempt_number, provider, status, error_code, error_message)
          VALUES (${orderId}::uuid, ${row.merchant_id}::uuid, 'payment_retry', ${policySnapshot.attemptsByKind.payment_retry + 1}, 'paystack', 'failed', 'paystack_unconfigured', 'PAYSTACK_SECRET_KEY is not configured')
          ON CONFLICT DO NOTHING
        `;
        return { ok: false, reason: 'paystack_unconfigured' };
      }

      try {
        paymentUrl = await executeWithProviderBreaker('paystack', async (signal) => {
          const email = `${row.customer_id.replace(/[^a-zA-Z0-9]/g, '')}@pay.biblio.ng`;
          const res = await fetch('https://api.paystack.co/transaction/initialize', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${paystackKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              email,
              amount: policySnapshot.amountKobo,
              currency: 'NGN',
              reference: `retry_${orderId.slice(0, 8)}_${attemptKey.slice(0, 10)}`,
              metadata: { orderId, attemptKey, reasonCode },
            }),
            signal,
          });
          if (!res.ok) throw new Error(`Paystack HTTP ${res.status}`);
          const data = (await res.json()) as any;
          return data?.data?.authorization_url as string | undefined;
        });
      } catch (err: any) {
        await sql`
          INSERT INTO order_attempts (order_id, merchant_id, attempt_kind, attempt_number, provider, status, error_code, error_message)
          VALUES (${orderId}::uuid, ${row.merchant_id}::uuid, 'payment_retry', ${policySnapshot.attemptsByKind.payment_retry + 1}, 'paystack', 'failed', ${reasonCode}, ${err?.message})
          ON CONFLICT DO NOTHING
        `;
        return { ok: false, reason: err?.message || 'Paystack retry initialize failed' };
      }

      await sql`
        INSERT INTO order_attempts (order_id, merchant_id, attempt_kind, attempt_number, provider, status, error_code)
        VALUES (${orderId}::uuid, ${row.merchant_id}::uuid, 'payment_retry', ${policySnapshot.attemptsByKind.payment_retry + 1}, 'paystack', 'succeeded', ${reasonCode})
        ON CONFLICT DO NOTHING
      `;

      if (row.phone_number_id) {
        const van = (row.state as any)?.virtualAccountNumber;
        await sendCustomerMessage(
          {
            toPhone: row.customer_id,
            text: `Your order #${orderId.slice(0, 8)} is still reserved. Please complete ₦${koboIntToNgn(policySnapshot.amountKobo).toLocaleString()}${van ? ` to VAN ${van}` : ''}${paymentUrl ? ` or via ${paymentUrl}` : ''}.`,
          },
          row.phone_number_id,
          row.merchant_id,
        );
      }
      return { ok: true, paymentUrl };
    },

    async executeExtendReservation(orderId: string, extraMinutes: number) {
      const oRows = await sql<{ state: OrderState }[]>`
        SELECT state FROM orders WHERE id = ${orderId}::uuid LIMIT 1
      `;
      const st = oRows[0]?.state;
      if (!st || st.status !== 'awaiting_payment') {
        return { ok: false, reason: `Cannot extend reservation from ${st?.status}` };
      }
      const newExpiresAt = Math.max(st.expiresAt, Date.now()) + extraMinutes * 60_000;
      await sql`
        UPDATE orders
        SET state = ${jsonb({ ...st, expiresAt: newExpiresAt } as any)},
            expires_at = ${new Date(newExpiresAt).toISOString()},
            updated_at = NOW()
        WHERE id = ${orderId}::uuid
      `;
      return { ok: true, newExpiresAt };
    },

    async executeBookRider(orderId: string, provider: string, quotedFeeKobo: number, attemptKey: string) {
      const built = await buildPolicySnapshot(orderId);
      if (!built) return { ok: false, reason: 'Order not found' };
      const { row, policySnapshot } = built;

      const pickupAddr = (row.state as any)?.pickupAddress || 'Merchant Store Location, Lagos';
      const dropoffAddr = (row.state as any)?.deliveryAddress || 'Lagos, Nigeria';
      const itemsDesc = (((row.state as any)?.items || []) as any[])
        .map((i) => `${i.quantity || 1}x ${i.name || i.sku}`)
        .join(', ') || 'Order Package';

      const payload = {
        orderId,
        merchantId: row.merchant_id,
        customerId: row.customer_id,
        customerPhone: row.customer_id,
        totalWeightKg: 1,
        itemsDescription: itemsDesc,
        declaredValue: koboIntToNgn(policySnapshot.amountKobo),
        pickupAddress: {
          street: pickupAddr,
          city: 'Lagos',
          state: 'Lagos',
          country: 'Nigeria',
          contactName: 'Merchant Store',
          contactPhone: row.customer_id,
        },
        dropoffAddress: {
          street: dropoffAddr,
          city: 'Lagos',
          state: 'Lagos',
          country: 'Nigeria',
          contactName: 'Customer',
          contactPhone: row.customer_id,
        },
      };

      try {
        const res = await executeWithProviderBreaker(provider, async () => {
          if (provider === 'kwik') return new KwikAdapter().dispatch(payload);
          if (provider === 'sendbox') return new SendboxAdapter().dispatch(payload);
          if (provider === 'fez') return new FezAdapter().dispatch(payload);
          const legacy = await dispatchBookRider(orderId, row.merchant_id, row.customer_id, {
            pickupAddress: pickupAddr,
            dropoffAddress: dropoffAddr,
            declaredValue: koboIntToNgn(policySnapshot.amountKobo),
          });
          return legacy.provider === 'manual_fallback'
            ? { success: false, provider: provider as any, error: 'Manual fallback unavailable' }
            : {
                success: true,
                provider: provider as any,
                trackingNumber: `${provider}_${attemptKey.slice(0, 8)}`,
                trackingUrl: legacy.trackingUrl,
                cost: koboIntToNgn(quotedFeeKobo),
              };
        });

        await sql`
          INSERT INTO order_attempts (
            order_id, merchant_id, attempt_kind, attempt_number, provider, status, error_message, quoted_fee_ngn
          ) VALUES (
            ${orderId}::uuid, ${row.merchant_id}::uuid, 'dispatch_booking', ${policySnapshot.attemptsByKind.dispatch_booking + 1},
            ${provider}, ${res.success ? 'succeeded' : 'failed'}, ${res.error ?? null}, ${koboIntToNgn(quotedFeeKobo)}
          )
          ON CONFLICT DO NOTHING
        `;

        if (!res.success || !res.trackingUrl) {
          return { ok: false, reason: res.error || `Booking failed for ${provider}` };
        }

        await applyOrderTransition({
          orderId,
          actor: 'durable_action_executor',
          event: {
            type: 'RIDER_ASSIGNED',
            trackingUrl: res.trackingUrl,
            dispatchId: res.trackingNumber,
            provider,
          },
          metadata: { attemptKey, quotedFeeKobo },
        });
        await recordSagaForwardStep(orderId, 'DISPATCH_RIDER', {
          provider,
          dispatchId: res.trackingNumber,
        }).catch(() => {});

        return { ok: true, dispatchId: res.trackingNumber, trackingUrl: res.trackingUrl };
      } catch (err: any) {
        return { ok: false, reason: err?.message || 'Courier adapter error' };
      }
    },

    async executeCancelDispatch(orderId: string, dispatchId: string, reason: string, attemptKey: string) {
      await sql`
        UPDATE shipments
        SET status = 'cancelled'::shipment_status,
            notes = COALESCE(notes, '') || ${` [Cancelled: ${reason}]`},
            updated_at = NOW()
        WHERE order_id = ${orderId}::uuid AND tracking_number = ${dispatchId}
      `.catch(() => {});
      await applyOrderTransition({
        orderId,
        actor: 'durable_action_executor',
        event: { type: 'RIDER_CANCELLED', reason, dispatchId },
        metadata: { attemptKey },
      });
      return { ok: true };
    },

    async executeRefundOrAdjust(orderId: string, refundKobo: number, reason: string, attemptKey: string) {
      const res = await refundEscrow(orderId, koboIntToNgn(refundKobo), `${reason} [${attemptKey}]`);
      return res.success
        ? { ok: true, refundRef: attemptKey }
        : { ok: false, reason: res.error || 'Refund failed' };
    },

    async executeNotifyCustomer(orderId: string, templateId: string) {
      const built = await buildPolicySnapshot(orderId);
      if (!built || !built.row.phone_number_id) {
        return { ok: false, reason: 'Merchant phone_number_id unavailable' };
      }
      const templates: Record<string, string> = {
        payment_retry_sent: `We sent a fresh payment option for your order #${orderId.slice(0, 8)} so your items stay reserved.`,
        hold_extended: `Good news — we extended the reservation window on your order #${orderId.slice(0, 8)}.`,
        rider_reassigned: `We assigned a new courier to complete delivery for order #${orderId.slice(0, 8)} safely.`,
        manual_review_notice: `Our team is reviewing your order #${orderId.slice(0, 8)} and will update you shortly.`,
      };
      await sendCustomerMessage(
        { toPhone: built.row.customer_id, text: templates[templateId] || templates.manual_review_notice },
        built.row.phone_number_id,
        built.row.merchant_id,
      );
      return { ok: true };
    },

    async executeEscalateNeedsReview(orderId: string, reason: string, traceId: string) {
      const built = await buildPolicySnapshot(orderId);
      if (!built) return { ok: false };
      if (
        built.row.state.status !== 'needs_review' &&
        built.row.state.status !== 'delivered' &&
        built.row.state.status !== 'cancelled'
      ) {
        await applyOrderTransition({
          orderId,
          actor: 'order_exception_supervisor',
          traceId,
          event: { type: 'FLAGGED_FOR_REVIEW', reason },
          outboxEventType: 'order.needs_review',
        });
      }
      await sendNeedsReviewAlert({
        orderId,
        merchantId: built.row.merchant_id,
        customerId: built.row.customer_id,
        reason,
        triggerEvent: 'supervisor_escalation',
        runId: traceId,
      });
      return { ok: true };
    },
  };

  return { readPort, executorPort };
}

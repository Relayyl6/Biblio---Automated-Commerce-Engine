import { sql, jsonb } from '@ace/shared/clients';
import type { OrderEvent, OrderState } from '@ace/shared/types';
import { getMerchantApiKey } from '@ace/shared/integrations/credentials.js';
import { applyOrderTransition } from '../../../ace-whatsapp/core/state-machine/src/applyOrderTransition.js';
import { sendCustomerMessage } from '../../../ace-whatsapp/core/comms-router/src/outbound.js';
import { bookRider as dispatchBookRider } from '../../../ace-whatsapp/core/logistics/src/dispatchService.js';
import { KwikAdapter } from '../../../ace-whatsapp/core/logistics-coordination/src/adapters/kwik.js';
import { SendboxAdapter } from '../../../ace-whatsapp/core/logistics-coordination/src/adapters/sendbox.js';
import { FezAdapter } from '../../../ace-whatsapp/core/logistics-coordination/src/adapters/fez.js';
import { sendNeedsReviewAlert } from '../telemetry.js';
import {
  ALLOWED_LOGISTICS_PROVIDERS,
  type AllowedLogisticsProvider,
  type DeliveryQuote,
  type IdempotencyClaim,
  type PaymentStatusResult,
  type SupervisorAttemptInput,
  type SupervisorBackend,
  type SupervisorOrderRecord,
} from './supervisorTools.js';

/**
 * Production Postgres + gateway adapter backend for OrderExceptionSupervisor.
 * Never exposes raw SQL or gateway keys to the LLM.
 */
export function createPostgresSupervisorBackend(): SupervisorBackend {
  return {
    async loadOrder(orderId: string): Promise<SupervisorOrderRecord | null> {
      const rows = await sql<{
        id: string;
        merchant_id: string;
        customer_id: string;
        phone_number_id: string | null;
        state: OrderState;
        delivery_budget_ngn: string | number | null;
        active_dispatch_id: string | null;
      }[]>`
        SELECT o.id, o.merchant_id, o.customer_id, m.phone_number_id,
               o.state, o.delivery_budget_ngn, o.active_dispatch_id
        FROM orders o
        LEFT JOIN merchants m ON m.id = o.merchant_id
        WHERE o.id = ${orderId}::uuid
        LIMIT 1
      `;
      const r = rows[0];
      if (!r) return null;
      return {
        orderId: r.id,
        merchantId: r.merchant_id,
        customerId: r.customer_id,
        phoneNumberId: r.phone_number_id ?? undefined,
        state: r.state,
        deliveryBudgetNgn:
          r.delivery_budget_ngn !== null && r.delivery_budget_ngn !== undefined
            ? Number(r.delivery_budget_ngn)
            : null,
        activeDispatchId: r.active_dispatch_id ?? (r.state as any).dispatchId ?? null,
      };
    },

    async claimIdempotency(
      key: string,
      scope: string,
      orderId: string,
    ): Promise<IdempotencyClaim> {
      const inserted = await sql<{ key: string }[]>`
        INSERT INTO idempotency_keys (key, scope, order_id, status)
        VALUES (${key}, ${scope}, ${orderId}::uuid, 'pending')
        ON CONFLICT (key) DO NOTHING
        RETURNING key
      `;
      if (inserted.length > 0) {
        return { claimed: true };
      }
      const existing = await sql<{
        status: string;
        response_json: Record<string, unknown> | null;
      }[]>`
        SELECT status, response_json
        FROM idempotency_keys
        WHERE key = ${key}
        LIMIT 1
      `;
      return {
        claimed: false,
        priorStatus: existing[0]?.status,
        priorResponse: existing[0]?.response_json ?? null,
      };
    },

    async completeIdempotency(
      key: string,
      status: 'completed' | 'failed',
      responseJson: Record<string, unknown>,
    ): Promise<void> {
      await sql`
        UPDATE idempotency_keys
        SET status = ${status},
            response_json = ${jsonb(responseJson)},
            updated_at = NOW()
        WHERE key = ${key}
      `;
    },

    async countAttempts(
      orderId: string,
      attemptKind: SupervisorAttemptInput['attemptKind'],
    ): Promise<number> {
      const rows = await sql<{ count: string | number }[]>`
        SELECT COUNT(*) AS count
        FROM order_attempts
        WHERE order_id = ${orderId}::uuid
          AND attempt_kind = ${attemptKind}
      `;
      return Number(rows[0]?.count ?? 0);
    },

    async recordAttempt(attempt: SupervisorAttemptInput): Promise<void> {
      await sql`
        INSERT INTO order_attempts (
          order_id, merchant_id, attempt_kind, attempt_number, provider,
          idempotency_key, status, error_code, error_message, quoted_fee_ngn, metadata
        ) VALUES (
          ${attempt.orderId}::uuid,
          ${attempt.merchantId}::uuid,
          ${attempt.attemptKind},
          ${attempt.attemptNumber},
          ${attempt.provider ?? null},
          ${attempt.idempotencyKey ?? null},
          ${attempt.status},
          ${attempt.errorCode ?? null},
          ${attempt.errorMessage ?? null},
          ${attempt.quotedFeeNgn ?? null},
          ${jsonb(attempt.metadata ?? {})}
        )
        ON CONFLICT (order_id, attempt_kind, attempt_number) DO UPDATE SET
          status = EXCLUDED.status,
          error_code = EXCLUDED.error_code,
          error_message = EXCLUDED.error_message,
          metadata = EXCLUDED.metadata
      `;
    },

    async transitionOrder(
      orderId: string,
      event: OrderEvent,
      actor: string,
      metadata?: Record<string, unknown>,
      outboxEventType?: string,
    ) {
      const res = await applyOrderTransition({
        orderId,
        event,
        actor,
        metadata,
        outboxEventType,
      });
      return {
        previousState: res.previousState,
        nextState: res.nextState,
      };
    },

    async checkPaymentStatus(
      order: SupervisorOrderRecord,
    ): Promise<PaymentStatusResult> {
      const txRows = await sql<{
        status: string;
        amount: string | number;
        provider_ref: string;
      }[]>`
        SELECT status, amount, provider_ref
        FROM transactions
        WHERE order_id = ${order.orderId}::uuid
        ORDER BY created_at DESC
        LIMIT 1
      `;
      if (txRows[0]?.status === 'confirmed' || txRows[0]?.status === 'overpaid') {
        return {
          paid: true,
          status: 'confirmed',
          amountNgn: Number(txRows[0].amount),
          providerRef: txRows[0].provider_ref,
        };
      }
      if (order.state.status === 'awaiting_payment' && order.state.expiresAt < Date.now()) {
        return { paid: false, status: 'expired' };
      }
      return {
        paid: false,
        status: 'pending',
        providerRef: txRows[0]?.provider_ref,
      };
    },

    async sendPaymentRetryLink(
      order: SupervisorOrderRecord,
      idempotencyKey: string,
    ) {
      if (order.state.status !== 'awaiting_payment') {
        return { ok: false, reason: `Order not awaiting_payment (${order.state.status})` };
      }

      let paymentUrl: string | undefined;
      const paystackKey = process.env.PAYSTACK_SECRET_KEY;
      if (paystackKey && !paystackKey.includes('your_')) {
        try {
          const email = `${order.customerId.replace(/[^a-zA-Z0-9]/g, '')}@pay.biblio.ng`;
          const res = await fetch('https://api.paystack.co/transaction/initialize', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${paystackKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              email,
              amount: Math.round(order.state.total * 100),
              reference: `retry_${order.orderId.slice(0, 8)}_${idempotencyKey.slice(-8)}`,
              metadata: {
                orderId: order.orderId,
                virtualAccountNumber: order.state.virtualAccountNumber,
              },
            }),
            signal: AbortSignal.timeout(8000),
          });
          if (res.ok) {
            const data = (await res.json()) as any;
            paymentUrl = data?.data?.authorization_url;
          }
        } catch {
          // Fall back cleanly to VAN transfer instructions below
        }
      }

      if (order.phoneNumberId) {
        const vanText = order.state.virtualAccountNumber
          ? `transfer ₦${order.state.total.toLocaleString()} to account ${order.state.virtualAccountNumber}`
          : `complete your payment of ₦${order.state.total.toLocaleString()}`;
        const linkPart = paymentUrl ? ` or pay via link: ${paymentUrl}` : '';
        await sendCustomerMessage(
          {
            toPhone: order.customerId,
            text: `Your order #${order.orderId.slice(0, 8)} is still reserved. Please ${vanText}${linkPart}.`,
          },
          order.phoneNumberId,
          order.merchantId,
        );
      }

      return { ok: true, paymentUrl };
    },

    async extendInventoryHold(
      order: SupervisorOrderRecord,
      extraMinutes: number,
    ) {
      if (order.state.status !== 'awaiting_payment') {
        return { ok: false, reason: 'Order is not in awaiting_payment state' };
      }
      const newExpiresAt = Math.max(order.state.expiresAt, Date.now()) + extraMinutes * 60_000;
      const updatedState: OrderState = {
        ...order.state,
        expiresAt: newExpiresAt,
      };
      await sql`
        UPDATE orders
        SET state = ${jsonb(updatedState as unknown as Record<string, unknown>)},
            expires_at = ${new Date(newExpiresAt).toISOString()},
            updated_at = NOW()
        WHERE id = ${order.orderId}::uuid
          AND (state->>'status') = 'awaiting_payment'
      `;
      return { ok: true, newExpiresAt };
    },

    async getDeliveryQuotes(
      order: SupervisorOrderRecord,
      excludeProviders: AllowedLogisticsProvider[] = [],
    ): Promise<DeliveryQuote[]> {
      const budget =
        order.deliveryBudgetNgn && order.deliveryBudgetNgn > 0
          ? order.deliveryBudgetNgn
          : 2500;
      const candidates: Array<{
        provider: AllowedLogisticsProvider;
        defaultFee: number;
        etaMinutes: number;
      }> = [
        { provider: 'fez', defaultFee: Math.round(budget * 0.95), etaMinutes: 45 },
        { provider: 'sendbox', defaultFee: Math.round(budget * 1.0), etaMinutes: 55 },
        { provider: 'kwik', defaultFee: Math.round(budget * 1.02), etaMinutes: 35 },
        { provider: 'gokada', defaultFee: Math.round(budget * 1.05), etaMinutes: 40 },
        { provider: 'max', defaultFee: Math.round(budget * 1.08), etaMinutes: 50 },
      ];

      const excluded = new Set(excludeProviders);
      const quotes: DeliveryQuote[] = [];
      for (const c of candidates) {
        if (excluded.has(c.provider) || !ALLOWED_LOGISTICS_PROVIDERS.includes(c.provider)) {
          continue;
        }
        const envKey =
          process.env[`${c.provider.toUpperCase()}_API_KEY`] ||
          (await getMerchantApiKey(order.merchantId, c.provider === 'sendbox' ? 'sendstack' : c.provider));
        const configured = Boolean(envKey && !envKey.includes('your_'));
        quotes.push({
          provider: c.provider,
          quotedFeeNgn: c.defaultFee,
          etaMinutes: c.etaMinutes,
          available: configured || process.env.LOGISTICS_ALLOW_SANDBOX === 'true',
          reason: configured ? undefined : 'provider_api_key_unconfigured',
        });
      }
      return quotes;
    },

    async bookRider(
      order: SupervisorOrderRecord,
      provider: AllowedLogisticsProvider,
      quotedFeeNgn: number,
      idempotencyKey: string,
    ) {
      const pickupAddr =
        (order.state as any).pickupAddress || 'Merchant Store Location, Lagos';
      const dropoffAddr =
        (order.state as any).deliveryAddress || 'Lagos, Nigeria';

      const itemsList = ((order.state as any).items || []) as Array<{ name?: string; sku?: string; quantity?: number }>;
      const itemsDescription =
        itemsList.map((i) => `${i.quantity || 1}x ${i.name || i.sku || 'Item'}`).join(', ') ||
        'Order Package';

      const payload = {
        orderId: order.orderId,
        merchantId: order.merchantId,
        customerId: order.customerId,
        customerPhone: order.customerId,
        totalWeightKg: 1,
        itemsDescription,
        declaredValue: Number((order.state as any).total || 5000),
        pickupAddress: {
          street: pickupAddr,
          city: 'Lagos',
          state: 'Lagos',
          country: 'Nigeria',
          contactName: 'Merchant Store',
          contactPhone: order.customerId,
        },
        dropoffAddress: {
          street: dropoffAddr,
          city: 'Lagos',
          state: 'Lagos',
          country: 'Nigeria',
          contactName: 'Customer',
          contactPhone: order.customerId,
        },
      };

      if (provider === 'kwik') {
        const res = await new KwikAdapter().dispatch(payload);
        return res.success
          ? {
              ok: true,
              dispatchId: res.trackingNumber,
              trackingUrl: res.trackingUrl,
              provider: 'kwik',
              costNgn: res.cost ?? quotedFeeNgn,
            }
          : { ok: false, reason: res.error };
      }

      if (provider === 'sendbox') {
        const res = await new SendboxAdapter().dispatch(payload);
        return res.success
          ? {
              ok: true,
              dispatchId: res.trackingNumber,
              trackingUrl: res.trackingUrl,
              provider: 'sendbox',
              costNgn: res.cost ?? quotedFeeNgn,
            }
          : { ok: false, reason: res.error };
      }

      if (provider === 'fez') {
        const res = await new FezAdapter().dispatch(payload);
        return res.success
          ? {
              ok: true,
              dispatchId: res.trackingNumber,
              trackingUrl: res.trackingUrl,
              provider: 'fez',
              costNgn: res.cost ?? quotedFeeNgn,
            }
          : { ok: false, reason: res.error };
      }

      const booked = await dispatchBookRider(
        order.orderId,
        order.merchantId,
        order.customerId,
        {
          pickupAddress: pickupAddr,
          dropoffAddress: dropoffAddr,
          declaredValue: (order.state as any).total,
        },
      );
      if (booked.provider === 'manual_fallback') {
        return {
          ok: false,
          reason: `Courier ${provider} unavailable (${booked.trackingUrl}); manual dispatch required`,
        };
      }
      return {
        ok: true,
        dispatchId: `${provider}_${idempotencyKey.slice(-8)}`,
        trackingUrl: booked.trackingUrl,
        provider: (booked.provider as AllowedLogisticsProvider) || provider,
        costNgn: quotedFeeNgn,
      };
    },

    async cancelDispatch(
      order: SupervisorOrderRecord,
      dispatchId: string,
      reason: string,
    ) {
      await sql`
        UPDATE shipments
        SET status = 'cancelled'::shipment_status,
            notes = COALESCE(notes, '') || ${` [Cancelled: ${reason}]`},
            updated_at = NOW()
        WHERE order_id = ${order.orderId}::uuid
          AND tracking_number = ${dispatchId}
      `.catch(() => {});
      return { ok: true };
    },

    async notifyUser(order: SupervisorOrderRecord, message: string) {
      if (!order.phoneNumberId) {
        return { ok: false, reason: 'Merchant has no phone_number_id configured for WhatsApp reply' };
      }
      await sendCustomerMessage(
        { toPhone: order.customerId, text: message },
        order.phoneNumberId,
        order.merchantId,
      );
      return { ok: true };
    },

    async alertOperator(payload) {
      await sendNeedsReviewAlert(payload);
    },
  };
}

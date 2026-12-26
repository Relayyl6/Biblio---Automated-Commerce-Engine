import crypto from 'node:crypto';
import fastify, { FastifyInstance } from 'fastify';
import rawBody from 'fastify-raw-body';
import { createQueue, type QueueLike } from '@ace/shared/pgQueue.js';
import { DispatchRouter } from './router.js';
import { notifyCustomerOfDelivery } from './notifier.js';
import { sql, jsonb } from '@ace/shared/clients';
import { logger } from '@ace/shared/logger.js';
import { applyOrderTransition } from '../../state-machine/src/applyOrderTransition.js';
import { markEscrowDelivered } from '../../payment-verification/src/escrowService.js';
import { storeRawWebhookInbox, markWebhookInboxStatus } from '../../payment-verification/src/webhookInbox.js';

const router = new DispatchRouter();
let logisticsWebhookQueue: QueueLike | null = null;
function getLogisticsQueue(): QueueLike {
  if (!logisticsWebhookQueue) {
    logisticsWebhookQueue = createQueue('logistics-webhooks');
  }
  return logisticsWebhookQueue;
}

export function buildLogisticsWebhook(): FastifyInstance {
  const app = fastify({ logger: true });
  app.register(rawBody, { global: false, runFirst: true });

  app.post('/webhooks/logistics/:provider', { config: { rawBody: true } }, async (request, reply) => {
    const { provider } = request.params as { provider: 'kwik' | 'sendbox' | 'fez' };
    const payload = request.body;

    const adapter = router.getProvider(provider);
    if (!adapter) {
      return reply.status(400).send({ error: 'Unknown logistics provider' });
    }

    const rawBytes = (request.rawBody as Buffer) || Buffer.from(JSON.stringify(payload ?? {}));
    const rawStr = rawBytes.toString('utf8');
    const signature = (request.headers['x-webhook-signature'] ||
      request.headers['x-signature'] ||
      '') as string;

    // Verify HMAC against raw wire bytes BEFORE parsing/processing
    const signatureValid = adapter.verifyWebhook(signature, rawBytes);
    const update = adapter.parseWebhook(payload);
    const eventId =
      update?.trackingNumber
        ? `${update.trackingNumber}:${update.status}`
        : crypto.createHash('sha256').update(rawStr).digest('hex');

    const inbox = await storeRawWebhookInbox({
      provider: `logistics:${provider}`,
      providerEventId: eventId,
      signatureValid,
      rawBody: rawStr,
      headers: { 'x-webhook-signature': signature ? '[present]' : '[missing]' },
    }).catch(() => ({ inserted: true, duplicate: false, inboxId: null }));

    if (!signatureValid) {
      request.log.warn({ provider }, 'Invalid logistics webhook signature');
      return reply.status(401).send({ error: 'Invalid signature' });
    }

    if (inbox.duplicate) {
      return reply.status(200).send({ received: true, duplicate: true });
    }

    if (!update) {
      await markWebhookInboxStatus(inbox.inboxId, 'processed');
      return reply.status(200).send({ message: 'Irrelevant webhook event, ignored.' });
    }

    // Ack 200 immediately; enqueue or execute idempotently
    try {
      await getLogisticsQueue().add(
        'process-logistics-webhook',
        { provider, update, inboxId: inbox.inboxId },
        { jobId: `wh_${provider}_${eventId}`, removeOnComplete: true, attempts: 3 },
      );
      return reply.status(200).send({ received: true, queued: true });
    } catch {
      // If Redis is unavailable, fall back cleanly to inline idempotent handler
      await processLogisticsUpdate(provider, update, inbox.inboxId);
      return reply.status(200).send({ received: true });
    }
  });

  return app;
}

export async function processLogisticsUpdate(
  provider: string,
  update: NonNullable<ReturnType<ReturnType<DispatchRouter['getProvider']>['parseWebhook']>>,
  inboxId: string | null,
): Promise<void> {
  const idemKey = `webhook:logistics:${provider}:${update.trackingNumber}:${update.status}`;
  const insertedIdem = await sql<{ key: string }[]>`
    INSERT INTO idempotency_keys (key, scope, status, response_json)
    VALUES (${idemKey}, 'logistics_webhook', 'pending', ${jsonb({ provider, status: update.status })})
    ON CONFLICT (key) DO UPDATE
      SET status = 'pending', updated_at = NOW()
      WHERE idempotency_keys.status = 'failed'
    RETURNING key
  `;
  if (insertedIdem.length === 0) {
    await markWebhookInboxStatus(inboxId, 'processed');
    return;
  }

  const orderRows = await sql<{ merchant_id: string; customer_id: string; order_id: string; status_text: string }[]>`
    SELECT o.merchant_id, o.customer_id, o.id AS order_id, o.state->>'status' AS status_text
    FROM orders o
    LEFT JOIN shipments s ON s.order_id = o.id AND s.tracking_number = ${update.trackingNumber}
    WHERE o.active_dispatch_id = ${update.trackingNumber}
       OR o.state->>'dispatchId' = ${update.trackingNumber}
       OR s.order_id IS NOT NULL
    LIMIT 1
  `;

  if (orderRows.length === 0) {
    logger.warn(`[logistics-webhook] No order found for tracking number: ${update.trackingNumber}`);
    await sql`UPDATE idempotency_keys SET status = 'completed', updated_at = NOW() WHERE key = ${idemKey}`;
    await markWebhookInboxStatus(inboxId, 'processed');
    return;
  }

  const { merchant_id, customer_id, order_id, status_text } = orderRows[0];
  try {
    if (update.status === 'delivered' && ['out_for_delivery', 'rider_assigned', 'shipped'].includes(status_text)) {
      await applyOrderTransition({
        orderId: order_id,
        actor: `logistics_webhook:${provider}`,
        event: { type: 'DELIVERY_CONFIRMED' },
        metadata: { trackingNumber: update.trackingNumber, provider },
      });
      await markEscrowDelivered(order_id);
      await notifyCustomerOfDelivery(merchant_id, customer_id, update.trackingNumber);
    } else if (update.status === 'failed' && ['out_for_delivery', 'rider_assigned'].includes(status_text)) {
      await applyOrderTransition({
        orderId: order_id,
        actor: `logistics_webhook:${provider}`,
        event: {
          type: 'RIDER_CANCELLED',
          reason: `provider_${provider}_cancelled_or_failed`,
          dispatchId: update.trackingNumber,
        },
        metadata: { trackingNumber: update.trackingNumber, provider },
        outboxEventType: 'dispatch.rider_cancelled',
      });
    }
    await sql`
      UPDATE idempotency_keys
      SET order_id = ${order_id}::uuid, status = 'completed', updated_at = NOW()
      WHERE key = ${idemKey}
    `;
    await markWebhookInboxStatus(inboxId, 'processed');
  } catch (err: any) {
    await sql`
      UPDATE idempotency_keys
      SET order_id = ${order_id}::uuid, status = 'failed', response_json = ${jsonb({ error: err?.message })}, updated_at = NOW()
      WHERE key = ${idemKey}
    `;
    await markWebhookInboxStatus(inboxId, 'dead_letter', err?.message);
    throw err;
  }
}

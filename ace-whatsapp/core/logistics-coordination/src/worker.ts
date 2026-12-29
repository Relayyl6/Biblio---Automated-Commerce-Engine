import { createWorker } from "@ace/shared/pgQueue.js";
import { sql } from "@ace/shared/clients.js";
import { DispatchRouter } from "./router.js";
import { logger } from "@ace/shared/logger.js";
import type { OrderPayload } from "./types.js";
import { applyOrderTransition } from "../../state-machine/src/applyOrderTransition.js";
import { scheduleRiderTimeoutCheck } from "../../event-orchestrator/src/flows/orderExceptionFlow.js";

export async function handleDispatchOrderJob(payload: any) {
  const router = new DispatchRouter();
  logger.log(`[LogisticsWorker] Received dispatch request for Order ${payload.orderId}`);
  
  // Hydrate order details if missing
  let fullPayload: OrderPayload = payload;
  if (!payload.pickupAddress || !payload.dropoffAddress) {
    const orderRows = await sql`SELECT * FROM orders WHERE id = ${payload.orderId}::uuid`.catch(() => []);
    const o = orderRows[0];
    const merchantRows = await sql`SELECT contact_phone, physical_address FROM merchants WHERE id = ${payload.merchantId}::uuid LIMIT 1`.catch(() => []);
    const m = merchantRows[0];
    const customerPhone = payload.customerPhone || o?.state?.customerPhone || o?.customer_phone || '';
    if (!customerPhone) {
      throw new Error(`Missing customer phone number for Order ${payload.orderId}`);
    }
    const pickupStreet = m?.physical_address?.street || m?.physical_address?.address || '';
    if (!pickupStreet && !payload.pickupAddress) {
      throw new Error(`Missing merchant pickup address for Merchant ${payload.merchantId}`);
    }
    fullPayload = {
      orderId: payload.orderId,
      merchantId: payload.merchantId,
      customerId: payload.customerId || o?.customer_id || customerPhone,
      customerPhone,
      totalWeightKg: payload.totalWeightKg || 1,
      itemsDescription: payload.itemsDescription || 'Order Package',
      declaredValue: payload.declaredValue || Number(o?.total_amount || 0),
      pickupAddress: payload.pickupAddress || {
        street: pickupStreet,
        city: m?.physical_address?.city || 'Lagos',
        state: m?.physical_address?.state || 'Lagos',
        country: 'Nigeria',
        contactName: 'Merchant Store',
        contactPhone: m?.contact_phone || ''
      },
      dropoffAddress: payload.dropoffAddress || {
        street: o?.state?.shipping?.destination?.street || o?.delivery_address || o?.pickup_address || '',
        city: 'Lagos',
        state: 'Lagos',
        country: 'Nigeria',
        contactName: 'Customer',
        contactPhone: customerPhone
      }
    };
  }

  const result = await router.autoDispatch(fullPayload);

  if (result.success && result.trackingNumber) {
    try {
      await applyOrderTransition({
        orderId: payload.orderId,
        actor: "logistics_worker",
        event: {
          type: "RIDER_ASSIGNED",
          trackingUrl: result.trackingUrl || "",
          dispatchId: result.trackingNumber,
          provider: result.provider,
        },
        metadata: { provider: result.provider, cost: result.cost },
      });
      await scheduleRiderTimeoutCheck(payload.orderId, payload.merchantId, result.trackingNumber).catch(() => {});
    } catch (err) {
      logger.error('Failed to transition order state on dispatch', { err, orderId: payload.orderId });
    }
    logger.log(`[LogisticsWorker] Order ${payload.orderId} dispatched via ${result.provider} (Tracking: ${result.trackingNumber})`);
    
    // Push notification outbox event for customer tracking
    const trackingMsg = `🏍️ Great news! Your order has been dispatched via ${result.provider.toUpperCase()}.\nTrack your rider here: ${result.trackingUrl || result.trackingNumber}`;
    await sql`
      INSERT INTO outbox_events (event_type, payload) 
      VALUES ('whatsapp_outbound', ${JSON.stringify({ 
        merchantId: payload.merchantId, 
        customerId: fullPayload.customerPhone || "unknown", 
        text: trackingMsg 
      })}::jsonb)
    `.catch(err => {
      logger.error('Failed to insert outbound tracking event', { err, orderId: payload.orderId });
    });
  } else {
    logger.error(`[LogisticsWorker] Auto-dispatch failed for ${payload.orderId}: ${result.error}`);
    await sql`
      INSERT INTO outbox_events (event_type, payload)
      VALUES ('dispatch.failed', ${JSON.stringify({
        orderId: payload.orderId,
        merchantId: payload.merchantId,
        customerId: fullPayload.customerPhone || "unknown",
        error: result.error || "auto_dispatch_failed",
        timestamp: Date.now(),
      })}::jsonb)
    `.catch(err => {
      logger.error('Failed to emit dispatch.failed outbox event', { err, orderId: payload.orderId });
    });
  }
  return result;
}

export async function setupLogisticsWorker() {
  const worker = createWorker("logistics-dispatch", async (job) => {
    if (job.name === "dispatch_order" || job.name === "dispatch_rider_requested") {
      await handleDispatchOrderJob(job.data);
    }
  });

  worker.on("failed", (job, err) => logger.error(`[LogisticsWorker] Job ${job?.id} failed:`, err));
  worker.on("error", (err) => logger.error(`[LogisticsWorker] Queue error:`, err));

  logger.log("[LogisticsWorker] Listening for logistics-dispatch events...");
  return worker;
}

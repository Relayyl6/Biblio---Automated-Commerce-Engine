import { redis, sql, jsonb } from "@ace/shared/clients";
import { createWorker, isRedisQueueBackend } from "@ace/shared/pgQueue.js";
import { transition } from "../../state-machine/src/orderStateMachine";
import { sendCustomerMessage } from "../../comms-router/src/outbound";
import type { OrderState } from "@ace/shared/types";
import { bookRider } from "./dispatchService";
import pino from "pino";

const logger = pino({ level: process.env.LOG_LEVEL || "info", name: "logistics-stream" });

const STREAM_NAME = "stream:payments.verified";
const PG_STREAM_QUEUE = "payment-verified-stream";
const CONSUMER_GROUP = "logistics_dispatch_group";
const CONSUMER_NAME = `logistics_consumer_${Math.random().toString(36).substr(2, 5)}`;

export async function startLogisticsStreamConsumer() {
  if (!isRedisQueueBackend()) {
    logger.info({ queue: PG_STREAM_QUEUE }, "Starting Postgres payment-verified-stream worker...");
    const worker = createWorker<Record<string, string>>(
      PG_STREAM_QUEUE,
      async (job) => {
        await handlePaymentVerifiedEvent(job.data || {});
      },
      { concurrency: 2 },
    );
    worker.on("failed", (job, err) =>
      logger.error({ jobId: job?.id, err }, "Failed processing payment-verified-stream job"),
    );
    worker.on("error", (err) =>
      logger.warn({ err: err.message }, "payment-verified-stream worker notice"),
    );
    return worker;
  }

  if (redis.status !== "ready") {
    await new Promise<void>((resolve) => {
      if (redis.status === "ready") return resolve();
      redis.once("ready", () => resolve());
    });
  }

  const streamRedis = redis.duplicate();
  streamRedis.on("error", (err) => logger.warn({ err: err.message }, "Stream consumer Redis notice"));

  let groupReady = false;
  while (!groupReady) {
    try {
      await streamRedis.xgroup("CREATE", STREAM_NAME, CONSUMER_GROUP, "$", "MKSTREAM");
      logger.info({ group: CONSUMER_GROUP }, "Consumer group created.");
      groupReady = true;
    } catch (err: any) {
      if (err.message && err.message.includes("BUSYGROUP")) {
        groupReady = true;
      } else {
        logger.error({ err }, "Error creating group, retrying in 5s...");
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }

  logger.info({ consumer: CONSUMER_NAME, stream: STREAM_NAME }, "Starting to read from stream...");
  
  while (true) {
    try {
      const results = await streamRedis.xreadgroup(
        "GROUP", CONSUMER_GROUP, CONSUMER_NAME,
        "BLOCK", 30000,
        "STREAMS", STREAM_NAME, ">"
      );

      if (results && results.length > 0) {
        const [, messages] = results[0] as any[];
        
        for (const message of messages) {
          const [messageId, fields] = message;
          const payload = parseRedisFields(fields);
          
          await handlePaymentVerifiedEvent(payload);
          await streamRedis.xack(STREAM_NAME, CONSUMER_GROUP, messageId);
        }
      } else {
        // Brief pause prevents tight spin if provider returns immediately without blocking
        await new Promise((r) => setTimeout(r, 5000));
      }
    } catch (err) {
      logger.error({ err }, "Error reading from stream");
      await new Promise(resolve => setTimeout(resolve, 10000));
    }
  }
}

function parseRedisFields(fields: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (let i = 0; i < fields.length; i += 2) {
    result[fields[i]] = fields[i + 1];
  }
  return result;
}

async function handlePaymentVerifiedEvent(payload: Record<string, string>) {
  const { orderId, merchantId, customerId, phoneNumberId } = payload;
  
  if (!orderId || !merchantId || !customerId) {
    logger.error({ payload }, "Invalid payload missing required fields");
    return;
  }

  logger.info({ orderId }, "Received verified payment, processing dispatch");

  const lockKey = `lock:logistics_dispatch:${orderId}`;
  let acquiredRedisLock = false;
  if (isRedisQueueBackend()) {
    const lock = await redis.set(lockKey, "1", "EX", 30, "NX");
    if (!lock) return;
    acquiredRedisLock = true;
  } else {
    // Best-effort Redis lock when available; Postgres pg_jobs SKIP LOCKED + order status check provide primary dedupe
    try {
      const lock = await redis.set(lockKey, "1", "EX", 30, "NX");
      if (!lock) return;
      acquiredRedisLock = true;
    } catch (err: any) {
      logger.warn({ orderId, err: err?.message }, "Redis dispatch lock unavailable — continuing with Postgres order_status guard");
    }
  }

  try {
    const rows = await sql<{ state: OrderState }[]>`
      SELECT state FROM orders WHERE id = ${orderId}::uuid
    `.catch(() => []);

    if (rows.length === 0) {
      logger.error({ orderId }, "Order not found in DB");
      return;
    }

    const orderState = rows[0].state || { status: "no_order" };
    if (orderState.status !== "payment_verified") {
      logger.info({ orderId, status: orderState.status }, "Order not in payment_verified state, ignoring dispatch");
      return;
    }

    const providerRes = await bookRider(orderId, merchantId, customerId);

    if (providerRes.trackingUrl === "MANUAL_DISPATCH") {
      // Keep order in payment_verified and emit dispatch.failed for OrderExceptionSupervisor
      await sql`
        INSERT INTO outbox_events (event_type, payload)
        VALUES ('dispatch.failed', ${jsonb({
          orderId,
          merchantId,
          customerId,
          error: "all_primary_couriers_unavailable_manual_fallback",
          timestamp: Date.now(),
        })})
      `.catch(err => {
        logger.error({ err, orderId }, "Failed to emit dispatch.failed outbox event");
      });

      await sendCustomerMessage({
        toPhone: customerId,
        text: `📦 Good news! Your payment is confirmed. We are assigning a courier for your order now and will send tracking details shortly! 🎉`
      }, phoneNumberId, merchantId);
    } else {
      const newState = transition(orderState, {
        type: "RIDER_ASSIGNED",
        trackingUrl: providerRes.trackingUrl,
        provider: providerRes.provider,
      });

      await sql`
        UPDATE orders
        SET state = ${jsonb(newState)}, status = 'shipped'::order_status, updated_at = now()
        WHERE id = ${orderId}::uuid
      `.catch(err => {
        logger.error({ err, orderId }, "Failed to update order in DB");
      });

      await sendCustomerMessage({
        toPhone: customerId,
        text: `🏍️ Good news! Your order has been dispatched.\n\nRider: ${providerRes.riderName}\nTracking Link: ${providerRes.trackingUrl}\n\nThank you for shopping with us! 🎉`
      }, phoneNumberId, merchantId);
    }

    logger.info({ orderId, trackingUrl: providerRes.trackingUrl }, "Order dispatch state transition completed");
  } catch (err) {
    logger.error({ err, orderId }, "Failed to dispatch order");
  } finally {
    if (acquiredRedisLock) {
      await redis.del(lockKey).catch(() => {});
    }
  }
}

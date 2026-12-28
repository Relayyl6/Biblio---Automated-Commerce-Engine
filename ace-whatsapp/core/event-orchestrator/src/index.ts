import { logger } from "@ace/shared/logger.js";
import { createWorker } from "@ace/shared/pgQueue.js";

import { handlePaymentConfirmed } from "./flows/postPaymentFlow.js";
import { handleCartRecovery } from "./flows/abandonedCartFlow.js";
import { handleOrderPaidForRestock } from "./flows/inventoryRestockFlow.js";
import { handleReviewRequest } from "./flows/postServiceReviewFlow.js";
import { handleLoyaltyCheck } from "./flows/loyaltyMilestoneFlow.js";
import { setupNightlyRetentionFlow } from "./flows/nightlyRetentionFlow.js";
import { setupWatchTaskSchedulerFlow } from "./flows/watchTaskSchedulerFlow.js";
import { handleWebhookFanning } from "./flows/webhookDispatcher.js";
import { setupLogisticsWorker, handleDispatchOrderJob } from "../../logistics-coordination/src/index.js";
import { sendEscalationSms, sendCustomerMessage, setupOutboundWorker } from "../../comms-router/src/index.js";
import { setupOutboxRelay } from "./workers/outboxRelay.js";
import {
  handleOrderExceptionEvent,
  setupOrderActionExecutorWorker,
} from "./flows/orderExceptionFlow.js";

async function main() {
  logger.log("[EventOrchestrator] Starting event orchestrator...");

  // Set up Domain Events Router
  const domainWorker = createWorker("domain-events", async (job) => {
    try {
        // 1. Fan out to external webhooks FIRST
        await handleWebhookFanning(job.name, job.data);

        // 2. Process internal business logic
        switch (job.name) {
          case "payment_confirmed":
            await handlePaymentConfirmed(job.data.orderId, job.data.merchantId, job.data.customerId);
            break;
          case "order_paid":
            await handleOrderPaidForRestock(job.data);
            break;
          case "cart_abandoned":
            await handleCartRecovery(job.data.orderId, job.data.merchantId, job.data.customerId);
            break;
          case "service_completed":
            await handleReviewRequest(job.data.appointmentId, job.data.merchantId, job.data.customerId);
            break;
          case "order_completed":
            await handleLoyaltyCheck(job.data.merchantId, job.data.customerId);
            break;
          case "escalation_sms":
            await sendEscalationSms(job.data.toPhone, job.data.message, job.data.merchantId);
            break;
          case "dispatch_order":
            await handleDispatchOrderJob(job.data);
            break;
          case "whatsapp_outbound":
            await sendCustomerMessage({
              toPhone: job.data.customerId || job.data.customerPhone || job.data.toPhone,
              text: job.data.text
            }, undefined, job.data.merchantId);
            break;
          case "payment.soft_failed":
          case "payment.expired_paid":
          case "dispatch.failed":
          case "dispatch.rider_timeout":
          case "dispatch.rider_cancelled":
            await handleOrderExceptionEvent(job.name, job.data);
            break;
          case "order.needs_review":
            logger.warn(`[EventOrchestrator] Order flagged for needs_review: ${job.data?.orderId}`);
            break;
          case "anomaly_detected":
            logger.warn(`[EventOrchestrator] DataIntelligence anomaly detected`, job.data);
            break;
          default:
            logger.warn(`[EventOrchestrator] Unhandled domain event: ${job.name}`);
        }
      } catch (err) {
        logger.error(`[EventOrchestrator] Error processing job ${job.name}:`, err);
        throw err;
      }
  });

  domainWorker.on("failed", (job, err) => logger.error(`[EventOrchestrator] Job ${job?.id} failed:`, err));
  domainWorker.on("error", (err) => logger.error(`[EventOrchestrator] Queue error:`, err));

  // Initialize other background flows that are purely cron-based
  const retentionWorker = await setupNightlyRetentionFlow();
  const logisticsWorker = await setupLogisticsWorker();
  const watchTaskWorker = await setupWatchTaskSchedulerFlow();
  const outboundWorkers = setupOutboundWorker();
  const orderActionExecutorWorker = setupOrderActionExecutorWorker();
  // Drain delayed appointment reminders queued by tools.ts bookAppointment()
  const appointmentReminderWorker = createWorker("appointment-reminders", async (job) => {
    const { merchantId, customerId, startTime, serviceName } = job.data || {};
    if (!customerId || !merchantId) return;
    const { sql } = await import("@ace/shared/clients.js");
    const cust = await sql<{ phone: string | null }[]>`
      SELECT phone FROM customers WHERE id::text = ${String(customerId)} LIMIT 1
    `.catch(() => []);
    const toPhone = cust[0]?.phone || (String(customerId).match(/^\+?\d{7,15}$/) ? String(customerId) : "");
    if (!toPhone) return;
    const formatted = startTime
      ? new Date(startTime).toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" })
      : "shortly";
    await sendCustomerMessage(
      { toPhone, text: `⏰ Reminder: Your appointment for *${serviceName || "your service"}* starts at *${formatted}*. See you soon!` },
      undefined,
      merchantId,
    );
  });
  appointmentReminderWorker.on("error", (err) => logger.warn("[AppointmentReminders] Worker notice:", err.message));

  const allWorkers = [
    domainWorker,
    retentionWorker,
    logisticsWorker,
    watchTaskWorker,
    orderActionExecutorWorker,
    appointmentReminderWorker,
    ...outboundWorkers,
  ];
  const outboxRelay = await setupOutboxRelay();

  logger.log("[EventOrchestrator] All flows initialized and listening.");

  const gracefulShutdown = async (signal: string) => {
    logger.log(`[EventOrchestrator] Received ${signal}. Shutting down gracefully...`);
    await Promise.allSettled([
      outboxRelay?.close?.(),
      ...allWorkers.map(w => w?.close()),
    ]);
    process.exit(0);
  };

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT",  () => gracefulShutdown("SIGINT"));

  process.on("unhandledRejection", (reason) => {
    logger.error("[EventOrchestrator] Unhandled rejection:", reason);
  });
}

main().catch(err => {
  logger.error("[EventOrchestrator] Fatal error during startup:", err);
  process.exit(1);
});






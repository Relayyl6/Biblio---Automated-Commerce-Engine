import { logger } from "@ace/shared/logger.js";
import { createQueue, createWorker } from "@ace/shared/pgQueue.js";
import { ChurnAnalyzer, DiscountGenerator } from "../../../retention-engine/src/index.js";

export async function setupNightlyRetentionFlow() {
  const retentionQueue = createQueue("cron-jobs");

  await retentionQueue.add("nightly_retention", {}, {
    repeat: { pattern: "0 0 * * *" }
  });

  const analyzer = new ChurnAnalyzer();
  const generator = new DiscountGenerator();

  const worker = createWorker("cron-jobs", async (job: any) => {
    if (job.name === "nightly_retention") {
      logger.log("Running nightly retention analyzer...");
      
      const atRiskCustomers = await analyzer.getAtRiskCustomers(undefined, 30);
      logger.log("Found at-risk customers across platform", { count: atRiskCustomers.length });

      for (const customer of atRiskCustomers) {
        const draft = await generator.draftWinback(customer);
        if (draft) {
          logger.log("Queued winback discount for approval", { draftId: draft.id, customerId: customer.customerId });
        }
      }
    }
  });

  worker.on("failed", (job: any, err: any) => logger.error("[NightlyRetentionFlow] Job failed", { jobId: job?.id, err }));
  worker.on("error", (err: any) => logger.error("[NightlyRetentionFlow] Queue error", { err }));

  logger.log("[NightlyRetentionFlow] Listening for cron-jobs (nightly_retention)...");
  return worker;
}

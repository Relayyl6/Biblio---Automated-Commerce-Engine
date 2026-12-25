import { logger } from "@ace/shared/logger.js";
// shared/src/background-jobs/index.ts
//
// Role: Multi-App Background Worker Pool
// Centralizes the queue configuration and worker registry for cross-cutting asynchronous concerns
// (e.g., scheduled re-engagement campaigns, delayed communications, analytics flushing).

import { createQueue, createWorker, type PgJob, type QueueLike, type WorkerLike } from '../pgQueue.js';
import { dataIntelligence } from '../data-intelligence/engine.js';

export interface BaseJobPayload {
  merchantId: string;
  metadata?: Record<string, unknown>;
}

export type JobHandler<T extends BaseJobPayload> = (job: PgJob<T>) => Promise<void>;

export class BackgroundEngine {
  private queues: Map<string, QueueLike<any>> = new Map();
  private workers: Map<string, WorkerLike<any>> = new Map();

  /**
   * Registers a new queue and its corresponding processor.
   */
  public registerQueue<T extends BaseJobPayload>(
    queueName: string, 
    handler: JobHandler<T>, 
    concurrency: number = 5
  ): QueueLike<T> {
    if (this.queues.has(queueName)) {
      return this.queues.get(queueName) as QueueLike<T>;
    }

    const queue = createQueue<T>(queueName);
    this.queues.set(queueName, queue);

    const worker = createWorker<T>(queueName, handler, {
      concurrency
    });

    worker.on('failed', async (job: PgJob<T> | undefined, err: Error) => {
      logger.error(`[WorkerEngine] ❌ Job ${job?.id} in ${queueName} failed:`, err);
      if (job) {
        await dataIntelligence.auditLog({
          service: 'background-engine',
          merchantId: job.data.merchantId,
          action: 'job_failed',
          metadata: { queue: queueName, error: err.message }
        });
      }
    });

    worker.on('completed', (job: PgJob<T>) => {
      logger.log(`[WorkerEngine] ✅ Job ${job.id} in ${queueName} completed successfully.`);
    });

    this.workers.set(queueName, worker);
    return queue;
  }

  /**
   * Gracefully shuts down all workers.
   */
  public async shutdown(): Promise<void> {
    for (const worker of this.workers.values()) {
      await worker.close();
    }
    for (const queue of this.queues.values()) {
      await queue.close();
    }
  }
}

export const backgroundEngine = new BackgroundEngine();

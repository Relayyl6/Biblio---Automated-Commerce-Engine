import { createQueue, type QueueLike } from "./pgQueue.js";
import { logger } from "./logger.js";

export class DomainEventBus {
  private queue: QueueLike;

  constructor() {
    this.queue = createQueue("domain-events");
    
    this.queue.on('error', (err) => {
      logger.error("[DomainEventBus] Queue error:", err);
    });
  }

  async publish(eventName: string, payload: any, opts?: any) {
    try {
      await this.queue.add(eventName, payload, opts);
      logger.log(`[DomainEventBus] Published event: ${eventName}`);
    } catch (err) {
      logger.error(`[DomainEventBus] Failed to publish event: ${eventName}`, err);
    }
  }
}

export const eventBus = new DomainEventBus();

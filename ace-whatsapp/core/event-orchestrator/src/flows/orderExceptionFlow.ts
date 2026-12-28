import { createQueue, createWorker, type QueueLike, type WorkerLike } from '@ace/shared/pgQueue.js';
import { logger } from '@ace/shared/logger.js';
import { redis, sql, isRedisQuotaExceeded } from '@ace/shared/clients';
import type { OrderState } from '@ace/shared/types';
import {
  runOrderSupervisorV2,
  type SupervisorRolloutMode,
} from '../../../../../shared/ai-sdk/agents/orderSupervisorV2.js';
import { executeValidatedIntent } from '../../../../../shared/ai-sdk/executor/actionExecutor.js';
import { createPostgresReadAndExecutePorts } from '../../../../../shared/ai-sdk/executor/postgresExecutorPort.js';
import type { WriteActionIntent } from '../../../../../shared/ai-sdk/policy/policyEngine.js';

export type ExceptionTriggerType =
  | 'payment.soft_failed'
  | 'payment.expired_paid'
  | 'dispatch.failed'
  | 'dispatch.rider_timeout'
  | 'dispatch.rider_cancelled';

const DEFAULT_RIDER_TIMEOUT_MS = Number(
  process.env.RIDER_ACCEPTANCE_TIMEOUT_MS || 5 * 60 * 1000,
);

let sharedDomainQueue: QueueLike | null = null;
function getDomainQueue(): QueueLike {
  if (!sharedDomainQueue) {
    sharedDomainQueue = createQueue('domain-events');
  }
  return sharedDomainQueue;
}

let sharedActionExecuteQueue: QueueLike | null = null;
function getActionExecuteQueue(): QueueLike {
  if (!sharedActionExecuteQueue) {
    sharedActionExecuteQueue = createQueue('order-action-execute');
  }
  return sharedActionExecuteQueue;
}

/**
 * Durable worker for the separate execution stage of propose -> validate -> execute.
 * Receives strictly validated WriteActionIntent jobs from OrderSupervisorV2,
 * re-checks policy invariants against current Postgres state, and executes idempotently.
 */
export function setupOrderActionExecutorWorker(): WorkerLike {
  const { executorPort } = createPostgresReadAndExecutePorts();
  const worker = createWorker(
    'order-action-execute',
    async (job) => {
      const data = job.data as {
        orderId: string;
        traceId: string;
        intent: WriteActionIntent;
        attemptKey: string;
      };
      const result = await executeValidatedIntent({
        intent: data.intent,
        traceId: data.traceId,
        attemptKey: data.attemptKey,
        port: executorPort,
      });
      logger.info(
        `[OrderActionExecutor] Executed ${data.intent.action} for ${data.orderId}: executed=${result.executed}, replay=${Boolean(result.idempotentReplay)}`,
      );
      return result;
    },
    {
      concurrency: 5,
    },
  );
  worker.on('failed', (job, err) =>
    logger.error(`[OrderActionExecutor] Job ${job?.id} failed:`, err),
  );
  worker.on('error', (err) =>
    logger.error(`[OrderActionExecutor] Queue error:`, err),
  );
  return worker;
}

/**
 * Enqueues a durable delayed BullMQ timer to verify that a booked rider accepted
 * or transitioned out of awaiting acceptance within 5 minutes.
 */
export async function scheduleRiderTimeoutCheck(
  orderId: string,
  merchantId: string,
  dispatchId?: string,
  delayMs: number = DEFAULT_RIDER_TIMEOUT_MS,
): Promise<void> {
  const queue = getDomainQueue();
  const safeDispatch = dispatchId || 'pending';
  await queue.add(
    'dispatch.rider_timeout',
    {
      orderId,
      merchantId,
      dispatchId: safeDispatch,
      scheduledAt: Date.now(),
    },
    {
      delay: delayMs,
      jobId: `rider-timeout:${orderId}:${safeDispatch}`,
      removeOnComplete: true,
      removeOnFail: 100,
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
    },
  );
}

/**
 * Durable event handler invoked by BullMQ for payment & logistics exception events.
 * Uses OrderSupervisorV2 (ToolLoopAgent + Output.object propose->validate->execute + shadow mode).
 */
export async function handleOrderExceptionEvent(
  triggerEvent: ExceptionTriggerType,
  payload: Record<string, any>,
): Promise<void> {
  const orderId = payload?.orderId as string | undefined;
  if (!orderId) {
    logger.warn(`[OrderExceptionFlow] Missing orderId for ${triggerEvent}`);
    return;
  }

  let resolvedMerchantId = payload?.merchantId as string | undefined;

  // For delayed rider timeout checks, confirm order hasn't already progressed
  if (triggerEvent === 'dispatch.rider_timeout' || !resolvedMerchantId) {
    const rows = await sql<{
      merchant_id: string;
      state: OrderState;
      active_dispatch_id: string | null;
    }[]>`
      SELECT merchant_id, state, active_dispatch_id
      FROM orders WHERE id = ${orderId}::uuid LIMIT 1
    `;
    const row = rows[0];
    if (!row) return;
    resolvedMerchantId = resolvedMerchantId || row.merchant_id;

    if (triggerEvent === 'dispatch.rider_timeout') {
      const st = row.state?.status;
      if (st === 'delivered' || st === 'cancelled' || st === 'needs_review') {
        return;
      }
      const expectedDispatch = payload.dispatchId;
      if (
        st === 'out_for_delivery' &&
        expectedDispatch &&
        expectedDispatch !== 'pending' &&
        row.active_dispatch_id &&
        row.active_dispatch_id !== expectedDispatch
      ) {
        return;
      }
    }
  }

  if (!resolvedMerchantId) return;

  const lockKey = `lock:exception_supervisor:${orderId}`;
  let acquiredLock = false;
  if (!isRedisQuotaExceeded()) {
    try {
      const lock = await redis.set(lockKey, '1', 'EX', 60, 'NX');
      if (!lock) {
        logger.info(`[OrderExceptionFlow] Concurrent supervisor already running for ${orderId}; skipping duplicate`);
        return;
      }
      acquiredLock = true;
    } catch (err: any) {
      logger.warn(`[OrderExceptionFlow] Redis lock unavailable (${err?.message}); proceeding with DB state guards`);
    }
  } else {
    logger.warn(`[OrderExceptionFlow] Redis quota exceeded; proceeding with DB state guards for ${orderId}`);
  }

  try {
    const { readPort, executorPort } = createPostgresReadAndExecutePorts();
    const actionQueue = getActionExecuteQueue();
    const mode = (process.env.SUPERVISOR_MODE as SupervisorRolloutMode | undefined) || 'shadow';

    const result = await runOrderSupervisorV2({
      orderId,
      merchantId: resolvedMerchantId,
      triggerEvent,
      reason: String(payload?.reason || payload?.error || payload?.errorCode || triggerEvent),
      untrustedContext: payload,
      rolloutMode: mode,
      readPort,
      executorPort,
      dispatchExecuteJob: async (job) => {
        await actionQueue.add(
          `execute:${job.intent.action}`,
          job,
          {
            jobId: `exec:${job.orderId}:${job.intent.action}:${job.attemptKey}`,
            removeOnComplete: true,
            removeOnFail: 200,
            attempts: 3,
            backoff: { type: 'exponential', delay: 2000 },
          },
        );
      },
    });
    logger.info(
      `[OrderExceptionFlow] Completed ${triggerEvent} for ${orderId}: mode=${result.effectiveMode}, outcome=${result.outcome}, proposals=${result.proposals.length}, executions=${result.executions.length}`,
    );
  } finally {
    if (acquiredLock && !isRedisQuotaExceeded()) {
      await redis.del(lockKey).catch(() => {});
    }
  }
}

import crypto from 'node:crypto';
import { ToolLoopAgent, isStepCount, type LanguageModel } from 'ai';
import { runWithModelFallback } from '../config/providers.js';
import {
  recordOrderAgentTrace,
  type AgentStepTraceInput,
  type AgentTraceOutcome,
} from '../telemetry.js';
import {
  createSupervisorTools,
  getAllowedToolsForOrder,
  MAX_DELIVERY_VARIANCE,
  MAX_RETRIES_PER_KIND,
  type SupervisorBackend,
  type SupervisorOrderRecord,
} from '../tools/supervisorTools.js';

export const SUPERVISOR_MAX_STEPS = 5;

export type ExceptionTriggerType =
  | 'payment.soft_failed'
  | 'payment.expired_paid'
  | 'dispatch.failed'
  | 'dispatch.rider_timeout'
  | 'dispatch.rider_cancelled';

export interface OrderExceptionInput {
  orderId: string;
  triggerEvent: ExceptionTriggerType;
  reason?: string;
  context?: Record<string, unknown>;
  /** Optional dependency injection for replayable eval tests (bypasses live DB/HTTP). */
  backend?: SupervisorBackend;
  overridePrimaryModel?: LanguageModel;
  overrideFallbackModel?: LanguageModel;
  traceRecorder?: (trace: AgentStepTraceInput) => Promise<void>;
}

export interface OrderExceptionResult {
  runId: string;
  orderId: string;
  outcome: AgentTraceOutcome | 'skipped_terminal' | 'disabled_fallback';
  finalOrderStatus: string;
  summary: string;
  stepsExecuted: number;
  modelUsed?: string;
  usedFallback: boolean;
  escalatedReason?: string;
}

const SUPERVISOR_INSTRUCTIONS = `You are ACE's invisible backend Order Exception Supervisor.
Users do not chat with you. You act strictly on backend failure events using only the state-gated tools currently available.

Strict rules:
1. Inspect state first where needed (e.g., checkPaymentStatus or getDeliveryQuotes), never guess external provider status or prices.
2. Include unique deterministic idempotencyKey values (at least 8 chars, e.g. including orderId + action + attempt).
3. On payment.soft_failed: checkPaymentStatus; if unpaid and awaiting_payment, extendInventoryHold (if close to expiry) and sendPaymentRetryLink once, then notifyUser concisely if needed.
4. On payment.expired_paid: immediately call escalateToNeedsReview (money received after order window closed requires operator reconciliation).
5. On dispatch.rider_cancelled or dispatch.rider_timeout with an active dispatch: call cancelDispatch first, then call getDeliveryQuotes excluding the failed provider, then bookRider for the best available withinBudget option.
6. On dispatch.failed (no active dispatch): call getDeliveryQuotes excluding already-failed providers, then bookRider for an available withinBudget option.
7. If no quote is within budget, a provider fails repeatedly, or the situation is ambiguous, call escalateToNeedsReview with a clear operational reason.
8. State your concise decision reasoning clearly in your final text response.`;

function buildExceptionPrompt(
  order: SupervisorOrderRecord,
  input: OrderExceptionInput,
  runId: string,
): string {
  const shortOrder = order.orderId.slice(0, 8);
  return JSON.stringify({
    goal: `Resolve backend exception '${input.triggerEvent}' for order ${order.orderId}`,
    runId,
    idempotencyPrefix: `sup_${shortOrder}_${runId.slice(0, 8)}`,
    triggerEvent: input.triggerEvent,
    triggerReason: input.reason ?? 'unspecified',
    orderStatus: order.state.status,
    activeDispatchId: order.activeDispatchId,
    deliveryBudgetNgn: order.deliveryBudgetNgn,
    maxDeliveryVariancePct: Math.round(MAX_DELIVERY_VARIANCE * 100),
    maxRetriesPerActionKind: MAX_RETRIES_PER_KIND,
    context: input.context ?? {},
  });
}

async function resolveDefaultBackend(): Promise<SupervisorBackend> {
  const mod = await import('../tools/postgresBackend.js');
  return mod.createPostgresSupervisorBackend();
}

function isResolutionStillNeeded(
  trigger: ExceptionTriggerType,
  initialStatus: string,
  latest: SupervisorOrderRecord,
  resolvedSummary: string | null,
): boolean {
  if (latest.state.status === 'needs_review') return false;
  if (latest.state.status === 'delivered' || latest.state.status === 'cancelled') return false;

  if (
    trigger === 'dispatch.failed' ||
    trigger === 'dispatch.rider_timeout' ||
    trigger === 'dispatch.rider_cancelled'
  ) {
    // Dispatch exceptions require reaching out_for_delivery with a valid rider
    return latest.state.status !== 'out_for_delivery';
  }

  if (trigger === 'payment.expired_paid') {
    return true;
  }

  if (trigger === 'payment.soft_failed') {
    // Resolved if payment is now confirmed OR supervisor sent retry / extended hold cleanly
    return (
      latest.state.status === initialStatus &&
      !resolvedSummary
    );
  }

  return false;
}

/**
 * Single-supervisor AI SDK v7 agent that autonomously recovers payment & dispatch
 * exceptions inside hard TypeScript guardrails (step cap = 5, retry limit = 3,
 * delivery budget variance <= 10%, idempotency keys, state-gated tools).
 */
export async function runOrderExceptionSupervisor(
  input: OrderExceptionInput,
): Promise<OrderExceptionResult> {
  const runId = crypto.randomUUID();
  const backend = input.backend ?? (await resolveDefaultBackend());
  const traceRecorder = input.traceRecorder ?? recordOrderAgentTrace;
  const startedAt = Date.now();

  const initialOrder = await backend.loadOrder(input.orderId);
  if (!initialOrder) {
    return {
      runId,
      orderId: input.orderId,
      outcome: 'failed',
      finalOrderStatus: 'unknown',
      summary: `Order ${input.orderId} not found`,
      stepsExecuted: 0,
      usedFallback: false,
    };
  }

  // Skip already-terminal or already-escalated orders cleanly
  if (
    initialOrder.state.status === 'delivered' ||
    initialOrder.state.status === 'cancelled' ||
    initialOrder.state.status === 'needs_review' ||
    initialOrder.state.status === 'no_order'
  ) {
    return {
      runId,
      orderId: input.orderId,
      outcome: 'skipped_terminal',
      finalOrderStatus: initialOrder.state.status,
      summary: `Skipped supervisor: order already in ${initialOrder.state.status}`,
      stepsExecuted: 0,
      usedFallback: false,
    };
  }

  // Instant rollback flag: bypass LLM and route directly to needs_review
  if (process.env.ENABLE_EXCEPTION_SUPERVISOR === 'false') {
    const reason = `Supervisor disabled via ENABLE_EXCEPTION_SUPERVISOR=false (${input.triggerEvent})`;
    await backend.transitionOrder(
      initialOrder.orderId,
      { type: 'FLAGGED_FOR_REVIEW', reason },
      'exception_supervisor_disabled',
      { runId, triggerEvent: input.triggerEvent },
      'order.needs_review',
    );
    await backend.alertOperator({
      orderId: initialOrder.orderId,
      merchantId: initialOrder.merchantId,
      customerId: initialOrder.customerId,
      reason,
      triggerEvent: input.triggerEvent,
      runId,
    });
    return {
      runId,
      orderId: initialOrder.orderId,
      outcome: 'disabled_fallback',
      finalOrderStatus: 'needs_review',
      summary: reason,
      stepsExecuted: 0,
      usedFallback: false,
      escalatedReason: reason,
    };
  }

  let escalatedReason: string | null = null;
  let resolvedSummary: string | null = null;
  let stepsExecuted = 0;

  const tools = createSupervisorTools({
    orderId: initialOrder.orderId,
    runId,
    triggerEvent: input.triggerEvent,
    backend,
    onEscalated: (reason) => {
      escalatedReason = reason;
    },
    onResolved: (summary) => {
      resolvedSummary = summary;
    },
  });

  const prompt = buildExceptionPrompt(initialOrder, input, runId);

  try {
    const runResult = await runWithModelFallback({
      primaryRole: 'supervisor',
      fallbackRole: 'supervisor_fallback',
      overridePrimary: input.overridePrimaryModel,
      overrideFallback: input.overrideFallbackModel,
      execute: async (model, modelId) => {
        const agent = new ToolLoopAgent({
          id: 'order-exception-supervisor',
          model,
          instructions: SUPERVISOR_INSTRUCTIONS,
          tools,
          stopWhen: isStepCount(SUPERVISOR_MAX_STEPS),
          telemetry: {
            isEnabled: true,
            functionId: `supervisor:${input.triggerEvent}`,
          },
          prepareStep: async () => {
            const current = await backend.loadOrder(initialOrder.orderId);
            if (!current) {
              return { activeTools: [] as Array<keyof typeof tools> };
            }
            const allowed = getAllowedToolsForOrder(
              current.state,
              current.activeDispatchId,
            );
            return {
              activeTools: allowed as Array<keyof typeof tools>,
            };
          },
          onStepEnd: async (step) => {
            stepsExecuted = step.stepNumber + 1;
            const latest = await backend.loadOrder(initialOrder.orderId);
            const outcome: AgentTraceOutcome = escalatedReason
              ? 'needs_review'
              : latest?.state.status === 'needs_review'
                ? 'needs_review'
                : 'in_progress';

            await traceRecorder({
              orderId: initialOrder.orderId,
              merchantId: initialOrder.merchantId,
              runId,
              triggerEvent: input.triggerEvent,
              stepNumber: step.stepNumber + 1,
              modelId,
              promptSummary: `${input.triggerEvent} (from ${initialOrder.state.status})`,
              decisionReason: step.text || undefined,
              toolCalls: step.toolCalls ?? [],
              toolResults: step.toolResults ?? [],
              providerResponses: step.response ? [step.response] : [],
              inputTokens: step.usage?.inputTokens ?? 0,
              outputTokens: step.usage?.outputTokens ?? 0,
              latencyMs: Date.now() - startedAt,
              outcome,
            });
          },
        });

        const genResult = await agent.generate({ prompt });
        return {
          text: genResult.text,
          steps: genResult.steps,
        };
      },
    });

    const latestOrder =
      (await backend.loadOrder(initialOrder.orderId)) ?? initialOrder;
    stepsExecuted = Math.max(stepsExecuted, runResult.steps?.length ?? 0);

    // Deterministic safety net: if step cap hit OR exception remained unresolved, escalate to needs_review
    if (
      !escalatedReason &&
      isResolutionStillNeeded(
        input.triggerEvent,
        initialOrder.state.status,
        latestOrder,
        resolvedSummary,
      )
    ) {
      const capHit = stepsExecuted >= SUPERVISOR_MAX_STEPS;
      const reason = capHit
        ? `Agent step limit (${SUPERVISOR_MAX_STEPS}) reached without resolving ${input.triggerEvent}`
        : `Supervisor finished without resolving ${input.triggerEvent} (order status: ${latestOrder.state.status})`;

      if (
        latestOrder.state.status !== 'needs_review' &&
        latestOrder.state.status !== 'delivered' &&
        latestOrder.state.status !== 'cancelled' &&
        latestOrder.state.status !== 'no_order'
      ) {
        await backend.transitionOrder(
          latestOrder.orderId,
          { type: 'FLAGGED_FOR_REVIEW', reason },
          'order_exception_supervisor',
          { runId, triggerEvent: input.triggerEvent, capHit },
          'order.needs_review',
        );
      }
      await backend.alertOperator({
        orderId: latestOrder.orderId,
        merchantId: latestOrder.merchantId,
        customerId: latestOrder.customerId,
        reason,
        triggerEvent: input.triggerEvent,
        runId,
      });

      const outcome: AgentTraceOutcome = capHit ? 'step_cap_hit' : 'needs_review';
      await traceRecorder({
        orderId: latestOrder.orderId,
        merchantId: latestOrder.merchantId,
        runId,
        triggerEvent: input.triggerEvent,
        stepNumber: stepsExecuted + 1,
        modelId: runResult.modelUsed,
        promptSummary: 'deterministic_escalation_safety_net',
        decisionReason: reason,
        toolCalls: [],
        toolResults: [],
        inputTokens: 0,
        outputTokens: 0,
        latencyMs: Date.now() - startedAt,
        outcome,
      });

      return {
        runId,
        orderId: latestOrder.orderId,
        outcome,
        finalOrderStatus: 'needs_review',
        summary: reason,
        stepsExecuted,
        modelUsed: runResult.modelUsed,
        usedFallback: runResult.usedFallback,
        escalatedReason: reason,
      };
    }

    const finalStatus = latestOrder.state.status;
    const finalOutcome: AgentTraceOutcome =
      escalatedReason || finalStatus === 'needs_review' ? 'needs_review' : 'resolved';

    await traceRecorder({
      orderId: latestOrder.orderId,
      merchantId: latestOrder.merchantId,
      runId,
      triggerEvent: input.triggerEvent,
      stepNumber: stepsExecuted + 1,
      modelId: runResult.modelUsed,
      promptSummary: 'supervisor_final_outcome',
      decisionReason: escalatedReason || resolvedSummary || runResult.text || 'resolved',
      toolCalls: [],
      toolResults: [],
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - startedAt,
      outcome: finalOutcome,
    });

    return {
      runId,
      orderId: latestOrder.orderId,
      outcome: finalOutcome,
      finalOrderStatus: finalStatus,
      summary: escalatedReason || resolvedSummary || runResult.text || 'completed',
      stepsExecuted,
      modelUsed: runResult.modelUsed,
      usedFallback: runResult.usedFallback,
      escalatedReason: escalatedReason ?? undefined,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const reason = `Supervisor crashed on ${input.triggerEvent}: ${errMsg}`;
    const latestOrder =
      (await backend.loadOrder(initialOrder.orderId)) ?? initialOrder;

    if (
      latestOrder.state.status !== 'needs_review' &&
      latestOrder.state.status !== 'delivered' &&
      latestOrder.state.status !== 'cancelled' &&
      latestOrder.state.status !== 'no_order'
    ) {
      await backend.transitionOrder(
        latestOrder.orderId,
        { type: 'FLAGGED_FOR_REVIEW', reason },
        'order_exception_supervisor',
        { runId, triggerEvent: input.triggerEvent, error: errMsg },
        'order.needs_review',
      );
    }

    await backend.alertOperator({
      orderId: latestOrder.orderId,
      merchantId: latestOrder.merchantId,
      customerId: latestOrder.customerId,
      reason,
      triggerEvent: input.triggerEvent,
      runId,
    });

    await traceRecorder({
      orderId: latestOrder.orderId,
      merchantId: latestOrder.merchantId,
      runId,
      triggerEvent: input.triggerEvent,
      stepNumber: stepsExecuted + 1,
      modelId: 'supervisor_error',
      decisionReason: reason,
      toolCalls: [],
      toolResults: [],
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: Date.now() - startedAt,
      outcome: 'failed',
    });

    return {
      runId,
      orderId: latestOrder.orderId,
      outcome: 'failed',
      finalOrderStatus: 'needs_review',
      summary: reason,
      stepsExecuted,
      usedFallback: false,
      escalatedReason: reason,
    };
  }
}

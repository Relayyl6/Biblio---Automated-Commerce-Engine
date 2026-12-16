import crypto from 'node:crypto';
import { ToolLoopAgent, isStepCount, type LanguageModel } from 'ai';
import { runWithModelFallback } from '../config/providers.js';
import {
  ORDER_SUPERVISOR_PROMPT_VERSION,
  ORDER_SUPERVISOR_SYSTEM_PROMPT,
} from '../prompts/orderSupervisor.prompt.js';
import {
  getDefaultPolicyConfig,
  type PolicyConfig,
  type PolicyVerdict,
  type WriteActionIntent,
} from '../policy/policyEngine.js';
import {
  redactPiiFromObject,
  wrapUntrustedUserData,
} from '../security/promptSecurity.js';
import {
  checkSupervisorCostBudgets,
  withAgentSpan,
  type CostBudgetCheck,
} from '../observability/otel.js';
import {
  recordOrderAgentTrace,
  type AgentStepTraceInput,
  type AgentTraceOutcome,
} from '../telemetry.js';
import {
  createSupervisorToolsV2,
  type ProposedIntentRecord,
  type SupervisorReadPort,
} from '../tools/supervisorToolsV2.js';
import {
  executeValidatedIntent,
  type ActionExecutionResult,
  type DurableActionExecutorPort,
} from '../executor/actionExecutor.js';

export type SupervisorRolloutMode = 'off' | 'shadow' | 'canary' | 'active';
export const SUPERVISOR_V2_MAX_STEPS = 5;

export interface SupervisorV2Input {
  orderId: string;
  merchantId: string;
  triggerEvent: string;
  reason?: string;
  untrustedContext?: Record<string, unknown>;
  /** Override rollout mode (defaults to SUPERVISOR_MODE env; safe default is 'shadow'). */
  rolloutMode?: SupervisorRolloutMode;
  policyConfig?: PolicyConfig;
  readPort?: SupervisorReadPort;
  executorPort?: DurableActionExecutorPort;
  /** Optional BullMQ dispatcher so accepted write intents run on a separate durable queue step. */
  dispatchExecuteJob?: (job: {
    orderId: string;
    traceId: string;
    intent: WriteActionIntent;
    attemptKey: string;
  }) => Promise<void>;
  overridePrimaryModel?: LanguageModel;
  overrideFallbackModel?: LanguageModel;
  traceRecorder?: (trace: AgentStepTraceInput) => Promise<void>;
  budgetChecker?: (orderId: string) => Promise<CostBudgetCheck>;
}

export interface SupervisorV2Result {
  runId: string;
  traceId: string;
  orderId: string;
  promptVersion: string;
  effectiveMode: 'off' | 'shadow' | 'active';
  shadowMode: boolean;
  outcome: AgentTraceOutcome | 'shadow_logged' | 'killed';
  proposals: ProposedIntentRecord[];
  executions: ActionExecutionResult[];
  policyRejectionsCount: number;
  stepsExecuted: number;
  modelUsed?: string;
  usedFallback: boolean;
  summary: string;
}

/** Deterministic rollout selector: shadow -> canary (hash % 100 < pct) -> active -> off kill switch. */
export function resolveRolloutMode(
  orderId: string,
  override?: SupervisorRolloutMode,
): { effective: 'off' | 'shadow' | 'active'; shadowMode: boolean } {
  const configured =
    override ||
    (process.env.SUPERVISOR_MODE as SupervisorRolloutMode | undefined) ||
    'shadow';

  if (configured === 'off' || process.env.ENABLE_EXCEPTION_SUPERVISOR === 'false') {
    return { effective: 'off', shadowMode: false };
  }
  if (configured === 'shadow') {
    return { effective: 'shadow', shadowMode: true };
  }
  if (configured === 'canary') {
    const pct = Math.max(0, Math.min(100, Number(process.env.SUPERVISOR_CANARY_PCT || 10)));
    const bucket = crypto.createHash('sha256').update(orderId).digest()[0] % 100;
    return bucket < pct
      ? { effective: 'active', shadowMode: false }
      : { effective: 'shadow', shadowMode: true };
  }
  return { effective: 'active', shadowMode: false };
}

async function resolveDefaultPorts() {
  const mod = await import('../executor/postgresExecutorPort.js');
  return mod.createPostgresReadAndExecutePorts();
}

function allowedToolsForCanonicalStatus(
  canonicalStatus: string,
  activeDispatchId: string | null,
): Array<
  | 'getOrderSnapshot'
  | 'checkPaymentStatus'
  | 'checkInventory'
  | 'getDeliveryQuotes'
  | 'proposeActionIntent'
> {
  if (
    canonicalStatus === 'DELIVERED' ||
    canonicalStatus === 'CANCELLED' ||
    canonicalStatus === 'REFUNDED' ||
    canonicalStatus === 'NEEDS_REVIEW'
  ) {
    return [];
  }
  const tools: Array<
    | 'getOrderSnapshot'
    | 'checkPaymentStatus'
    | 'checkInventory'
    | 'getDeliveryQuotes'
    | 'proposeActionIntent'
  > = ['getOrderSnapshot', 'proposeActionIntent'];

  if (canonicalStatus === 'PENDING' || canonicalStatus === 'PAYMENT_FAILED') {
    tools.push('checkPaymentStatus', 'checkInventory');
  }
  if (
    (canonicalStatus === 'PAID' || canonicalStatus === 'DISPATCH_FAILED') &&
    !activeDispatchId
  ) {
    tools.push('getDeliveryQuotes', 'checkInventory');
  }
  return tools;
}

/**
 * Constrained tool-calling supervisor v2:
 *   1. Loads PII-minimized state snapshot & verifies per-order/daily cost caps
 *   2. Runs read-only + policy-validated `proposeActionIntent` inside `ToolLoopAgent` (no side effects in LLM loop!)
 *   3. In `shadow` mode: logs proposals + policy verdicts cleanly without touching orders
 *   4. In `active` mode: hands validated proposals to separate durable `executeValidatedIntent` / BullMQ job
 *   5. On outage, step cap, or policy escalation: routes deterministically to `NEEDS_REVIEW` + alert.
 */
export async function runOrderSupervisorV2(
  input: SupervisorV2Input,
): Promise<SupervisorV2Result> {
  const runId = crypto.randomUUID();
  const traceId = runId;
  const startedAt = Date.now();
  const traceRecorder = input.traceRecorder ?? recordOrderAgentTrace;
  const budgetChecker = input.budgetChecker ?? checkSupervisorCostBudgets;
  const policyConfig = input.policyConfig ?? getDefaultPolicyConfig();

  const rollout = resolveRolloutMode(input.orderId, input.rolloutMode);

  return withAgentSpan(
    'supervisor.v2.run',
    {
      'order.id': input.orderId,
      'merchant.id': input.merchantId,
      'trigger.event': input.triggerEvent,
      'rollout.mode': rollout.effective,
      'prompt.version': ORDER_SUPERVISOR_PROMPT_VERSION,
    },
    async () => {
      const defaults =
        input.readPort && input.executorPort ? null : await resolveDefaultPorts();
      const readPort = input.readPort ?? defaults!.readPort;
      const executorPort = input.executorPort ?? defaults!.executorPort;

      if (rollout.effective === 'off') {
        await executorPort.executeEscalateNeedsReview(
          input.orderId,
          `Supervisor kill switch active (${input.triggerEvent})`,
          traceId,
        );
        return {
          runId,
          traceId,
          orderId: input.orderId,
          promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
          effectiveMode: 'off',
          shadowMode: false,
          outcome: 'killed',
          proposals: [],
          executions: [],
          policyRejectionsCount: 0,
          stepsExecuted: 0,
          usedFallback: false,
          summary: 'SUPERVISOR_MODE=off; escalated directly to NEEDS_REVIEW',
        };
      }

      const initialSnap = await readPort.loadOrderSnapshot(input.orderId);
      if (!initialSnap) {
        return {
          runId,
          traceId,
          orderId: input.orderId,
          promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
          effectiveMode: rollout.effective,
          shadowMode: rollout.shadowMode,
          outcome: 'failed',
          proposals: [],
          executions: [],
          policyRejectionsCount: 0,
          stepsExecuted: 0,
          usedFallback: false,
          summary: `Order ${input.orderId} not found`,
        };
      }

      const ps = initialSnap.policySnapshot;
      if (
        ps.canonicalStatus === 'DELIVERED' ||
        ps.canonicalStatus === 'CANCELLED' ||
        ps.canonicalStatus === 'REFUNDED' ||
        ps.canonicalStatus === 'NEEDS_REVIEW'
      ) {
        return {
          runId,
          traceId,
          orderId: input.orderId,
          promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
          effectiveMode: rollout.effective,
          shadowMode: rollout.shadowMode,
          outcome: 'resolved',
          proposals: [],
          executions: [],
          policyRejectionsCount: 0,
          stepsExecuted: 0,
          usedFallback: false,
          summary: `Skipped terminal/review order (${ps.canonicalStatus})`,
        };
      }

      const budget = await budgetChecker(input.orderId);
      if (!budget.allowed) {
        if (!rollout.shadowMode) {
          await executorPort.executeEscalateNeedsReview(
            input.orderId,
            budget.reason || 'LLM cost budget exceeded',
            traceId,
          );
        }
        return {
          runId,
          traceId,
          orderId: input.orderId,
          promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
          effectiveMode: rollout.effective,
          shadowMode: rollout.shadowMode,
          outcome: 'needs_review',
          proposals: [],
          executions: [],
          policyRejectionsCount: 0,
          stepsExecuted: 0,
          usedFallback: false,
          summary: budget.reason || 'Budget cap exceeded',
        };
      }

      const proposals: ProposedIntentRecord[] = [];
      let stepsExecuted = 0;

      const tools = createSupervisorToolsV2({
        orderId: input.orderId,
        readPort,
        policyConfig,
        proposals,
      });

      const redactedContext = redactPiiFromObject({
        triggerEvent: input.triggerEvent,
        reason: input.reason ?? 'unspecified',
        canonicalStatus: ps.canonicalStatus,
        amountKobo: ps.amountKobo,
        deliveryBudgetKobo: ps.deliveryBudgetKobo,
        zoneLabel: initialSnap.zoneLabel,
        activeDispatchId: ps.activeDispatchId,
        attemptsByKind: ps.attemptsByKind,
        extra: input.untrustedContext ?? {},
      });

      const userPrompt =
        `Goal: Resolve backend order event '${input.triggerEvent}' for orderId=${input.orderId}.\n` +
        wrapUntrustedUserData('order_event_and_snapshot', redactedContext);

      try {
        const llmRun = await runWithModelFallback({
          primaryRole: 'supervisor',
          fallbackRole: 'supervisor_fallback',
          overridePrimary: input.overridePrimaryModel,
          overrideFallback: input.overrideFallbackModel,
          execute: async (model, modelId) => {
            const agent = new ToolLoopAgent({
              id: 'order-exception-supervisor-v2',
              model,
              instructions: ORDER_SUPERVISOR_SYSTEM_PROMPT,
              tools,
              stopWhen: isStepCount(SUPERVISOR_V2_MAX_STEPS),
              telemetry: {
                isEnabled: true,
                recordInputs: false,
                recordOutputs: false,
                functionId: `supervisor.v2.${input.triggerEvent}`,
              },
              prepareStep: async () => {
                const latest = await readPort.loadOrderSnapshot(input.orderId);
                if (!latest) return { activeTools: [] as Array<keyof typeof tools> };
                return {
                  activeTools: allowedToolsForCanonicalStatus(
                    latest.policySnapshot.canonicalStatus,
                    latest.policySnapshot.activeDispatchId,
                  ),
                };
              },
              onStepEnd: async (step) => {
                stepsExecuted = step.stepNumber + 1;
                const lastProp = proposals[proposals.length - 1];
                await traceRecorder({
                  orderId: input.orderId,
                  merchantId: input.merchantId,
                  runId,
                  traceId,
                  promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
                  reasonCode: lastProp?.intent.reasonCode,
                  policyDecision: lastProp?.verdict as unknown as Record<string, unknown>,
                  shadowMode: rollout.shadowMode,
                  triggerEvent: input.triggerEvent,
                  stepNumber: step.stepNumber + 1,
                  modelId,
                  promptSummary: `${input.triggerEvent} (canonical:${ps.canonicalStatus})`,
                  decisionReason: step.text || lastProp?.intent.shortRationale,
                  toolCalls: step.toolCalls ?? [],
                  toolResults: step.toolResults ?? [],
                  providerResponses: step.response ? [step.response] : [],
                  inputTokens: step.usage?.inputTokens ?? 0,
                  outputTokens: step.usage?.outputTokens ?? 0,
                  latencyMs: Date.now() - startedAt,
                  outcome: 'in_progress',
                });
              },
            });

            const res = await agent.generate({ prompt: userPrompt });
            return { text: res.text, steps: res.steps };
          },
        });

        stepsExecuted = Math.max(stepsExecuted, llmRun.steps?.length ?? 0);
        const policyRejections = proposals.filter((p) => !p.verdict.allowed);
        const acceptedProposals = proposals.filter((p) => p.verdict.allowed);
        const escalationPolicyViolation = policyRejections.find(
          (p) => !p.verdict.allowed && p.verdict.shouldEscalate,
        );

        // SHADOW MODE: never execute side effects; log decision + policy comparison only
        if (rollout.shadowMode) {
          await traceRecorder({
            orderId: input.orderId,
            merchantId: input.merchantId,
            runId,
            traceId,
            promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
            reasonCode: acceptedProposals[0]?.intent.reasonCode ?? policyRejections[0]?.intent.reasonCode,
            policyDecision: {
              acceptedCount: acceptedProposals.length,
              rejectedCount: policyRejections.length,
              proposals: acceptedProposals.map((p) => ({
                action: p.intent.action,
                reasonCode: p.intent.reasonCode,
              })),
            },
            shadowMode: true,
            triggerEvent: input.triggerEvent,
            stepNumber: stepsExecuted + 1,
            modelId: llmRun.modelUsed,
            promptSummary: 'shadow_mode_comparison',
            decisionReason: `Shadow proposals: ${acceptedProposals.map((p) => p.intent.action).join(', ') || 'none'}`,
            toolCalls: [],
            toolResults: [],
            inputTokens: 0,
            outputTokens: 0,
            latencyMs: Date.now() - startedAt,
            outcome: 'resolved',
          });

          return {
            runId,
            traceId,
            orderId: input.orderId,
            promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
            effectiveMode: 'shadow',
            shadowMode: true,
            outcome: 'shadow_logged',
            proposals,
            executions: [],
            policyRejectionsCount: policyRejections.length,
            stepsExecuted,
            modelUsed: llmRun.modelUsed,
            usedFallback: llmRun.usedFallback,
            summary: `Shadow mode recorded ${acceptedProposals.length} valid & ${policyRejections.length} rejected proposals`,
          };
        }

        // ACTIVE MODE: run validated proposals in a SEPARATE execution stage outside LLM loop
        const executions: ActionExecutionResult[] = [];
        for (let idx = 0; idx < acceptedProposals.length; idx++) {
          const { intent } = acceptedProposals[idx];
          const attemptKey = crypto
            .createHash('sha256')
            .update(`${traceId}:${idx}:${intent.action}`)
            .digest('hex')
            .slice(0, 24);

          if (input.dispatchExecuteJob) {
            await input.dispatchExecuteJob({
              orderId: input.orderId,
              traceId,
              intent,
              attemptKey,
            });
          } else {
            const execRes = await executeValidatedIntent({
              intent,
              traceId,
              attemptKey,
              port: executorPort,
              policyConfig,
            });
            executions.push(execRes);
          }
        }

        const shouldEscalateDeterministic =
          Boolean(escalationPolicyViolation) ||
          (acceptedProposals.length === 0 && !input.dispatchExecuteJob) ||
          (stepsExecuted >= SUPERVISOR_V2_MAX_STEPS && acceptedProposals.length === 0);

        if (shouldEscalateDeterministic) {
          const escReason =
            escalationPolicyViolation && !escalationPolicyViolation.verdict.allowed
              ? escalationPolicyViolation.verdict.reason
              : stepsExecuted >= SUPERVISOR_V2_MAX_STEPS
                ? `Step cap (${SUPERVISOR_V2_MAX_STEPS}) reached without a valid action proposal`
                : `No valid recovery action proposed for ${input.triggerEvent}`;
          await executorPort.executeEscalateNeedsReview(input.orderId, escReason, traceId);

          const finalOutcome: AgentTraceOutcome =
            stepsExecuted >= SUPERVISOR_V2_MAX_STEPS ? 'step_cap_hit' : 'needs_review';
          await traceRecorder({
            orderId: input.orderId,
            merchantId: input.merchantId,
            runId,
            traceId,
            promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
            reasonCode: policyRejections[0]?.intent.reasonCode ?? 'AMBIGUOUS_PROVIDER_STATE',
            shadowMode: false,
            triggerEvent: input.triggerEvent,
            stepNumber: stepsExecuted + 1,
            modelId: llmRun.modelUsed,
            decisionReason: escReason,
            toolCalls: [],
            toolResults: [],
            inputTokens: 0,
            outputTokens: 0,
            latencyMs: Date.now() - startedAt,
            outcome: finalOutcome,
          });

          return {
            runId,
            traceId,
            orderId: input.orderId,
            promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
            effectiveMode: 'active',
            shadowMode: false,
            outcome: finalOutcome,
            proposals,
            executions,
            policyRejectionsCount: policyRejections.length,
            stepsExecuted,
            modelUsed: llmRun.modelUsed,
            usedFallback: llmRun.usedFallback,
            summary: escReason,
          };
        }

        const escalatedByExecution =
          acceptedProposals.some((p) => p.intent.action === 'ESCALATE_NEEDS_REVIEW') ||
          executions.some((e) => !e.executed);

        if (executions.some((e) => !e.executed) && !acceptedProposals.some((p) => p.intent.action === 'ESCALATE_NEEDS_REVIEW')) {
          await executorPort.executeEscalateNeedsReview(
            input.orderId,
            executions.find((e) => !e.executed)?.error || 'Execution stage failed',
            traceId,
          );
        }

        const outcome: AgentTraceOutcome = escalatedByExecution ? 'needs_review' : 'resolved';
        await traceRecorder({
          orderId: input.orderId,
          merchantId: input.merchantId,
          runId,
          traceId,
          promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
          reasonCode: acceptedProposals[0]?.intent.reasonCode,
          shadowMode: false,
          triggerEvent: input.triggerEvent,
          stepNumber: stepsExecuted + 1,
          modelId: llmRun.modelUsed,
          decisionReason: acceptedProposals.map((p) => p.intent.shortRationale).join(' | '),
          toolCalls: [],
          toolResults: [],
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: Date.now() - startedAt,
          outcome,
        });

        return {
          runId,
          traceId,
          orderId: input.orderId,
          promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
          effectiveMode: 'active',
          shadowMode: false,
          outcome,
          proposals,
          executions,
          policyRejectionsCount: policyRejections.length,
          stepsExecuted,
          modelUsed: llmRun.modelUsed,
          usedFallback: llmRun.usedFallback,
          summary: llmRun.text || `Completed ${acceptedProposals.map((p) => p.intent.action).join(', ')}`,
        };
      } catch (err) {
        // Deterministic degradation when all LLM providers are down -> NEEDS_REVIEW + alert
        const msg = err instanceof Error ? err.message : String(err);
        const reason = `All models unavailable or errored on ${input.triggerEvent}: ${msg}`;
        if (!rollout.shadowMode) {
          await executorPort.executeEscalateNeedsReview(input.orderId, reason, traceId);
        }
        await traceRecorder({
          orderId: input.orderId,
          merchantId: input.merchantId,
          runId,
          traceId,
          promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
          reasonCode: 'MODEL_OUTAGE_FALLBACK',
          shadowMode: rollout.shadowMode,
          triggerEvent: input.triggerEvent,
          stepNumber: stepsExecuted + 1,
          modelId: 'unavailable',
          decisionReason: reason,
          toolCalls: [],
          toolResults: [],
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: Date.now() - startedAt,
          outcome: 'needs_review',
        });

        return {
          runId,
          traceId,
          orderId: input.orderId,
          promptVersion: ORDER_SUPERVISOR_PROMPT_VERSION,
          effectiveMode: rollout.effective,
          shadowMode: rollout.shadowMode,
          outcome: 'needs_review',
          proposals,
          executions: [],
          policyRejectionsCount: 0,
          stepsExecuted,
          usedFallback: false,
          summary: reason,
        };
      }
    },
  );
}

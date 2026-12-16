import { sql, jsonb } from '@ace/shared/clients';
import { logger } from '@ace/shared/logger.js';
import { recordTokenUsage } from '@ace/shared/tokenLedger.js';
import { getLiveUsdNgnRate } from '@ace/shared/fxService.js';
import { estimateModelCostUsd } from './config/providers.js';

export type AgentTraceOutcome =
  | 'in_progress'
  | 'resolved'
  | 'needs_review'
  | 'failed'
  | 'step_cap_hit';

export interface AgentStepTraceInput {
  orderId: string;
  merchantId: string;
  runId: string;
  traceId?: string;
  promptVersion?: string;
  reasonCode?: string;
  policyDecision?: Record<string, unknown>;
  shadowMode?: boolean;
  triggerEvent: string;
  stepNumber: number;
  modelId: string;
  promptSummary?: string;
  decisionReason?: string;
  toolCalls: unknown[];
  toolResults: unknown[];
  providerResponses?: unknown[];
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  outcome: AgentTraceOutcome;
}

/**
 * Persists a single supervisor decision step or final outcome into `order_agent_traces`
 * and updates `tokenLedger` for per-order and per-merchant cost tracking.
 * Designed never to throw back into agent execution on logging hiccups.
 */
export async function recordOrderAgentTrace(
  trace: AgentStepTraceInput,
): Promise<void> {
  const costUsd = estimateModelCostUsd(
    trace.modelId,
    trace.inputTokens,
    trace.outputTokens,
  );
  let costNgn = 0;
  try {
    const usdNgnRate = await getLiveUsdNgnRate();
    costNgn = Math.round(costUsd * usdNgnRate * 100) / 100;
  } catch (fxErr) {
    logger.warn(
      '[ai-sdk/telemetry] Live USD/NGN rate unavailable; skipping NGN conversion for trace',
      {
        orderId: trace.orderId,
        err: fxErr instanceof Error ? fxErr.message : String(fxErr),
      },
    );
  }

  try {
    await sql`
      INSERT INTO order_agent_traces (
        order_id, merchant_id, run_id, trace_id, prompt_version, reason_code,
        policy_decision, shadow_mode, trigger_event, step_number, model_id,
        prompt_summary, decision_reason, tool_calls, tool_results, provider_responses,
        input_tokens, output_tokens, estimated_cost_usd, estimated_cost_ngn,
        latency_ms, outcome
      ) VALUES (
        ${trace.orderId}::uuid,
        ${trace.merchantId}::uuid,
        ${trace.runId}::uuid,
        ${trace.traceId ?? trace.runId},
        ${trace.promptVersion ?? null},
        ${trace.reasonCode ?? null},
        ${trace.policyDecision ? jsonb(trace.policyDecision) : null},
        ${Boolean(trace.shadowMode)},
        ${trace.triggerEvent},
        ${trace.stepNumber},
        ${trace.modelId},
        ${trace.promptSummary ?? null},
        ${trace.decisionReason ?? null},
        ${jsonb(trace.toolCalls)},
        ${jsonb(trace.toolResults)},
        ${jsonb(trace.providerResponses ?? [])},
        ${Math.max(0, Math.floor(trace.inputTokens))},
        ${Math.max(0, Math.floor(trace.outputTokens))},
        ${costUsd},
        ${costNgn},
        ${Math.max(0, Math.floor(trace.latencyMs))},
        ${trace.outcome}
      )
    `;

    const totalTokens = Math.max(0, trace.inputTokens + trace.outputTokens);
    if (totalTokens > 0) {
      await recordTokenUsage(
        trace.merchantId,
        'order_exception_supervisor',
        totalTokens,
        costNgn > 0 ? costNgn : 0.01,
        {
          orderId: trace.orderId,
          runId: trace.runId,
          stepNumber: trace.stepNumber,
          modelId: trace.modelId,
          outcome: trace.outcome,
        },
      );
    }
  } catch (err) {
    logger.warn('[ai-sdk/telemetry] Failed to persist order agent trace', {
      orderId: trace.orderId,
      runId: trace.runId,
      err: err instanceof Error ? err.message : String(err),
    });
  }
}

export interface EscalationAlertPayload {
  orderId: string;
  merchantId: string;
  customerId: string;
  reason: string;
  triggerEvent: string;
  runId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Dispatches an operator alert when an order escalates to `needs_review`:
 *   1. Inserts a durable `escalations` DB record (always available in admin views).
 *   2. Posts to Slack webhook if `SLACK_WEBHOOK_URL` is configured.
 *   3. Posts to Telegram bot chat if `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID` are configured.
 */
export async function sendNeedsReviewAlert(
  payload: EscalationAlertPayload,
): Promise<{ channels: string[] }> {
  const sentChannels: string[] = [];
  const text =
    `[BIBLIO NEEDS_REVIEW] Order ${payload.orderId} (Merchant: ${payload.merchantId})\n` +
    `Trigger: ${payload.triggerEvent}\n` +
    `Reason: ${payload.reason}`;

  // 1. Durable DB escalation record
  try {
    await sql`
      INSERT INTO escalations (merchant_id, customer_id, reason, context, resolved)
      VALUES (
        ${payload.merchantId}::uuid,
        ${payload.customerId},
        ${payload.reason},
        ${jsonb({
          orderId: payload.orderId,
          triggerEvent: payload.triggerEvent,
          runId: payload.runId ?? null,
          ...(payload.metadata ?? {}),
        })},
        false
      )
    `;
    sentChannels.push('db_escalations');
  } catch (err) {
    logger.warn('[ai-sdk/alert] Failed writing escalations table', {
      orderId: payload.orderId,
      err: err instanceof Error ? err.message : String(err),
    });
  }

  // 2. Slack Webhook (optional)
  const slackUrl = process.env.SLACK_WEBHOOK_URL;
  if (slackUrl) {
    try {
      const res = await fetch(slackUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) sentChannels.push('slack');
    } catch (err) {
      logger.warn('[ai-sdk/alert] Slack webhook alert failed', { orderId: payload.orderId, err });
    }
  }

  // 3. Telegram Bot API (optional)
  const tgToken = process.env.TELEGRAM_BOT_TOKEN;
  const tgChatId = process.env.TELEGRAM_CHAT_ID;
  if (tgToken && tgChatId) {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${tgToken}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: tgChatId, text }),
          signal: AbortSignal.timeout(5000),
        },
      );
      if (res.ok) sentChannels.push('telegram');
    } catch (err) {
      logger.warn('[ai-sdk/alert] Telegram alert failed', { orderId: payload.orderId, err });
    }
  }

  logger.warn('[ai-sdk/alert] Order escalated to needs_review', {
    orderId: payload.orderId,
    channels: sentChannels,
    reason: payload.reason,
  });

  return { channels: sentChannels };
}

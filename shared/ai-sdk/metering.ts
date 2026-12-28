import { sql, jsonb } from "@ace/shared/clients";
import { logger } from "@ace/shared/logger.js";
import { recordTokenUsage } from "@ace/shared/tokenLedger.js";
import { getLiveUsdNgnRate } from "@ace/shared/fxService.js";
import { estimateModelCostUsd } from "./config/providers.js";

export interface LlmCallMeterInput {
  merchantId: string;
  conversationId?: string | null;
  feature: string;
  provider: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  latencyMs?: number;
  metadata?: Record<string, unknown>;
}

export interface LlmCallMeterResult {
  costUsd: number;
  costNgn: number;
  totalTokens: number;
}

/**
 * Unified model-call metering helper (D6 / Admin Spec §12).
 * Records every LLM/transcription call with exact model, in/out/cached tokens,
 * USD cost, and live NGN cost into `llm_usage_ledger` and deducts `token_ledgers`.
 * Never throws back into user-facing flows on transient DB hiccups.
 */
export async function recordLlmCall(input: LlmCallMeterInput): Promise<LlmCallMeterResult> {
  const inTok = Math.max(0, Math.floor(input.inputTokens || 0));
  const outTok = Math.max(0, Math.floor(input.outputTokens || 0));
  const cachedTok = Math.max(0, Math.floor(input.cachedTokens || 0));
  const totalTokens = inTok + outTok;

  const qualifiedModelKey = input.modelId.includes(":") ? input.modelId : `${input.provider}:${input.modelId}`;
  const costUsd = estimateModelCostUsd(qualifiedModelKey, inTok, outTok);
  let costNgn = 0;
  try {
    const fxRate = await getLiveUsdNgnRate();
    costNgn = Math.round(costUsd * fxRate * 100) / 100;
  } catch {
    costNgn = Math.round(costUsd * 1500 * 100) / 100;
  }

  try {
    await sql`
      INSERT INTO llm_usage_ledger (
        merchant_id, conversation_id, feature, provider, model_id,
        input_tokens, output_tokens, cached_tokens, cost_usd, cost_ngn,
        latency_ms, metadata
      ) VALUES (
        ${input.merchantId}::uuid,
        ${input.conversationId ?? null},
        ${input.feature},
        ${input.provider},
        ${input.modelId},
        ${inTok},
        ${outTok},
        ${cachedTok},
        ${costUsd},
        ${costNgn},
        ${Math.max(0, Math.floor(input.latencyMs || 0))},
        ${jsonb(input.metadata ?? {})}
      )
    `;
  } catch (err) {
    logger.warn("[ai-sdk/metering] Failed to write llm_usage_ledger (migration 012 may not be applied yet)", {
      merchantId: input.merchantId,
      feature: input.feature,
      err: err instanceof Error ? err.message : String(err),
    });
  }

  if (totalTokens > 0) {
    await recordTokenUsage(
      input.merchantId,
      input.feature,
      totalTokens,
      costNgn > 0 ? costNgn : 0.01,
      {
        provider: input.provider,
        modelId: input.modelId,
        inputTokens: inTok,
        outputTokens: outTok,
        cachedTokens: cachedTok,
        costUsd,
        conversationId: input.conversationId ?? null,
        ...(input.metadata ?? {}),
      },
    ).catch(() => {});
  }

  return { costUsd, costNgn, totalTokens };
}

/**
 * Wraps any direct Groq/OpenAI SDK `chat.completions.create` call with automatic
 * non-blocking `llm_usage_ledger` metering (D6 / Admin Spec §12).
 */
export async function meterGroqChatCompletion<
  T extends {
    model?: string;
    usage?: {
      prompt_tokens?: number | null;
      completion_tokens?: number | null;
      prompt_tokens_details?: { cached_tokens?: number | null } | null;
    } | null;
  },
>(
  meta: { merchantId: string; feature: string; conversationId?: string | null; provider?: string },
  exec: () => PromiseLike<T>,
): Promise<T> {
  const startedAt = Date.now();
  const completion = await exec();
  const inTok = completion?.usage?.prompt_tokens ?? 0;
  const outTok = completion?.usage?.completion_tokens ?? 0;
  const cachedTok = completion?.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const isValidUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(meta.merchantId || "");
  if (isValidUuid) {
    await recordLlmCall({
      merchantId: meta.merchantId,
      conversationId: meta.conversationId ?? null,
      feature: meta.feature,
      provider: meta.provider || "groq",
      modelId: completion?.model || "llama-3.3-70b-versatile",
      inputTokens: inTok,
      outputTokens: outTok,
      cachedTokens: cachedTok,
      latencyMs: Date.now() - startedAt,
    }).catch(() => {});
  }
  return completion;
}

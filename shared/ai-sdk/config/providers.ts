import { createGroq } from '@ai-sdk/groq';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { LanguageModel } from 'ai';

export type ModelProviderName = 'groq' | 'anthropic' | 'google';

export type ModelRole =
  | 'supervisor'
  | 'supervisor_fallback'
  | 'negotiator'
  | 'structured'
  | 'fast'
  | 'vision';

export interface ModelSpec {
  provider: ModelProviderName;
  modelId: string;
}

const groqProvider = createGroq({
  apiKey: process.env.GROQ_API_KEY || '',
});

const anthropicProvider = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY || '',
});

const googleProvider = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY || '',
});

function parseModelEnv(raw: string | undefined, fallback: ModelSpec): ModelSpec {
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const prov = trimmed.slice(0, colonIdx).toLowerCase() as ModelProviderName;
    const id = trimmed.slice(colonIdx + 1);
    if ((prov === 'groq' || prov === 'anthropic' || prov === 'google') && id) {
      return { provider: prov, modelId: id };
    }
  }
  return { provider: fallback.provider, modelId: trimmed };
}

/**
 * One-line provider/model configuration resolved from environment variables.
 * Swapping primary/fallback providers requires changing only env vars or this map.
 */
export function getModelRegistry(): Record<ModelRole, ModelSpec> {
  const supervisorPrimary = parseModelEnv(
    process.env.AI_SUPERVISOR_MODEL || process.env.GROQ_MODEL,
    { provider: 'groq', modelId: 'llama-3.3-70b-versatile' },
  );

  const hasValidAnthropicKey = Boolean(process.env.ANTHROPIC_API_KEY?.startsWith('sk-ant-'));
  const fallbackDefault: ModelSpec = hasValidAnthropicKey
    ? { provider: 'anthropic', modelId: 'claude-sonnet-4-5-20250929' }
    : { provider: 'google', modelId: 'gemini-3.5-flash-lite' };

  const supervisorFallback = parseModelEnv(
    process.env.AI_FALLBACK_MODEL,
    fallbackDefault,
  );

  return {
    supervisor: supervisorPrimary,
    supervisor_fallback: supervisorFallback,
    fast: parseModelEnv(
      process.env.AI_FAST_MODEL,
      supervisorPrimary.provider === 'groq'
        ? { provider: 'groq', modelId: 'llama-3.1-8b-instant' }
        : supervisorPrimary.provider === 'anthropic'
        ? { provider: 'anthropic', modelId: 'claude-haiku-4-5-20251001' }
        : supervisorPrimary,
    ),
    structured: parseModelEnv(process.env.AI_STRUCTURED_MODEL, supervisorPrimary),
    negotiator: parseModelEnv(process.env.AI_NEGOTIATOR_MODEL, supervisorPrimary),
    vision: parseModelEnv(
      process.env.AI_VISION_MODEL || process.env.GEMINI_VISION_MODEL,
      !(process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY) && hasValidAnthropicKey
        ? { provider: 'anthropic', modelId: 'claude-sonnet-4-5-20250929' }
        : { provider: 'google', modelId: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite' },
    ),
  };
}

export function resolveLanguageModel(spec: ModelSpec): LanguageModel {
  switch (spec.provider) {
    case 'groq':
      return groqProvider(spec.modelId);
    case 'anthropic':
      return anthropicProvider(spec.modelId);
    case 'google':
      return googleProvider(spec.modelId);
  }
}

export function getModelForRole(role: ModelRole = 'supervisor'): {
  model: LanguageModel;
  spec: ModelSpec;
  fullId: string;
} {
  const spec = getModelRegistry()[role];
  return {
    model: resolveLanguageModel(spec),
    spec,
    fullId: `${spec.provider}:${spec.modelId}`,
  };
}

export function isProviderAvailable(provider: ModelProviderName): boolean {
  switch (provider) {
    case 'groq':
      return Boolean(process.env.GROQ_API_KEY);
    case 'anthropic':
      return Boolean(process.env.ANTHROPIC_API_KEY?.startsWith('sk-ant-'));
    case 'google':
      return Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY);
  }
}

/** Blended token pricing estimates in USD per 1M tokens for cost observability. */
export function estimateModelCostUsd(
  fullModelId: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const ratesPer1M: Record<string, { inUsd: number; outUsd: number }> = {
    'groq:llama-3.3-70b-versatile': { inUsd: 0.59, outUsd: 0.79 },
    'groq:llama-3.1-8b-instant': { inUsd: 0.05, outUsd: 0.08 },
    'groq:openai/gpt-oss-120b': { inUsd: 0.33, outUsd: 0.71 },
    'groq:openai/gpt-oss-20b': { inUsd: 0.17, outUsd: 0.36 },
    'anthropic:claude-sonnet-4-5-20250929': { inUsd: 3.0, outUsd: 15.0 },
    'anthropic:claude-haiku-4-5-20251001': { inUsd: 1.0, outUsd: 5.0 },
    'google:gemini-3.5-flash-lite': { inUsd: 0.30, outUsd: 2.50 },
    'google:gemini-3.8-flash': { inUsd: 1.50, outUsd: 7.50 },
    'google:gemini-3.5-flash': { inUsd: 0.50, outUsd: 3.00 },
    'google:gemini-2.5-flash': { inUsd: 0.15, outUsd: 0.6 },
  };
  const rate = ratesPer1M[fullModelId] ?? { inUsd: 0.59, outUsd: 0.79 };
  const cost =
    (Math.max(0, inputTokens) / 1_000_000) * rate.inUsd +
    (Math.max(0, outputTokens) / 1_000_000) * rate.outUsd;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export interface FallbackRunOptions<T> {
  primaryRole?: ModelRole;
  fallbackRole?: ModelRole;
  overridePrimary?: LanguageModel;
  overrideFallback?: LanguageModel;
  execute: (model: LanguageModel, modelId: string, usedFallback: boolean) => Promise<T>;
}

/**
 * Executes an AI SDK call using the primary model and automatically fails over
 * to the configured fallback model when the primary provider throws an error.
 */
export async function runWithModelFallback<T>(
  options: FallbackRunOptions<T>,
): Promise<T & { modelUsed: string; usedFallback: boolean }> {
  const primary = options.overridePrimary
    ? { model: options.overridePrimary, spec: { provider: 'groq' as const, modelId: 'override-primary' }, fullId: 'override:primary' }
    : getModelForRole(options.primaryRole ?? 'supervisor');

  try {
    const result = await options.execute(primary.model, primary.fullId, false);
    return { ...result, modelUsed: primary.fullId, usedFallback: false };
  } catch (primaryErr) {
    const fallbackSpec = getModelRegistry()[options.fallbackRole ?? 'supervisor_fallback'];
    const canFallback =
      Boolean(options.overrideFallback) ||
      (isProviderAvailable(fallbackSpec.provider) &&
        `${fallbackSpec.provider}:${fallbackSpec.modelId}` !== primary.fullId);

    if (!canFallback) {
      throw primaryErr;
    }

    const fallbackModel = options.overrideFallback ?? resolveLanguageModel(fallbackSpec);
    const fallbackId = options.overrideFallback
      ? 'override:fallback'
      : `${fallbackSpec.provider}:${fallbackSpec.modelId}`;

    const result = await options.execute(fallbackModel, fallbackId, true);
    return { ...result, modelUsed: fallbackId, usedFallback: true };
  }
}

import { generateText, Output, type LanguageModel } from 'ai';
import type { ZodType } from 'zod';
import { runWithModelFallback, type ModelRole } from './config/providers.js';
import { recordLlmCall } from './metering.js';

export interface StructuredOutputRequest<T> {
  schema: ZodType<T>;
  prompt: string;
  system?: string;
  imageBase64?: string;
  role?: ModelRole;
  maxOutputTokens?: number;
  schemaName?: string;
  schemaDescription?: string;
  overrideModel?: LanguageModel;
  overrideFallback?: LanguageModel;
  metering?: {
    merchantId: string;
    feature: string;
    conversationId?: string | null;
  };
}

export interface StructuredOutputResult<T> {
  object: T;
  modelUsed: string;
  usedFallback: boolean;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Generates schema-validated structured JSON using AI SDK v7 `generateText` + `Output.object`,
 * replacing ad-hoc `JSON.parse(freeText)` wrappers across services.
 */
export async function generateStructuredObject<T>(
  request: StructuredOutputRequest<T>,
): Promise<StructuredOutputResult<T>> {
  const startedAt = Date.now();
  const result = await runWithModelFallback({
    primaryRole: request.role ?? 'structured',
    fallbackRole: 'supervisor_fallback',
    overridePrimary: request.overrideModel,
    overrideFallback: request.overrideFallback,
    execute: async (model, modelId) => {
      const resolvedMaxOutputTokens =
        request.maxOutputTokens ?? (/gpt-oss/i.test(modelId) ? 2048 : undefined);
      const cleanImage = request.imageBase64
        ? request.imageBase64.startsWith('data:')
          ? request.imageBase64
          : `data:image/jpeg;base64,${request.imageBase64}`
        : undefined;

      const callOptions = cleanImage
        ? {
            model,
            system: request.system,
            messages: [
              {
                role: 'user' as const,
                content: [
                  { type: 'text' as const, text: request.prompt },
                  { type: 'image' as const, image: cleanImage },
                ],
              },
            ],
            ...(resolvedMaxOutputTokens !== undefined ? { maxOutputTokens: resolvedMaxOutputTokens } : {}),
            output: Output.object({
              schema: request.schema,
              name: request.schemaName,
              description: request.schemaDescription,
            }),
            telemetry: {
              isEnabled: true,
              functionId: request.schemaName || 'structured_output',
            },
          }
        : {
            model,
            system: request.system,
            prompt: request.prompt,
            ...(resolvedMaxOutputTokens !== undefined ? { maxOutputTokens: resolvedMaxOutputTokens } : {}),
            output: Output.object({
              schema: request.schema,
              name: request.schemaName,
              description: request.schemaDescription,
            }),
            telemetry: {
              isEnabled: true,
              functionId: request.schemaName || 'structured_output',
            },
          };

      const response = await generateText(callOptions);
      return {
        object: response.output as T,
        inputTokens: response.usage?.inputTokens ?? 0,
        outputTokens: response.usage?.outputTokens ?? 0,
      };
    },
  });

  if (request.metering?.merchantId) {
    const provider = result.modelUsed.split(':')[0] || 'unknown';
    await recordLlmCall({
      merchantId: request.metering.merchantId,
      conversationId: request.metering.conversationId ?? null,
      feature: request.metering.feature,
      provider,
      modelId: result.modelUsed,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs: Date.now() - startedAt,
    }).catch(() => {});
  }

  return {
    object: result.object,
    modelUsed: result.modelUsed,
    usedFallback: result.usedFallback,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  };
}

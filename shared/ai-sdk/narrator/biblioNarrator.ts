import { generateText } from 'ai';
import { getModelForRole, isProviderAvailable } from '../config/providers.js';
import { BIBLIO_NARRATOR_SYSTEM_PROMPT } from '../prompts/biblioNarrator.prompt.js';
import { redactPiiFromObject, wrapUntrustedUserData } from '../security/promptSecurity.js';

export interface NarrateStepInput {
  stage: 'thinking' | 'routing' | 'tool_execution' | 'synthesis';
  routeName?: string;
  toolName?: string;
  args?: Record<string, unknown>;
  userIntentSummary?: string;
}

/**
 * Uses a fast background model via Vercel AI SDK to describe the *actual live action*
 * Biblio is executing right now based on real runtime context/tool arguments,
 * replacing hardcoded lookup dictionaries. Degrades gracefully if offline/unkeyed.
 */
export async function narrateLiveBiblioStep(input: NarrateStepInput): Promise<string> {
  const sanitizedArgs = redactPiiFromObject(input.args ?? {});
  const contextPayload = {
    stage: input.stage,
    route: input.routeName,
    tool: input.toolName,
    args: sanitizedArgs,
    requestSnippet: input.userIntentSummary
      ? String(input.userIntentSummary).slice(0, 120)
      : undefined,
  };

  const { model, spec } = getModelForRole('fast');
  if (isProviderAvailable(spec.provider)) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1400);
      try {
        const isReasoningModel = /gpt-oss/i.test(spec.modelId);
        const res = await generateText({
          model,
          system: BIBLIO_NARRATOR_SYSTEM_PROMPT,
          prompt: wrapUntrustedUserData('biblio_live_step', contextPayload),
          maxOutputTokens: isReasoningModel ? 512 : 60,
          temperature: 0.2,
          abortSignal: controller.signal,
          telemetry: {
            isEnabled: true,
            recordInputs: false,
            functionId: 'biblio.live_step_narrator',
          },
        });
        const clean = res.text.replace(/[\r\n]+/g, ' ').replace(/^"|"$/g, '').trim();
        if (clean.length >= 4 && clean.length <= 80) {
          return clean.endsWith('...') ? clean : `${clean}...`;
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Non-blocking narrator timeout/outage falls through to context-derived fallback below
    }
  }

  // Dynamic fallback derived from live runtime parameters (not a static route map)
  if (input.stage === 'thinking') return 'Understanding your request...';
  if (input.stage === 'synthesis') return 'Putting together your response...';
  if (input.toolName) {
    const argPreview = Object.values((sanitizedArgs as Record<string, unknown>) || {})
      .find((v) => typeof v === 'string' && v.length > 1 && v.length < 35);
    const verb = input.toolName.replace(/_/g, ' ');
    return argPreview ? `Working on ${verb}: ${argPreview}...` : `Working on ${verb}...`;
  }
  if (input.routeName) {
    return `Preparing ${input.routeName.replace(/^route_to_/, '').replace(/_/g, ' ')} tools...`;
  }
  return 'Working on next step...';
}

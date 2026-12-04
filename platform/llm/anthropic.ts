/**
 * Claude API provider (`@anthropic-ai/sdk`). Credentials from the environment.
 * - reasoning: beta.messages with server-side fallbacks, adaptive thinking and the manifest's effort.
 * - fast: messages.create without thinking or output_config.
 * Never temperature / top_p / top_k / budget_tokens.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { LlmClient, LlmRequest, LlmResponse, ModelTier } from '../contracts.ts';
import { costUsd, type ModelsConfig } from '../models.ts';

export const SERVER_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** The minimum `Message` and `BetaMessage` share to build the response. */
interface ApiMessage {
  content: unknown[];
  stop_reason: string | null;
  model: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
  };
}

export function toLlmResponse(message: ApiMessage, models: ModelsConfig, tier: ModelTier, startedAt: number): LlmResponse {
  const inputTokens =
    message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0) + (message.usage.cache_read_input_tokens ?? 0);
  const outputTokens = message.usage.output_tokens;
  return {
    // As is: includes thinking blocks, which must be sent back on the next turn.
    content: message.content as Anthropic.ContentBlockParam[],
    stopReason: message.stop_reason ?? 'end_turn',
    model: message.model,
    usage: { inputTokens, outputTokens },
    costUsd: costUsd(models, tier, inputTokens, outputTokens),
    latencyMs: Date.now() - startedAt,
  };
}

/** Turns SDK errors (by class, from most to least specific) into a clear message. */
export function explainApiError(err: unknown, providerName: string): Error {
  const detail = err instanceof Error ? err.message : String(err);
  let message: string;
  if (err instanceof Anthropic.AuthenticationError) message = `invalid credentials (401). Check the provider configuration.`;
  else if (err instanceof Anthropic.PermissionDeniedError) message = `no permission for this model or resource (403): ${detail}`;
  else if (err instanceof Anthropic.NotFoundError) message = `model or resource not found (404): ${detail}`;
  else if (err instanceof Anthropic.RateLimitError) message = `rate limit reached (429). Wait a few seconds and try again.`;
  else if (err instanceof Anthropic.BadRequestError) message = `request rejected (400): ${detail}`;
  else if (err instanceof Anthropic.InternalServerError) message = `service error (${err.status}): ${detail}`;
  else if (err instanceof Anthropic.APIConnectionTimeoutError) message = `timed out while calling the model.`;
  else if (err instanceof Anthropic.APIConnectionError) message = `could not connect: ${detail}`;
  else if (err instanceof Anthropic.APIError) message = `API error ${err.status ?? ''}: ${detail}`;
  else return err instanceof Error ? err : new Error(detail);
  return new Error(`${providerName}: ${message}`, { cause: err });
}

export function createAnthropicClient(models: ModelsConfig): LlmClient {
  const client = new Anthropic();
  const modelFor = (tier: ModelTier) => models.tiers[tier].anthropic;

  return {
    provider: 'anthropic',
    label: `Claude API · ${modelFor('reasoning')}`,
    modelFor,
    registerMock() {
      // Scripts are only used in simulated mode.
    },

    async complete(request: LlmRequest): Promise<LlmResponse> {
      const model = modelFor(request.tier);
      const startedAt = Date.now();
      try {
        if (request.tier === 'reasoning') {
          const params: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming = {
            model,
            max_tokens: request.maxTokens,
            system: request.system,
            messages: request.messages as Anthropic.Beta.Messages.BetaMessageParam[],
            tools: request.tools as Anthropic.Beta.Messages.BetaTool[],
            thinking: { type: 'adaptive' },
            ...(request.effort ? { output_config: { effort: request.effort } } : {}),
            betas: [SERVER_FALLBACK_BETA],
            fallbacks: 'default',
          };
          const message = await client.beta.messages.create(params);
          return toLlmResponse(message, models, request.tier, startedAt);
        }

        const message = await client.messages.create({
          model,
          max_tokens: request.maxTokens,
          system: request.system,
          messages: request.messages,
          tools: request.tools,
        });
        return toLlmResponse(message, models, request.tier, startedAt);
      } catch (err) {
        throw explainApiError(err, 'Claude API');
      }
    },
  };
}

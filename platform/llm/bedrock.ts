/**
 * Claude on Amazon Bedrock provider (Mantle client, Messages API).
 * Same parameters as the Claude API but WITHOUT betas or fallbacks (they do not exist on Bedrock).
 * Credentials: the standard AWS chain.
 */
import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import type { LlmClient, LlmRequest, LlmResponse, ModelTier } from '../contracts.ts';
import type { ModelsConfig } from '../models.ts';
import { explainApiError, toLlmResponse } from './anthropic.ts';

export function createBedrockClient(models: ModelsConfig): LlmClient {
  const awsRegion = models.bedrock.region ?? process.env.AWS_REGION;
  const client = new AnthropicBedrockMantle({ awsRegion });
  const modelFor = (tier: ModelTier) => models.tiers[tier].bedrock;

  return {
    provider: 'bedrock',
    label: `Amazon Bedrock · ${modelFor('reasoning')}`,
    modelFor,
    registerMock() {
      // Scripts are only used in simulated mode.
    },

    async complete(request: LlmRequest): Promise<LlmResponse> {
      const model = modelFor(request.tier);
      const startedAt = Date.now();
      try {
        const message = await client.messages.create({
          model,
          max_tokens: request.maxTokens,
          system: request.system,
          messages: request.messages,
          tools: request.tools,
          ...(request.tier === 'reasoning'
            ? {
                thinking: { type: 'adaptive' as const },
                ...(request.effort ? { output_config: { effort: request.effort } } : {}),
              }
            : {}),
        });
        return toLlmResponse(message, models, request.tier, startedAt);
      } catch (err) {
        throw explainApiError(err, `Amazon Bedrock (${awsRegion ?? 'no region'})`);
      }
    },
  };
}

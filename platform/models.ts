/** config/models.yaml: agents ask for a tier; the model and its price are resolved here. */
import { join } from 'node:path';
import type { LlmProviderId, ModelTier } from './contracts.ts';
import { readYamlFile } from './util.ts';

export interface TierConfig {
  anthropic: string;
  bedrock: string;
  /** USD per million tokens. */
  pricing: { input: number; output: number };
}

export interface ModelsConfig {
  tiers: Record<ModelTier, TierConfig>;
  bedrock: { region?: string };
}

export function loadModelsConfig(rootDir: string): ModelsConfig {
  const path = join(rootDir, 'config', 'models.yaml');
  const raw = readYamlFile(path) ?? {};
  const tier = (name: ModelTier): TierConfig => {
    const t = raw.tiers?.[name];
    if (!t?.anthropic || !t?.bedrock) throw new Error(`${path}: the "${name}" tier with anthropic and bedrock is missing`);
    return {
      anthropic: String(t.anthropic),
      bedrock: String(t.bedrock),
      pricing: { input: Number(t.pricing?.input ?? 0), output: Number(t.pricing?.output ?? 0) },
    };
  };
  return {
    tiers: { reasoning: tier('reasoning'), fast: tier('fast') },
    bedrock: { region: raw.bedrock?.region ? String(raw.bedrock.region) : undefined },
  };
}

/** Simulated mode uses the Anthropic API IDs so that the labels are realistic. */
export function modelIdFor(models: ModelsConfig, provider: LlmProviderId, tier: ModelTier): string {
  return provider === 'bedrock' ? models.tiers[tier].bedrock : models.tiers[tier].anthropic;
}

export function costUsd(models: ModelsConfig, tier: ModelTier, inputTokens: number, outputTokens: number): number {
  const { pricing } = models.tiers[tier];
  return (inputTokens / 1e6) * pricing.input + (outputTokens / 1e6) * pricing.output;
}

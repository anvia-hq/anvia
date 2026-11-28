import type { ModelContextLimits } from "@anvia/core/completion";
import type { ModelId } from "@anvia/core/model-listing";

export type KnownAnthropicCompletionModelId =
  | "claude-3-5-sonnet-20240620"
  | "claude-3-5-sonnet-20241022"
  | "claude-3-7-sonnet-20250219"
  | "claude-3-haiku-20240307"
  | "claude-3-opus-20240229"
  | "claude-3-sonnet-20240229"
  | "claude-fable-5"
  | "claude-fable-5-1"
  | "claude-fable-5-2"
  | "claude-haiku-4-5"
  | "claude-haiku-4-5-20251001"
  | "claude-haiku-5-5"
  | "claude-mythos-5"
  | "claude-mythos-5-1"
  | "claude-mythos-5-2"
  | "claude-mythos-preview"
  | "claude-opus-4-0"
  | "claude-opus-4-1"
  | "claude-opus-4-1-20250805"
  | "claude-opus-4-20250514"
  | "claude-opus-4-5"
  | "claude-opus-4-5-20251101"
  | "claude-opus-4-6"
  | "claude-opus-4-7"
  | "claude-opus-4-8"
  | "claude-opus-5"
  | "claude-opus-5-5"
  | "claude-sonnet-4-0"
  | "claude-sonnet-4-20250514"
  | "claude-sonnet-4-5"
  | "claude-sonnet-4-5-20250929"
  | "claude-sonnet-4-6"
  | "claude-sonnet-5"
  | "claude-sonnet-5-5";

export type AnthropicCompletionModelId = ModelId<KnownAnthropicCompletionModelId>;

const CONTEXT_200K_32K = { contextWindow: 200_000, maxOutputTokens: 32_000 };
const CONTEXT_200K_64K = { contextWindow: 200_000, maxOutputTokens: 64_000 };
const CONTEXT_1M_128K = { contextWindow: 1_000_000, maxOutputTokens: 128_000 };

export const ANTHROPIC_COMPLETION_MODEL_CONTEXT_LIMITS = {
  "claude-3-5-sonnet-20240620": { contextWindow: 200_000, maxOutputTokens: 8_192 },
  "claude-3-5-sonnet-20241022": { contextWindow: 200_000, maxOutputTokens: 8_192 },
  "claude-3-7-sonnet-20250219": CONTEXT_200K_64K,
  "claude-3-haiku-20240307": { contextWindow: 200_000, maxOutputTokens: 4_096 },
  "claude-3-opus-20240229": { contextWindow: 200_000, maxOutputTokens: 4_096 },
  "claude-3-sonnet-20240229": { contextWindow: 200_000, maxOutputTokens: 4_096 },
  "claude-fable-5": CONTEXT_1M_128K,
  "claude-fable-5-1": CONTEXT_1M_128K,
  "claude-fable-5-2": CONTEXT_1M_128K,
  "claude-haiku-4-5": CONTEXT_200K_64K,
  "claude-haiku-4-5-20251001": CONTEXT_200K_64K,
  "claude-haiku-5-5": CONTEXT_1M_128K,
  "claude-mythos-5": CONTEXT_1M_128K,
  "claude-mythos-5-1": CONTEXT_1M_128K,
  "claude-mythos-5-2": CONTEXT_1M_128K,
  "claude-mythos-preview": CONTEXT_1M_128K,
  "claude-opus-4-0": CONTEXT_200K_32K,
  "claude-opus-4-1": CONTEXT_200K_32K,
  "claude-opus-4-1-20250805": CONTEXT_200K_32K,
  "claude-opus-4-20250514": CONTEXT_200K_32K,
  "claude-opus-4-5": CONTEXT_200K_64K,
  "claude-opus-4-5-20251101": CONTEXT_200K_64K,
  "claude-opus-4-6": CONTEXT_1M_128K,
  "claude-opus-4-7": CONTEXT_1M_128K,
  "claude-opus-4-8": CONTEXT_1M_128K,
  "claude-opus-5": CONTEXT_1M_128K,
  "claude-opus-5-5": CONTEXT_1M_128K,
  "claude-sonnet-4-0": CONTEXT_200K_64K,
  "claude-sonnet-4-20250514": CONTEXT_200K_64K,
  "claude-sonnet-4-5": CONTEXT_200K_64K,
  "claude-sonnet-4-5-20250929": CONTEXT_200K_64K,
  "claude-sonnet-4-6": { contextWindow: 1_000_000, maxOutputTokens: 64_000 },
  "claude-sonnet-5": CONTEXT_1M_128K,
  "claude-sonnet-5-5": CONTEXT_1M_128K,
} satisfies Readonly<Record<KnownAnthropicCompletionModelId, ModelContextLimits>>;

const DEFAULT_MAX_TOKENS = 16_384;
const UNKNOWN_MODEL_DEFAULT_MAX_TOKENS = 4_096;
const MAX_NONSTREAMING_TOKENS = 21_333;

const MODEL_NONSTREAMING_TOKENS: Readonly<Record<string, number>> = {
  "claude-opus-4@20250514": 8_192,
  "anthropic.claude-opus-4-1-20250805-v1:0": 8_192,
  "claude-opus-4-1@20250805": 8_192,
};

const CATALOG_MODEL_IDS_BY_LENGTH = Object.keys(ANTHROPIC_COMPLETION_MODEL_CONTEXT_LIMITS).sort(
  (left, right) => right.length - left.length,
) as KnownAnthropicCompletionModelId[];

const NO_FORCED_TOOL_CHOICE_MODELS = [
  "claude-fable-5-1",
  "claude-fable-5-2",
  "claude-haiku-5-5",
  "claude-mythos-5-1",
  "claude-mythos-5-2",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
] as const;

export function anthropicSupportsForcedToolChoice(modelId: string): boolean {
  return !NO_FORCED_TOOL_CHOICE_MODELS.some(
    (prefix) => modelId === prefix || modelId.startsWith(`${prefix}-`),
  );
}

/**
 * Resolves the default `max_tokens` for an Anthropic Messages request when the caller omits
 * `maxTokens`, capping at the model's known `maxOutputTokens` and non-streaming threshold, and
 * falling back to 4,096 for unrecognized custom models.
 */
export function anthropicDefaultMaxTokens(
  modelId: string,
  contextLimits?: ModelContextLimits | undefined,
): number {
  const maxOutputTokens =
    positiveFiniteIntegerOrUndefined(contextLimits?.maxOutputTokens) ??
    catalogMaxOutputTokens(modelId);

  if (maxOutputTokens !== undefined) {
    return Math.min(DEFAULT_MAX_TOKENS, maxOutputTokens, anthropicMaxNonstreamingTokens(modelId));
  }

  return Math.min(UNKNOWN_MODEL_DEFAULT_MAX_TOKENS, anthropicMaxNonstreamingTokens(modelId));
}

/**
 * Returns the maximum `max_tokens` value permitted for a non-streaming request by
 * `@anthropic-ai/sdk` before it enforces streaming for long-running operations.
 */
export function anthropicMaxNonstreamingTokens(modelId: string): number {
  if (Object.hasOwn(MODEL_NONSTREAMING_TOKENS, modelId)) {
    return MODEL_NONSTREAMING_TOKENS[modelId]!;
  }

  return MAX_NONSTREAMING_TOKENS;
}

export function requiresStreamingForAnthropicMaxTokens(
  modelId: string,
  maxTokens: unknown,
): boolean {
  return (
    typeof maxTokens === "number" &&
    Number.isFinite(maxTokens) &&
    maxTokens > anthropicMaxNonstreamingTokens(modelId)
  );
}

function catalogMaxOutputTokens(modelId: string): number | undefined {
  if (Object.hasOwn(ANTHROPIC_COMPLETION_MODEL_CONTEXT_LIMITS, modelId)) {
    return ANTHROPIC_COMPLETION_MODEL_CONTEXT_LIMITS[modelId as KnownAnthropicCompletionModelId]
      .maxOutputTokens;
  }

  for (const key of CATALOG_MODEL_IDS_BY_LENGTH) {
    if (modelId.startsWith(`${key}-`) || modelId.startsWith(`${key}@`)) {
      return ANTHROPIC_COMPLETION_MODEL_CONTEXT_LIMITS[key].maxOutputTokens;
    }
  }

  return undefined;
}

function positiveFiniteIntegerOrUndefined(value: number | undefined): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }

  return undefined;
}

import type { CompletionModelCapabilities } from "@anvia/core/completion";

/** Optional provider identity and capability overrides for OpenAI-protocol completion models. */
export type OpenAIModelMetadata = {
  provider?: string | undefined;
  capabilities?: Partial<CompletionModelCapabilities> | undefined;
};

/** Default capabilities declared by OpenAI Chat Completions models. */
export const OPENAI_CHAT_DEFAULT_CAPABILITIES: Readonly<CompletionModelCapabilities> = {
  streaming: true,
  tools: true,
  toolChoice: true,
  imageInput: true,
  documentInput: false,
  outputSchema: true,
  reasoning: true,
};

/** Default capabilities declared by OpenAI Responses models. */
export const OPENAI_RESPONSES_DEFAULT_CAPABILITIES: Readonly<CompletionModelCapabilities> = {
  streaming: true,
  tools: true,
  toolChoice: true,
  imageInput: true,
  documentInput: true,
  outputSchema: true,
  reasoning: true,
  providerTools: true,
};

const CAPABILITY_KEY_MAP = {
  streaming: true,
  tools: true,
  toolChoice: true,
  forcedToolChoice: true,
  imageInput: true,
  documentInput: true,
  outputSchema: true,
  reasoning: true,
  providerTools: true,
  temperature: true,
} as const satisfies Record<keyof CompletionModelCapabilities, true>;

const CAPABILITY_KEYS = Object.keys(
  CAPABILITY_KEY_MAP,
) as readonly (keyof CompletionModelCapabilities)[];

/** Merges capability overrides onto base defaults while ignoring `undefined` values. */
export function mergeCompletionCapabilities(
  defaults: Readonly<CompletionModelCapabilities>,
  ...overrides: readonly (Partial<CompletionModelCapabilities> | undefined)[]
): CompletionModelCapabilities {
  const merged: CompletionModelCapabilities = { ...defaults };

  for (const override of overrides) {
    if (override === undefined) {
      continue;
    }

    for (const key of CAPABILITY_KEYS) {
      const value = override[key];

      if (value !== undefined) {
        merged[key] = value;
      }
    }
  }

  return merged;
}

import type { CompletionModel } from "@anvia/core/completion";
import { RsiBoundsError } from "../errors.js";
import type { EvolvableAgentHarness, HarnessConfig, HarnessRevision } from "../types.js";

/** Sentinel value representing the global (unscoped) layer inside relational storage keys. */
export const GLOBAL_SCOPE_STORAGE_KEY = "";

/** Validates and normalizes an optional scope key (`undefined` means global scope). */
export function normalizeScopeKey(scopeKey: string | undefined): string | undefined {
  if (scopeKey === undefined) return undefined;

  if (scopeKey.includes("\u0000")) {
    throw new RsiBoundsError("scopeKey must not contain NUL bytes.", [
      "scopeKey contains invalid NUL byte.",
    ]);
  }

  const trimmed = scopeKey.trim();

  if (trimmed.length === 0) {
    throw new RsiBoundsError("scopeKey must be a non-empty string when provided.", [
      "scopeKey must not be blank.",
    ]);
  }

  return trimmed;
}

/** Validates and normalizes a required non-empty scope key. */
export function requireScopeKey(scopeKey: string): string {
  const normalized = normalizeScopeKey(scopeKey);

  if (normalized === undefined) {
    throw new RsiBoundsError("scopeKey is required.", ["scopeKey must be a non-empty string."]);
  }

  return normalized;
}

/** Converts an optional scope key into its storage key (`""` for global). */
export function toScopeStorageKey(scopeKey: string | undefined): string {
  return scopeKey ?? GLOBAL_SCOPE_STORAGE_KEY;
}

/** Builds a composite in-memory map key for `(agentId, scopeKey)`. */
export function rolloutCompositeKey(agentId: string, scopeKey: string | undefined): string {
  return `${agentId}\u0000${toScopeStorageKey(scopeKey)}`;
}

/** Builds an injective distributed lock key scoped to `(kind, agentId, scopeKey?)`. */
export function buildScopedLockKey(
  kind: "rollout" | "evolve",
  agentId: string,
  scopeKey: string | undefined,
): string {
  const encodedAgent = encodeURIComponent(agentId);

  if (scopeKey === undefined) {
    return `${kind}:${encodedAgent}`;
  }

  return `${kind}:${encodedAgent}:scope:${encodeURIComponent(scopeKey)}`;
}

/**
 * Resolves the effective `HarnessConfig` across the three layers (`code -> global -> scopeKey`),
 * preserving safety bounds and falling back cleanly if a code deploy tightened bounds.
 */
export function resolveLayeredConfig<
  Output,
  Models extends Readonly<Record<string, CompletionModel>>,
  ContextDocument,
  RetrievalKey extends string,
>(input: {
  readonly harness: EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey>;
  readonly revision: HarnessRevision;
  readonly globalChampionConfig?: HarnessConfig | undefined;
}): HarnessConfig {
  const { harness, revision, globalChampionConfig } = input;

  if (
    revision.scopeKey !== undefined &&
    globalChampionConfig !== undefined &&
    revision.overridePatch !== undefined
  ) {
    try {
      return harness.applyPatch(globalChampionConfig, revision.overridePatch);
    } catch {
      return resolveSingleRevisionConfig(harness, revision, globalChampionConfig);
    }
  }

  return resolveSingleRevisionConfig(harness, revision, globalChampionConfig);
}

function resolveSingleRevisionConfig<
  Output,
  Models extends Readonly<Record<string, CompletionModel>>,
  ContextDocument,
  RetrievalKey extends string,
>(
  harness: EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey>,
  revision: HarnessRevision,
  fallbackConfig: HarnessConfig | undefined,
): HarnessConfig {
  if (revision.skeletonHash === harness.skeletonHash) {
    return revision.config;
  }

  try {
    return harness.validateConfig(revision.config);
  } catch {
    if (fallbackConfig !== undefined) {
      try {
        return harness.validateConfig(fallbackConfig);
      } catch {
        return harness.initialConfig;
      }
    }

    return harness.initialConfig;
  }
}

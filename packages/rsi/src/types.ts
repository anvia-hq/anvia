import type {
  Agent,
  AgentContextInput,
  AgentLifecycleInput,
  AgentMemoryOptions,
  AgentOutcome,
  AgentRunOptions,
  AgentStream,
  AgentToolInput,
  VectorContext,
} from "@anvia/core/agent";
import type {
  CompletionControlValues,
  CompletionModel,
  CompletionModelControlsOf,
  JsonObject,
  JsonValue,
  ToolChoice,
  Usage,
} from "@anvia/core/completion";
import type {
  EvalComparisonResult,
  EvalMetric,
  EvalTarget,
  RunEvalSuiteOptions,
} from "@anvia/core/evals";
import type { GuardrailPolicyInput } from "@anvia/core/guardrails";
import type { McpServer } from "@anvia/core/mcp";
import type { AgentObservabilityOptions } from "@anvia/core/observability";
import type { Redactor } from "@anvia/core/redaction";
import type { SkillSet } from "@anvia/core/skills";
import type { AgentMiddleware } from "@anvia/core/tool";
import type { RetrySetting } from "@anvia/core";
import type { ZodType } from "zod";

/** Serializable retry configuration evolved by RSI. */
export type RsiRetryConfig = {
  readonly maxAttempts: number;
};

/** A serializable procedural playbook managed by `@anvia/rsi`. */
export type RsiVirtualSkill = {
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
};

/** Tunable retrieval parameters for one named `VectorContext`. */
export type RsiRetrievalConfig = {
  readonly topK?: number | undefined;
  readonly minScore?: number | undefined;
  readonly candidateTopK?: number | undefined;
};

/** Tunable memory compaction thresholds. */
export type RsiCompactionConfig = {
  readonly afterTokens?: number | undefined;
  readonly recentTurns?: number | undefined;
  readonly recentTokens?: number | undefined;
};

/** Delivery mode for evolved virtual skills (`"instructions"` injects all playbooks; `"tool"` loads on demand). */
export type RsiSkillsDeliveryMode = "instructions" | "tool";

/** Agent extensions contributed dynamically by a custom evolvable surface when building an agent. */
export type RsiCustomSurfaceAgentContribution<ContextDocument = unknown> = {
  readonly instructions?: string | undefined;
  readonly tools?: readonly AgentToolInput[] | undefined;
  readonly context?: readonly AgentContextInput<ContextDocument>[] | undefined;
};

/** Validation result returned by a custom surface's `validate` or `validateItem` callback. */
export type RsiCustomValidationResult = string | readonly string[] | void;

/** Minimal upsert/remove patch for a keyed `collection` custom evolvable surface. */
export type RsiCustomCollectionPatch = {
  readonly upsert?: readonly JsonObject[] | undefined;
  readonly remove?: readonly string[] | undefined;
};

/** Patch entry for a single custom evolvable surface (`JsonValue` for `value`, upsert/remove for `collection`). */
export type RsiCustomSurfacePatch = JsonValue | RsiCustomCollectionPatch;

/** Serializable, versioned agent harness configuration managed by RSI. */
export type HarnessConfig = {
  readonly instructions?: string | undefined;
  readonly skills?: readonly RsiVirtualSkill[] | undefined;
  readonly toolDescriptions?: Readonly<Record<string, string>> | undefined;
  readonly model?: string | undefined;
  readonly temperature?: number | undefined;
  readonly maxTokens?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly controls?: JsonObject | undefined;
  readonly retries?: RsiRetryConfig | undefined;
  readonly toolChoice?: ToolChoice | undefined;
  readonly retrieval?: Readonly<Record<string, RsiRetrievalConfig>> | undefined;
  readonly compaction?: RsiCompactionConfig | undefined;
  readonly custom?: Readonly<Record<string, JsonValue>> | undefined;
};

/** Minimal diff patch proposed by the Coach to evolve a harness revision. */
export type HarnessPatch = {
  readonly instructions?: string | undefined;
  readonly skills?:
    | {
        readonly upsert?: readonly RsiVirtualSkill[] | undefined;
        readonly remove?: readonly string[] | undefined;
      }
    | undefined;
  readonly toolDescriptions?: Readonly<Record<string, string>> | undefined;
  readonly model?: string | undefined;
  readonly temperature?: number | undefined;
  readonly maxTokens?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly controls?: JsonObject | undefined;
  readonly retries?: RsiRetryConfig | undefined;
  readonly toolChoice?: ToolChoice | undefined;
  readonly retrieval?: Readonly<Record<string, RsiRetrievalConfig>> | undefined;
  readonly compaction?: RsiCompactionConfig | undefined;
  readonly custom?: Readonly<Record<string, RsiCustomSurfacePatch>> | undefined;
};

/** Structured field diff between two harness configurations. */
export type HarnessDiffEntry = {
  readonly field: string;
  readonly before: unknown;
  readonly after: unknown;
};

/** Inclusive numeric range bound with an initial value. */
export type NumericBound = {
  readonly initial: number;
  readonly min: number;
  readonly max: number;
};

/** Evolvable instructions surface specification. */
export type EvolvableInstructionsSpec = {
  readonly initial: string;
  readonly maxLength?: number | undefined;
  readonly minLength?: number | undefined;
};

/** Evolvable virtual skills surface specification. */
export type EvolvableSkillsSpec = {
  readonly initial?: readonly RsiVirtualSkill[] | undefined;
  readonly allowCreate?: boolean | undefined;
  readonly allowUpdate?: boolean | undefined;
  readonly allowDelete?: boolean | undefined;
  readonly maxSkills?: number | undefined;
  readonly maxSkillLength?: number | undefined;
  readonly delivery?: RsiSkillsDeliveryMode | undefined;
  readonly toolName?: string | undefined;
};

/** Evolvable tool description overrides specification. */
export type EvolvableToolDescriptionsSpec = {
  readonly allow: readonly string[];
  readonly initial?: Readonly<Record<string, string>> | undefined;
  readonly maxLength?: number | undefined;
};

/** Evolvable model selection over an allowlisted model catalog. */
export type EvolvableModelSpec<ModelKey extends string = string> = {
  readonly initial: ModelKey;
  readonly allowed: readonly ModelKey[];
};

/** Evolvable retrieval knobs for a single named vector context. */
export type EvolvableRetrievalEntrySpec = {
  readonly topK?: NumericBound | undefined;
  readonly minScore?: NumericBound | undefined;
  readonly candidateTopK?: NumericBound | undefined;
};

/** Evolvable memory compaction thresholds. */
export type EvolvableCompactionSpec = {
  readonly afterTokens?: NumericBound | undefined;
  readonly recentTurns?: NumericBound | undefined;
  readonly recentTokens?: NumericBound | undefined;
};

/** Evolvable controls surface with required enum allowlists per control key. */
export type EvolvableControlsSpec = {
  readonly initial?: JsonObject | undefined;
  readonly allowedValues: Readonly<Record<string, readonly JsonValue[]>>;
};

/** Evolvable tool choice surface. */
export type EvolvableToolChoiceSpec = {
  readonly initial?: ToolChoice | undefined;
  readonly allowed: readonly ToolChoice[];
};

/** Evolvable retry count bounds. */
export type EvolvableRetriesSpec = {
  readonly initial: number;
  readonly min: number;
  readonly max: number;
};

/** Single typed JSON-serializable value evolved as a unit via `evolvable.custom`. */
export type EvolvableCustomValueSpec<T = JsonValue, ContextDocument = unknown> = {
  readonly kind?: "value" | undefined;
  readonly description?: string | undefined;
  readonly schema: ZodType<T>;
  readonly initial: T;
  readonly maxBytes?: number | undefined;
  validate?(next: T, prev: T | undefined): RsiCustomValidationResult;
  apply?(value: T): RsiCustomSurfaceAgentContribution<ContextDocument> | void;
};

/** Keyed collection of typed JSON objects evolved via targeted upsert/remove patches. */
export type EvolvableCustomCollectionSpec<
  Item extends Record<string, unknown> = JsonObject,
  ContextDocument = unknown,
> = {
  readonly kind: "collection";
  readonly description?: string | undefined;
  readonly idField?: string | undefined;
  readonly itemSchema: ZodType<Item>;
  readonly initial?: readonly Item[] | undefined;
  readonly allowCreate?: boolean | undefined;
  readonly allowUpdate?: boolean | undefined;
  readonly allowDelete?: boolean | undefined;
  readonly maxItems?: number | undefined;
  readonly maxItemBytes?: number | undefined;
  validateItem?(next: Item, prev: Item | undefined): RsiCustomValidationResult;
  validate?(next: readonly Item[], prev: readonly Item[] | undefined): RsiCustomValidationResult;
  apply?(items: readonly Item[]): RsiCustomSurfaceAgentContribution<ContextDocument> | void;
};

/** Type-erased custom evolvable surface stored in `EvolvableSurfaceSpec.custom`. */
export type EvolvableCustomSurfaceSpec<ContextDocument = unknown> =
  | {
      readonly kind?: "value" | undefined;
      readonly description?: string | undefined;
      readonly schema: ZodType<unknown>;
      readonly initial: unknown;
      readonly maxBytes?: number | undefined;
      validate?(next: never, prev: never): RsiCustomValidationResult;
      apply?(value: never): RsiCustomSurfaceAgentContribution<ContextDocument> | void;
    }
  | {
      readonly kind: "collection";
      readonly description?: string | undefined;
      readonly idField?: string | undefined;
      readonly itemSchema: ZodType<unknown>;
      readonly initial?: readonly Record<string, unknown>[] | undefined;
      readonly allowCreate?: boolean | undefined;
      readonly allowUpdate?: boolean | undefined;
      readonly allowDelete?: boolean | undefined;
      readonly maxItems?: number | undefined;
      readonly maxItemBytes?: number | undefined;
      validateItem?(next: never, prev: never): RsiCustomValidationResult;
      validate?(next: never, prev: never): RsiCustomValidationResult;
      apply?(items: never): RsiCustomSurfaceAgentContribution<ContextDocument> | void;
    };

/** Explicitly opted-in mutable surface and bounds for an evolvable harness. */
export type EvolvableSurfaceSpec<
  ModelKey extends string = string,
  RetrievalKey extends string = string,
  ContextDocument = unknown,
> = {
  readonly instructions?: EvolvableInstructionsSpec | undefined;
  readonly skills?: EvolvableSkillsSpec | undefined;
  readonly toolDescriptions?: EvolvableToolDescriptionsSpec | undefined;
  readonly model?: EvolvableModelSpec<ModelKey> | undefined;
  readonly temperature?: NumericBound | undefined;
  readonly maxTokens?: NumericBound | undefined;
  readonly maxTurns?: NumericBound | undefined;
  readonly controls?: EvolvableControlsSpec | undefined;
  readonly retries?: EvolvableRetriesSpec | undefined;
  readonly toolChoice?: EvolvableToolChoiceSpec | undefined;
  readonly retrieval?: Readonly<Record<RetrievalKey, EvolvableRetrievalEntrySpec>> | undefined;
  readonly compaction?: EvolvableCompactionSpec | undefined;
  readonly custom?:
    | Readonly<Record<string, EvolvableCustomSurfaceSpec<ContextDocument>>>
    | undefined;
};

/** Input options for `defineEvolvableAgent()`. */
export type DefineEvolvableAgentOptions<
  Output = string,
  Models extends Readonly<Record<string, CompletionModel>> = Readonly<
    Record<string, CompletionModel>
  >,
  ContextDocument = unknown,
  RetrievalKey extends string = string,
> = {
  readonly id: string;
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly models: Models;
  readonly defaultModel?: Extract<keyof Models, string> | undefined;
  readonly instructions?: string | undefined;
  readonly skills?: SkillSet | undefined;
  readonly context?: readonly AgentContextInput<ContextDocument>[] | undefined;
  readonly retrievalContext?:
    | Readonly<Record<RetrievalKey, VectorContext<ContextDocument>>>
    | undefined;
  readonly tools?: readonly AgentToolInput[] | undefined;
  readonly mcpServers?: readonly McpServer[] | undefined;
  readonly temperature?: number | undefined;
  readonly maxTokens?: number | undefined;
  readonly providerOptions?: JsonObject | undefined;
  readonly controls?: JsonObject | undefined;
  readonly retries?: RetrySetting | undefined;
  readonly toolChoice?: ToolChoice | undefined;
  readonly maxTurns?: number | undefined;
  readonly lifecycle?: AgentLifecycleInput<Output, unknown> | undefined;
  readonly outputSchema?: ZodType<Output> | undefined;
  readonly observability?: AgentObservabilityOptions | undefined;
  readonly guardrails?: GuardrailPolicyInput | undefined;
  readonly middlewares?: readonly AgentMiddleware[] | undefined;
  readonly memory?: AgentMemoryOptions | undefined;
  readonly evolvable: EvolvableSurfaceSpec<
    Extract<keyof Models, string>,
    RetrievalKey,
    ContextDocument
  >;
};

/** Optional overrides passed when constructing a concrete `@anvia/core` agent from a harness. */
export type HarnessBuildAgentOverrides = {
  readonly observability?: AgentObservabilityOptions | undefined;
  readonly replaceObservability?: boolean | undefined;
  readonly transformTools?:
    | ((inputs: readonly AgentToolInput[] | undefined) => readonly AgentToolInput[] | undefined)
    | undefined;
  readonly disableMcpServers?: boolean | undefined;
  readonly disableMemory?: boolean | undefined;
};

/** Compiled evolvable harness capable of validating revisions and building Anvia agents. */
export type EvolvableAgentHarness<
  Output = string,
  Models extends Readonly<Record<string, CompletionModel>> = Readonly<
    Record<string, CompletionModel>
  >,
  ContextDocument = unknown,
  RetrievalKey extends string = string,
> = {
  readonly id: string;
  readonly skeletonHash: string;
  readonly evolvable: EvolvableSurfaceSpec<
    Extract<keyof Models, string>,
    RetrievalKey,
    ContextDocument
  >;
  readonly initialConfig: HarnessConfig;
  validateConfig(config: HarnessConfig): HarnessConfig;
  applyPatch(base: HarnessConfig, patch: HarnessPatch): HarnessConfig;
  diff(before: HarnessConfig, after: HarnessConfig): readonly HarnessDiffEntry[];
  describeBounds(): JsonObject;
  buildAgent(
    config: HarnessConfig,
    overrides?: HarnessBuildAgentOverrides,
  ): Agent<Output, Models[keyof Models], ContextDocument>;
};

/** Lifecycle states for an immutable harness revision. */
export type RevisionStatus =
  | "candidate"
  | "evaluating"
  | "rejected"
  | "pending_approval"
  | "canary"
  | "active"
  | "superseded"
  | "rolled_back";

/** Immutable versioned harness revision stored in `RsiStore`. */
export type HarnessRevision = {
  readonly id: string;
  readonly agentId: string;
  readonly scopeKey?: string | undefined;
  readonly baseGlobalRevisionId?: string | undefined;
  readonly parentId?: string | undefined;
  readonly skeletonHash: string;
  readonly config: HarnessConfig;
  readonly overridePatch?: HarnessPatch | undefined;
  readonly patch?: HarnessPatch | undefined;
  readonly rationale: string;
  readonly diagnosis?: string | undefined;
  readonly evidenceRunIds: readonly string[];
  readonly status: RevisionStatus;
  readonly rejectionReason?: string | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** Active rollout pointers and operational control state for an agent (global or scoped). */
export type RolloutState = {
  readonly agentId: string;
  readonly scopeKey?: string | undefined;
  readonly championId: string;
  readonly canaryId?: string | undefined;
  readonly canaryWeight: number;
  readonly stageIndex: number;
  readonly stageStartedAt?: string | undefined;
  readonly paused: boolean;
  readonly cooldownUntil?: string | undefined;
  readonly updatedAt: string;
};

/** Whether a production run was served by the active champion or a canary revision. */
export type RsiRunRole = "champion" | "canary";

/** Whether a production run resolved from the global layer or a scoped tenant override. */
export type RsiEffectiveLayer = "global" | "scope";

/** Recorded tool execution step captured inside a redacted run trajectory. */
export type RsiToolTraceStep = {
  readonly turn: number;
  readonly toolName: string;
  readonly args: string;
  readonly result?: string | undefined;
  readonly error?: string | undefined;
  readonly skipped?: boolean | undefined;
  readonly truncated?: boolean | undefined;
};

/** Compact, redacted production run record stored for triage, replay, and rollout health checks. */
export type RsiRunRecord = {
  readonly runId: string;
  /**
   * Underlying `@anvia/core` agent execution run ID (matching `agent_memory_messages.run_id`
   * in `@anvia/memory`), preserved even when `rsi.stream()` assigns a separate `runId`.
   */
  readonly memoryRunId?: string | undefined;
  readonly agentId: string;
  readonly revisionId: string;
  readonly role: RsiRunRole;
  readonly sessionId?: string | undefined;
  readonly scopeKey?: string | undefined;
  readonly status: "completed" | "blocked" | "suspended" | "failed" | "cancelled";
  readonly blockedStage?: "input" | "output" | undefined;
  readonly prompt: string;
  readonly outputText: string;
  readonly errorMessage?: string | undefined;
  readonly turns: number;
  readonly maxTurns: number;
  readonly exhaustedMaxTurns?: boolean | undefined;
  readonly durationMs: number;
  readonly usage: Usage;
  readonly estimatedCost?: number | undefined;
  readonly toolSteps: readonly RsiToolTraceStep[];
  readonly traceTruncated?: boolean | undefined;
  readonly createdAt: string;
};

/** Signal categories emitted automatically or explicitly for a run. */
export type RsiSignalKind =
  | "run_failed"
  | "guardrail_blocked"
  | "max_turns_exhausted"
  | "tool_error"
  | "tool_retry_loop"
  | "high_cost"
  | "high_latency"
  | "feedback"
  | "judge";

/** Signal attached to a recorded run. */
export type RsiSignalRecord = {
  readonly id: string;
  readonly runId: string;
  readonly agentId: string;
  readonly revisionId: string;
  readonly kind: RsiSignalKind;
  readonly source: "implicit" | "explicit" | "judge";
  readonly score?: number | undefined;
  readonly label?: string | undefined;
  readonly comment?: string | undefined;
  readonly metadata?: JsonObject | undefined;
  readonly createdAt: string;
};

/** Matching strategy for replaying recorded tool steps against candidate tool calls. */
export type RsiToolStubMatchMode = "exact" | "sequential" | "exact_then_sequential";

/** Options controlling recorded tool stubs during deterministic trace replay. */
export type RsiToolStubOptions = {
  readonly matchMode?: RsiToolStubMatchMode | undefined;
  readonly reuseMatched?: boolean | undefined;
  readonly parseJsonResults?: boolean | undefined;
  readonly bypassApproval?: boolean | undefined;
  readonly allowLiveTools?: readonly string[] | undefined;
  readonly allowProviderTools?: boolean | undefined;
  readonly onUnmatched?: "error" | "fallback" | undefined;
  readonly fallback?:
    | ((context: {
        readonly toolName: string;
        readonly args: unknown;
        readonly rawArgs: string;
      }) => unknown | Promise<unknown>)
    | undefined;
};

/** Trace of a single tool invocation observed while replaying a recorded production run. */
export type RsiToolStubInvocation = {
  readonly toolName: string;
  readonly args: string;
  readonly matched: boolean;
  readonly source: "recorded" | "fallback" | "live" | "unmatched";
  readonly error?: string | undefined;
};

/** Expected context attached to a replay `EvalCase`. */
export type RsiReplayExpected = {
  readonly originalRunId: string;
  readonly originalStatus: RsiRunRecord["status"];
  readonly originalOutput: string;
  readonly originalError?: string | undefined;
  readonly recordedToolStepCount: number;
};

/** Output returned by a trace-replay eval target for one recorded production run. */
export type RsiReplayTargetOutput = {
  readonly runId: string;
  readonly status: RsiRunRecord["status"];
  readonly output: unknown;
  readonly text: string;
  readonly error?: string | undefined;
  readonly exhaustedMaxTurns?: boolean | undefined;
  readonly turns: number;
  readonly usage: Usage;
  readonly toolInvocations: readonly RsiToolStubInvocation[];
  readonly unmatchedToolCalls: number;
};

/** Result returned by `rsi.replayRuns()` for a single replayed run. */
export type RsiReplayRunResult = {
  readonly originalRunId: string;
  readonly revisionId: string;
  readonly result: RsiReplayTargetOutput;
};

/** Configuration for optional deterministic production-trace replay inside the verification gate. */
export type RsiTraceReplayGateOptions = {
  readonly enabled?: boolean | undefined;
  /**
   * When `true` (default), fails closed if replay is enabled but no replayable traces remain.
   * Set to `false` to emit a `"skipped"` replay summary without failing the candidate.
   */
  readonly requireCases?: boolean | undefined;
  readonly maxCases?: number | undefined;
  readonly includeTruncatedTraces?: boolean | undefined;
  readonly stub?: RsiToolStubOptions | undefined;
  readonly metrics?:
    | readonly EvalMetric<string, RsiReplayTargetOutput, unknown, RsiReplayExpected, string>[]
    | undefined;
  readonly gate?: RsiPromotionPolicy | undefined;
};

/** Summary of trace-replay gating embedded inside an `RsiEvalReceipt`. */
export type RsiEvalReplaySummary = {
  readonly caseCount: number;
  readonly runIds: readonly string[];
  readonly verdict: "passed" | "failed" | "skipped";
  readonly skipped?: boolean | undefined;
  readonly reasons: readonly string[];
  readonly qualityDelta?: number | undefined;
  readonly comparison?: EvalComparisonResult | undefined;
};

/** Verification gate verdict and full `@anvia/core/evals` comparison receipt. */
export type RsiEvalReceipt = {
  readonly id: string;
  readonly agentId: string;
  readonly revisionId: string;
  readonly baselineRevisionId: string;
  readonly suiteFingerprint: string;
  readonly verdict: "passed" | "failed";
  readonly reasons: readonly string[];
  readonly primaryMetric?: string | undefined;
  readonly baselinePrimaryScore?: number | undefined;
  readonly candidatePrimaryScore?: number | undefined;
  readonly qualityDelta?: number | undefined;
  readonly costRatio?: number | undefined;
  readonly latencyRatio?: number | undefined;
  readonly comparison: EvalComparisonResult;
  readonly replay?: RsiEvalReplaySummary | undefined;
  readonly createdAt: string;
};

/** Audit record of one `evolve()` execution cycle. */
export type RsiCycleRecord = {
  readonly id: string;
  readonly agentId: string;
  readonly scopeKey?: string | undefined;
  readonly championRevisionId: string;
  readonly candidateRevisionId?: string | undefined;
  readonly status:
    | "skipped"
    | "proposed_invalid"
    | "gate_failed"
    | "pending_approval"
    | "canary_started"
    | "promoted"
    | "error";
  readonly reason: string;
  readonly inspectedRunIds: readonly string[];
  readonly coachUsage?: Usage | undefined;
  readonly createdAt: string;
  readonly completedAt: string;
};

/** Distributed lease lock held during evolution or rollout mutations. */
export type RsiLockLease = {
  readonly key: string;
  readonly owner: string;
  readonly expiresAt: string;
};

/** Explicit application feedback payload for `recordFeedback()`. */
export type RsiFeedbackInput = {
  readonly score?: number | undefined;
  readonly label?: string | undefined;
  readonly comment?: string | undefined;
  readonly metadata?: JsonObject | undefined;
};

/** Aggregate health metrics for one revision over a window of runs. */
export type RsiRevisionMetrics = {
  readonly revisionId: string;
  readonly totalRuns: number;
  readonly failedRuns: number;
  readonly blockedRuns: number;
  readonly errorRate: number;
  readonly guardrailBlockRate: number;
  readonly feedbackCount: number;
  readonly negativeFeedbackCount: number;
  readonly negativeFeedbackRate: number;
  readonly meanFeedbackScore?: number | undefined;
  readonly meanDurationMs: number;
  readonly meanTokens: number;
  readonly meanCost?: number | undefined;
};

/** Scope filter options for listing revisions or cycles. */
export type ListScopeFilter = {
  readonly scopeKey?: string | undefined;
  readonly allScopes?: boolean | undefined;
};

/** Query filter options for listing runs. */
export type ListRunsOptions = {
  readonly agentId: string;
  readonly revisionId?: string | undefined;
  readonly role?: RsiRunRole | undefined;
  readonly scopeKey?: string | undefined;
  /** When `true` and `scopeKey` is omitted, restricts results to unscoped (global) runs only. */
  readonly globalOnly?: boolean | undefined;
  readonly since?: string | undefined;
  readonly limit?: number | undefined;
};

/** Pluggable persistence backend for `@anvia/rsi`. */
export interface RsiStore {
  getRevision(revisionId: string): Promise<HarnessRevision | undefined>;
  listRevisions(
    agentId: string,
    limit?: number,
    filter?: ListScopeFilter,
  ): Promise<readonly HarnessRevision[]>;
  putRevision(revision: HarnessRevision): Promise<void>;
  updateRevisionStatus(
    revisionId: string,
    status: RevisionStatus,
    options?: { readonly rejectionReason?: string | undefined; readonly updatedAt: string },
  ): Promise<void>;

  getRollout(agentId: string, scopeKey?: string): Promise<RolloutState | undefined>;
  listRollouts(agentId: string): Promise<readonly RolloutState[]>;
  putRollout(rollout: RolloutState): Promise<void>;
  deleteRollout(agentId: string, scopeKey: string): Promise<void>;

  putRun(run: RsiRunRecord): Promise<void>;
  getRun(runId: string): Promise<RsiRunRecord | undefined>;
  listRuns(options: ListRunsOptions): Promise<readonly RsiRunRecord[]>;

  putSignal(signal: RsiSignalRecord): Promise<void>;
  listSignals(options: {
    readonly agentId: string;
    readonly revisionId?: string | undefined;
    readonly runIds?: readonly string[] | undefined;
    readonly since?: string | undefined;
    readonly limit?: number | undefined;
  }): Promise<readonly RsiSignalRecord[]>;

  putEvalReceipt(receipt: RsiEvalReceipt): Promise<void>;
  getLatestEvalReceipt(revisionId: string): Promise<RsiEvalReceipt | undefined>;
  listEvalReceipts(agentId: string, limit?: number): Promise<readonly RsiEvalReceipt[]>;

  putCycle(cycle: RsiCycleRecord): Promise<void>;
  listCycles(
    agentId: string,
    options?: {
      readonly since?: string | undefined;
      readonly limit?: number | undefined;
      readonly scopeKey?: string | undefined;
      readonly allScopes?: boolean | undefined;
    },
  ): Promise<readonly RsiCycleRecord[]>;

  /**
   * Acquires an exclusive lease for `key` owned by `owner`. Calling again with the current
   * `owner` must extend `expiresAt` to support heartbeat renewal; returns `undefined` if
   * another owner holds an unexpired lease.
   */
  acquireLock(
    key: string,
    owner: string,
    ttlMs: number,
    now: Date,
  ): Promise<RsiLockLease | undefined>;
  /** Returns the currently active (unexpired) lease for `key`, if any. */
  getLock?(key: string, now?: Date): Promise<RsiLockLease | undefined>;
  releaseLock(key: string, owner: string): Promise<void>;

  close?(): Promise<void>;
}

/** Structured output produced by the Coach LLM or custom proposer. */
export type CoachProposal = {
  readonly diagnosis: string;
  readonly rationale: string;
  readonly patch: HarnessPatch;
  readonly suggestedEvalCases?:
    | readonly {
        readonly id: string;
        readonly input: string;
        readonly notes?: string | undefined;
      }[]
    | undefined;
};

/** Token accounting mode applied to `budgets.maxCoachTokensPerCycle`. */
export type RsiCoachTokenBudgetMode = "billable" | "total";

/** Coach token budget configuration passed into `CoachProposeContext` for in-loop enforcement. */
export type CoachBudgetContext = {
  readonly maxTokens?: number | undefined;
  readonly tokenBudgetMode: RsiCoachTokenBudgetMode;
  readonly cachedInputTokenWeight: number;
  readonly computeEffectiveTokens: (usage: Usage) => number;
};

/** Context passed to a custom Coach proposer function. */
export type CoachProposeContext = {
  readonly agentId: string;
  readonly scopeKey?: string | undefined;
  readonly champion: HarnessRevision;
  readonly globalChampion?: HarnessRevision | undefined;
  readonly bounds: JsonObject;
  readonly failingRuns: readonly RsiRunRecord[];
  readonly signalsByRunId: ReadonlyMap<string, readonly RsiSignalRecord[]>;
  readonly rejectedHistory: readonly HarnessRevision[];
  readonly budget?: CoachBudgetContext | undefined;
  readonly abortSignal?: AbortSignal | undefined;
};

/** Optional Coach configuration. */
export type RsiCoachOptions = {
  readonly model?: CompletionModel | undefined;
  readonly propose?:
    | ((context: CoachProposeContext) => Promise<{
        readonly proposal: CoachProposal;
        readonly usage?: Usage | undefined;
      }>)
    | undefined;
  readonly minFailedRunsToTrigger?: number | undefined;
  readonly maxRunsPerCycle?: number | undefined;
  readonly maxRejectedHistory?: number | undefined;
  readonly negativeFeedbackThreshold?: number | undefined;
  readonly maxToolTraceLength?: number | undefined;
  readonly maxToolSteps?: number | undefined;
  readonly maxSnippetLength?: number | undefined;
  readonly redactor?: Redactor | false | undefined;
  readonly estimateCost?: ((usage: Usage, modelKey: string) => number | undefined) | undefined;
};

/** Multi-objective gating criteria applied to `compareEvalResults()`. */
export type RsiPromotionPolicy = {
  readonly primaryMetric?: string | undefined;
  readonly minQualityDelta?: number | undefined;
  readonly maxRegressions?: number | undefined;
  readonly maxCostRatio?: number | undefined;
  /**
   * Minimum baseline target tokens required before enforcing `maxCostRatio`. Prevents noisy
   * ratio rejections on tiny static regression suites where a small prompt addition skews ratio.
   */
  readonly minBaselineTokensForCostGate?: number | undefined;
  /**
   * Maximum absolute target token increase (`candidateTokens - baselineTokens`) always permitted
   * without failing `maxCostRatio`.
   */
  readonly maxTokenDeltaAllowance?: number | undefined;
  readonly maxLatencyRatio?: number | undefined;
  readonly scoreTolerance?: number | undefined;
  readonly includeOptionalMetrics?: boolean | undefined;
};

/** Options controlling fail-closed offline tool wrapping for workers and static evals. */
export type RsiOfflineToolOptions = {
  readonly allowLiveTools?: readonly string[] | undefined;
  readonly allowProviderTools?: boolean | undefined;
  readonly bypassApproval?: boolean | undefined;
  readonly onBlocked?:
    | ((context: {
        readonly toolName: string;
        readonly args: unknown;
        readonly rawArgs: string;
      }) => unknown | Promise<unknown>)
    | undefined;
};

/** Optional side-effect isolation applied when building agents for static evaluation gates. */
export type RsiEvalIsolationOptions = {
  /**
   * Strips MCP servers from static eval agents. Defaults to `true` whenever `disableLiveTools`
   * is `true`; pass `false` explicitly to keep MCP servers enabled.
   */
  readonly disableMcpServers?: boolean | undefined;
  readonly disableMemory?: boolean | undefined;
  /**
   * When `true`, wraps all tools with `createOfflineToolTransform()` and defaults
   * `disableMcpServers` to `true` so non-allowlisted tools and MCP servers cannot execute live
   * side effects during static eval runs.
   */
  readonly disableLiveTools?: boolean | undefined;
  readonly allowLiveTools?: readonly string[] | undefined;
  readonly allowProviderTools?: boolean | undefined;
  readonly bypassApproval?: boolean | undefined;
  readonly onBlockedTool?: RsiOfflineToolOptions["onBlocked"];
  readonly transformTools?: HarnessBuildAgentOverrides["transformTools"];
};

/** Evaluation gate configuration reusing `@anvia/core/evals`. */
export type RsiEvalGateOptions<
  Output = string,
  Models extends Readonly<Record<string, CompletionModel>> = Readonly<
    Record<string, CompletionModel>
  >,
  ContextDocument = unknown,
  EvalInput = string,
  EvalActual = unknown,
  EvalExpected = unknown,
  EvalMetrics extends readonly EvalMetric<EvalInput, EvalActual, unknown, EvalExpected, string>[] =
    readonly EvalMetric<EvalInput, EvalActual, unknown, EvalExpected, string>[],
> = {
  readonly suite: Omit<
    RunEvalSuiteOptions<EvalInput, EvalActual, EvalExpected, EvalMetrics>,
    "target"
  >;
  readonly createTarget: (
    agent: Agent<Output, Models[keyof Models], ContextDocument>,
    revision: HarnessRevision,
  ) => EvalTarget<EvalInput, EvalActual, EvalExpected>;
  readonly suiteFingerprint?: string | undefined;
  readonly gate?: RsiPromotionPolicy | undefined;
  readonly isolation?: RsiEvalIsolationOptions | undefined;
  readonly replay?: RsiTraceReplayGateOptions | undefined;
};

/** Progressive rollout mode. */
export type RsiRolloutMode = "manual" | "canary" | "auto";

/** Canary progression configuration. */
export type RsiCanaryOptions = {
  readonly stages: readonly number[];
  readonly minRunsPerStage?: number | undefined;
  readonly minStageDurationMs?: number | undefined;
};

/** Circuit-breaker thresholds triggering automatic rollback of a canary revision. */
export type RsiRollbackThresholds = {
  readonly minRunsBeforeRollback?: number | undefined;
  readonly maxErrorRate?: number | undefined;
  readonly maxGuardrailBlockRate?: number | undefined;
  readonly maxNegativeFeedbackRate?: number | undefined;
  readonly maxCostRatio?: number | undefined;
};

/** Rollout configuration. */
export type RsiRolloutOptions = {
  readonly mode?: RsiRolloutMode | undefined;
  readonly canary?: RsiCanaryOptions | undefined;
  readonly rollbackOn?: RsiRollbackThresholds | undefined;
};

/** Hard operational rate limits and token budgets for RSI evolution. */
export type RsiBudgetOptions = {
  readonly maxCyclesPerDay?: number | undefined;
  readonly cooldownAfterPromotionMs?: number | undefined;
  readonly cooldownAfterRollbackMs?: number | undefined;
  readonly maxCoachTokensPerCycle?: number | undefined;
  /**
   * Controls how `maxCoachTokensPerCycle` accounts for prompt-cached input tokens:
   * - `"billable"` (default): discounts `cachedInputTokens` by `cachedInputTokenWeight` (default `0.1`).
   * - `"total"`: compares raw `usage.totalTokens` directly against `maxCoachTokensPerCycle`.
   */
  readonly coachTokenBudgetMode?: RsiCoachTokenBudgetMode | undefined;
  /** Weight in `[0, 1]` applied to `cachedInputTokens` in `"billable"` mode. Defaults to `0.1`. */
  readonly cachedInputTokenWeight?: number | undefined;
  readonly lockTtlMs?: number | undefined;
};

/** Options passed to `createRsi()`. */
export type CreateRsiOptions<
  Output = string,
  Models extends Readonly<Record<string, CompletionModel>> = Readonly<
    Record<string, CompletionModel>
  >,
  ContextDocument = unknown,
  RetrievalKey extends string = string,
  EvalInput = string,
  EvalActual = unknown,
  EvalExpected = unknown,
  EvalMetrics extends readonly EvalMetric<EvalInput, EvalActual, unknown, EvalExpected, string>[] =
    readonly EvalMetric<EvalInput, EvalActual, unknown, EvalExpected, string>[],
> = {
  readonly harness: EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey>;
  readonly store?: RsiStore | undefined;
  readonly coach: RsiCoachOptions;
  readonly evals: RsiEvalGateOptions<
    Output,
    Models,
    ContextDocument,
    EvalInput,
    EvalActual,
    EvalExpected,
    EvalMetrics
  >;
  readonly rollout?: RsiRolloutOptions | undefined;
  readonly budgets?: RsiBudgetOptions | undefined;
  readonly now?: (() => Date) | undefined;
  readonly idGenerator?: (() => string) | undefined;
};

/** Routing metadata returned alongside every RSI-managed run. */
export type RsiRunMetadata = {
  readonly runId: string;
  readonly revisionId: string;
  readonly role: RsiRunRole;
  readonly scopeKey?: string | undefined;
  readonly effectiveLayer: RsiEffectiveLayer;
};

/** Options accepted by `rsi.generate()` and `rsi.stream()`. */
export type RsiRunOptions<
  Output = string,
  M extends CompletionModel = CompletionModel,
> = AgentRunOptions<Output, unknown, CompletionModelControlsOf<M>> & {
  readonly sessionId?: string | undefined;
  readonly scopeKey?: string | undefined;
  readonly revisionId?: string | undefined;
};

/** Return value of `rsi.generate()`. */
export type RsiGenerateOutcome<Output = string> = AgentOutcome<Output> & {
  readonly rsi: RsiRunMetadata;
};

/** Return value of `rsi.stream()`. */
export type RsiStreamResult<Output = string> = {
  readonly stream: AgentStream<Output, unknown>;
  readonly rsi: RsiRunMetadata;
};

/** Outcome of `rsi.checkRollouts()`. */
export type RolloutCheckResult =
  | { readonly action: "noop"; readonly reason: string }
  | {
      readonly action: "advanced";
      readonly revisionId: string;
      readonly stageIndex: number;
      readonly weight: number;
    }
  | { readonly action: "promoted"; readonly revisionId: string }
  | {
      readonly action: "rolled_back";
      readonly revisionId: string;
      readonly championId: string;
      readonly reasons: readonly string[];
    };

/** Lifecycle phases emitted during `rsi.evolve()`. */
export type RsiEvolveProgressPhase =
  | "triaging"
  | "coaching"
  | "evaluating_static"
  | "evaluating_replay"
  | "decided";

/** Typed progress event emitted by `rsi.evolve({ onProgress })`. */
export type RsiEvolveProgressEvent =
  | {
      readonly phase: "triaging";
      readonly agentId: string;
      readonly scopeKey?: string | undefined;
      readonly championRevisionId: string;
      readonly minFailedRuns: number;
    }
  | {
      readonly phase: "coaching";
      readonly agentId: string;
      readonly scopeKey?: string | undefined;
      readonly championRevisionId: string;
      readonly failingRunCount: number;
    }
  | {
      readonly phase: "evaluating_static";
      readonly agentId: string;
      readonly scopeKey?: string | undefined;
      readonly championRevisionId: string;
      readonly candidateRevisionId: string;
      readonly target: "baseline" | "candidate";
      readonly suiteName: string;
      readonly completed: number;
      readonly total: number;
      readonly caseId?: string | undefined;
      readonly cached?: boolean | undefined;
    }
  | {
      readonly phase: "evaluating_replay";
      readonly agentId: string;
      readonly scopeKey?: string | undefined;
      readonly championRevisionId: string;
      readonly candidateRevisionId: string;
      readonly target: "baseline" | "candidate";
      readonly suiteName: string;
      readonly completed: number;
      readonly total: number;
      readonly caseId?: string | undefined;
      readonly runId?: string | undefined;
      readonly cached?: boolean | undefined;
    }
  | {
      readonly phase: "decided";
      readonly agentId: string;
      readonly scopeKey?: string | undefined;
      readonly championRevisionId: string;
      readonly candidateRevisionId?: string | undefined;
      readonly status: RsiCycleRecord["status"];
      readonly reason: string;
    };

/** Optional progress callback invoked across `rsi.evolve()` lifecycle phases. */
export type RsiEvolveProgressCallback = (event: RsiEvolveProgressEvent) => void | Promise<void>;

/** Options accepted by `rsi.evolve()`. */
export type RsiEvolveOptions = {
  readonly scopeKey?: string | undefined;
  readonly onProgress?: RsiEvolveProgressCallback | undefined;
  /**
   * When `true`, throws a typed `RsiLockError` (with `lockKey`, `holderId`, and `expiresAt`)
   * instead of returning a `"skipped"` cycle record when another worker holds the evolve lease.
   */
  readonly throwOnLockConflict?: boolean | undefined;
  /** Optional abort signal propagated to the Coach and evaluation suites. */
  readonly abortSignal?: AbortSignal | undefined;
};

/** Options accepted by `reconcileStaleEvaluations()`. */
export type RsiReconcileEvaluationsOptions = {
  readonly scopeKey?: string | undefined;
  readonly rejectionReason?: string | undefined;
  /**
   * When set, also marks non-evolution `evaluating` revisions (such as interrupted
   * `setScopeOverride({ evaluate: true })` runs) as rejected once older than `maxAgeMs`.
   */
  readonly maxAgeMs?: number | undefined;
};

/** Outcome of `reconcileStaleEvaluations()`. */
export type RsiReconcileEvaluationsResult = {
  readonly scopeKey?: string | undefined;
  readonly lockHeld: boolean;
  readonly lock?: RsiLockLease | undefined;
  readonly reconciledRevisionIds: readonly string[];
};

/** Read-only evolution evidence readiness summary for a scope. */
export type RsiEvolveReadiness = {
  readonly failingRunCount: number;
  readonly minFailedRuns: number;
  readonly ready: boolean;
};

/** Primary runtime and control-plane handle returned by `createRsi()`. */
export type RsiRuntime<
  Output = string,
  Models extends Readonly<Record<string, CompletionModel>> = Readonly<
    Record<string, CompletionModel>
  >,
  ContextDocument = unknown,
> = {
  readonly agentId: string;
  readonly store: RsiStore;
  bootstrap(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutState>;
  resolveRevision(routing?: {
    readonly sessionId?: string | undefined;
    readonly scopeKey?: string | undefined;
    readonly revisionId?: string | undefined;
  }): Promise<{
    readonly revision: HarnessRevision;
    readonly role: RsiRunRole;
    readonly effectiveLayer: RsiEffectiveLayer;
    readonly effectiveConfig: HarnessConfig;
  }>;
  resolveAgent(routing?: {
    readonly sessionId?: string | undefined;
    readonly scopeKey?: string | undefined;
    readonly revisionId?: string | undefined;
  }): Promise<{
    readonly agent: Agent<Output, Models[keyof Models], ContextDocument>;
    readonly revision: HarnessRevision;
    readonly role: RsiRunRole;
    readonly effectiveLayer: RsiEffectiveLayer;
    readonly effectiveConfig: HarnessConfig;
  }>;
  generate(
    options: RsiRunOptions<Output, Models[keyof Models]>,
  ): Promise<RsiGenerateOutcome<Output>>;
  stream(options: RsiRunOptions<Output, Models[keyof Models]>): Promise<RsiStreamResult<Output>>;
  recordFeedback(runId: string, feedback: RsiFeedbackInput): Promise<RsiSignalRecord>;
  evolve(options?: RsiEvolveOptions): Promise<RsiCycleRecord>;
  /**
   * Read-only check of whether enough untriaged failing runs have accumulated to trigger
   * `evolve()`. Evaluates evidence readiness (`failingRunCount >= minFailedRuns`) only and does
   * not mutate storage or check operational gates such as pause, active canary, or cooldown.
   */
  getEvolveReadiness(options?: {
    readonly scopeKey?: string | undefined;
  }): Promise<RsiEvolveReadiness>;
  /**
   * Acquires the scope's evolution lease briefly and marks orphaned `evaluating` revisions
   * left behind by crashed workers as `rejected`. Returns `lockHeld: true` without mutating
   * revisions if another worker currently holds an active lease.
   */
  reconcileStaleEvaluations(
    options?: RsiReconcileEvaluationsOptions,
  ): Promise<RsiReconcileEvaluationsResult>;
  /** Inspects the currently active evolution lease for the agent (or scope), if any. */
  getEvolutionLock(options?: {
    readonly scopeKey?: string | undefined;
  }): Promise<RsiLockLease | undefined>;
  checkRollouts(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutCheckResult>;
  replayRuns(
    runIds: readonly string[],
    options?: {
      readonly revisionId?: string | undefined;
      readonly scopeKey?: string | undefined;
      readonly stub?: RsiToolStubOptions | undefined;
    },
  ): Promise<readonly RsiReplayRunResult[]>;
  listRevisions(limit?: number, filter?: ListScopeFilter): Promise<readonly HarnessRevision[]>;
  getRevision(revisionId: string): Promise<HarnessRevision | undefined>;
  getRollout(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutState>;
  listRollouts(): Promise<readonly RolloutState[]>;
  setScopeOverride(
    scopeKey: string,
    patch: HarnessPatch,
    options?: {
      readonly rationale?: string | undefined;
      readonly evaluate?: boolean | undefined;
      readonly directPromote?: boolean | undefined;
    },
  ): Promise<HarnessRevision>;
  clearScope(scopeKey: string): Promise<void>;
  diffRevisions(fromRevisionId: string, toRevisionId: string): Promise<readonly HarnessDiffEntry[]>;
  getRevisionMetrics(
    revisionId: string,
    since?: string,
    options?: { readonly scopeKey?: string | undefined },
  ): Promise<RsiRevisionMetrics>;
  approve(
    revisionId: string,
    options?: { readonly directPromote?: boolean | undefined },
  ): Promise<RolloutState>;
  reject(revisionId: string, reason?: string): Promise<HarnessRevision>;
  promote(revisionId: string): Promise<RolloutState>;
  rollback(options?: {
    readonly targetRevisionId?: string | undefined;
    readonly reason?: string | undefined;
    readonly scopeKey?: string | undefined;
  }): Promise<RolloutState>;
  pause(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutState>;
  resume(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutState>;
  close(): Promise<void>;
};

/** Options accepted by `createRsiAdmin()` for lightweight control-plane & API usage without a model or harness. */
export type CreateRsiAdminOptions = {
  readonly agentId: string;
  readonly store: RsiStore;
  readonly rollout?: RsiRolloutOptions | undefined;
  readonly budgets?: RsiBudgetOptions | undefined;
  readonly minFailedRunsToTrigger?: number | undefined;
  readonly maxRunsPerCycle?: number | undefined;
  readonly negativeFeedbackThreshold?: number | undefined;
  readonly redactor?: Redactor | false | undefined;
  readonly now?: (() => Date) | undefined;
  readonly idGenerator?: (() => string) | undefined;
};

/**
 * Lightweight control-plane handle returned by `createRsiAdmin()`.
 * Supports reading state, checking evolution readiness, recording feedback, reconciling
 * orphaned evaluations, and managing rollouts without constructing a `CompletionModel` or harness.
 */
export type RsiAdmin = {
  readonly agentId: string;
  readonly store: RsiStore;
  listRevisions(limit?: number, filter?: ListScopeFilter): Promise<readonly HarnessRevision[]>;
  getRevision(revisionId: string): Promise<HarnessRevision | undefined>;
  getLatestEvalReceipt(revisionId: string): Promise<RsiEvalReceipt | undefined>;
  listEvalReceipts(limit?: number): Promise<readonly RsiEvalReceipt[]>;
  listCycles(options?: {
    readonly since?: string | undefined;
    readonly limit?: number | undefined;
    readonly scopeKey?: string | undefined;
    readonly allScopes?: boolean | undefined;
  }): Promise<readonly RsiCycleRecord[]>;
  listRuns(options?: Omit<ListRunsOptions, "agentId">): Promise<readonly RsiRunRecord[]>;
  getRun(runId: string): Promise<RsiRunRecord | undefined>;
  getRollout(options?: {
    readonly scopeKey?: string | undefined;
  }): Promise<RolloutState | undefined>;
  listRollouts(): Promise<readonly RolloutState[]>;
  getEvolveReadiness(options?: {
    readonly scopeKey?: string | undefined;
  }): Promise<RsiEvolveReadiness>;
  getEvolutionLock(options?: {
    readonly scopeKey?: string | undefined;
  }): Promise<RsiLockLease | undefined>;
  reconcileStaleEvaluations(
    options?: RsiReconcileEvaluationsOptions,
  ): Promise<RsiReconcileEvaluationsResult>;
  diffRevisions(fromRevisionId: string, toRevisionId: string): Promise<readonly HarnessDiffEntry[]>;
  getRevisionMetrics(
    revisionId: string,
    since?: string,
    options?: { readonly scopeKey?: string | undefined },
  ): Promise<RsiRevisionMetrics>;
  recordFeedback(runId: string, feedback: RsiFeedbackInput): Promise<RsiSignalRecord>;
  checkRollouts(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutCheckResult>;
  approve(
    revisionId: string,
    options?: { readonly directPromote?: boolean | undefined },
  ): Promise<RolloutState>;
  reject(revisionId: string, reason?: string): Promise<HarnessRevision>;
  promote(revisionId: string): Promise<RolloutState>;
  rollback(options?: {
    readonly targetRevisionId?: string | undefined;
    readonly reason?: string | undefined;
    readonly scopeKey?: string | undefined;
  }): Promise<RolloutState>;
  pause(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutState>;
  resume(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutState>;
  clearScope(scopeKey: string): Promise<void>;
  close(): Promise<void>;
};

export type ModelControlsOf<M extends CompletionModel> = CompletionControlValues<
  CompletionModelControlsOf<M>
>;

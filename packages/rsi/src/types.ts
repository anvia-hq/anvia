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

/** Explicitly opted-in mutable surface and bounds for an evolvable harness. */
export type EvolvableSurfaceSpec<
  ModelKey extends string = string,
  RetrievalKey extends string = string,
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
  readonly evolvable: EvolvableSurfaceSpec<Extract<keyof Models, string>, RetrievalKey>;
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
  readonly evolvable: EvolvableSurfaceSpec<Extract<keyof Models, string>, RetrievalKey>;
  readonly initialConfig: HarnessConfig;
  validateConfig(config: HarnessConfig): HarnessConfig;
  applyPatch(base: HarnessConfig, patch: HarnessPatch): HarnessConfig;
  diff(before: HarnessConfig, after: HarnessConfig): readonly HarnessDiffEntry[];
  describeBounds(): JsonObject;
  buildAgent(
    config: HarnessConfig,
    overrides?: {
      readonly observability?: AgentObservabilityOptions | undefined;
    },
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
  readonly parentId?: string | undefined;
  readonly skeletonHash: string;
  readonly config: HarnessConfig;
  readonly patch?: HarnessPatch | undefined;
  readonly rationale: string;
  readonly diagnosis?: string | undefined;
  readonly evidenceRunIds: readonly string[];
  readonly status: RevisionStatus;
  readonly rejectionReason?: string | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** Active rollout pointers and operational control state for an agent. */
export type RolloutState = {
  readonly agentId: string;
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

/** Recorded tool execution step captured inside a redacted run trajectory. */
export type RsiToolTraceStep = {
  readonly turn: number;
  readonly toolName: string;
  readonly args: string;
  readonly result?: string | undefined;
  readonly error?: string | undefined;
  readonly skipped?: boolean | undefined;
};

/** Compact, redacted production run record stored for triage and rollout health checks. */
export type RsiRunRecord = {
  readonly runId: string;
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
  readonly createdAt: string;
};

/** Audit record of one `evolve()` execution cycle. */
export type RsiCycleRecord = {
  readonly id: string;
  readonly agentId: string;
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

/** Query filter options for listing runs. */
export type ListRunsOptions = {
  readonly agentId: string;
  readonly revisionId?: string | undefined;
  readonly role?: RsiRunRole | undefined;
  readonly since?: string | undefined;
  readonly limit?: number | undefined;
};

/** Pluggable persistence backend for `@anvia/rsi`. */
export interface RsiStore {
  getRevision(revisionId: string): Promise<HarnessRevision | undefined>;
  listRevisions(agentId: string, limit?: number): Promise<readonly HarnessRevision[]>;
  putRevision(revision: HarnessRevision): Promise<void>;
  updateRevisionStatus(
    revisionId: string,
    status: RevisionStatus,
    options?: { readonly rejectionReason?: string | undefined; readonly updatedAt: string },
  ): Promise<void>;

  getRollout(agentId: string): Promise<RolloutState | undefined>;
  putRollout(rollout: RolloutState): Promise<void>;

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
    options?: { readonly since?: string | undefined; readonly limit?: number | undefined },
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

/** Context passed to a custom Coach proposer function. */
export type CoachProposeContext = {
  readonly agentId: string;
  readonly champion: HarnessRevision;
  readonly bounds: JsonObject;
  readonly failingRuns: readonly RsiRunRecord[];
  readonly signalsByRunId: ReadonlyMap<string, readonly RsiSignalRecord[]>;
  readonly rejectedHistory: readonly HarnessRevision[];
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
  readonly redactor?: Redactor | false | undefined;
  readonly estimateCost?: ((usage: Usage, modelKey: string) => number | undefined) | undefined;
};

/** Multi-objective gating criteria applied to `compareEvalResults()`. */
export type RsiPromotionPolicy = {
  readonly primaryMetric?: string | undefined;
  readonly minQualityDelta?: number | undefined;
  readonly maxRegressions?: number | undefined;
  readonly maxCostRatio?: number | undefined;
  readonly maxLatencyRatio?: number | undefined;
  readonly scoreTolerance?: number | undefined;
  readonly includeOptionalMetrics?: boolean | undefined;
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
  bootstrap(): Promise<RolloutState>;
  resolveRevision(routing?: {
    readonly sessionId?: string | undefined;
    readonly scopeKey?: string | undefined;
    readonly revisionId?: string | undefined;
  }): Promise<{ readonly revision: HarnessRevision; readonly role: RsiRunRole }>;
  resolveAgent(routing?: {
    readonly sessionId?: string | undefined;
    readonly scopeKey?: string | undefined;
    readonly revisionId?: string | undefined;
  }): Promise<{
    readonly agent: Agent<Output, Models[keyof Models], ContextDocument>;
    readonly revision: HarnessRevision;
    readonly role: RsiRunRole;
  }>;
  generate(
    options: RsiRunOptions<Output, Models[keyof Models]>,
  ): Promise<RsiGenerateOutcome<Output>>;
  stream(options: RsiRunOptions<Output, Models[keyof Models]>): Promise<RsiStreamResult<Output>>;
  recordFeedback(runId: string, feedback: RsiFeedbackInput): Promise<RsiSignalRecord>;
  evolve(): Promise<RsiCycleRecord>;
  checkRollouts(): Promise<RolloutCheckResult>;
  listRevisions(limit?: number): Promise<readonly HarnessRevision[]>;
  getRevision(revisionId: string): Promise<HarnessRevision | undefined>;
  getRollout(): Promise<RolloutState>;
  diffRevisions(fromRevisionId: string, toRevisionId: string): Promise<readonly HarnessDiffEntry[]>;
  getRevisionMetrics(revisionId: string, since?: string): Promise<RsiRevisionMetrics>;
  approve(
    revisionId: string,
    options?: { readonly directPromote?: boolean | undefined },
  ): Promise<RolloutState>;
  reject(revisionId: string, reason?: string): Promise<HarnessRevision>;
  promote(revisionId: string): Promise<RolloutState>;
  rollback(options?: {
    readonly targetRevisionId?: string | undefined;
    readonly reason?: string | undefined;
  }): Promise<RolloutState>;
  pause(): Promise<RolloutState>;
  resume(): Promise<RolloutState>;
  close(): Promise<void>;
};

export type ModelControlsOf<M extends CompletionModel> = CompletionControlValues<
  CompletionModelControlsOf<M>
>;

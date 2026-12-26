import type { z } from "zod";
import type { JsonObject, Usage } from "../completion";
import type { ChoiceAnswer } from "../decision/types";
import type {
  AgentObserverErrorPolicy,
  AgentObserverTraceInfo,
  AgentTraceInfo,
  AgentTraceOptions,
} from "../observability";

export type PipelineMetadata = {
  id?: string | undefined;
  name?: string | undefined;
  description?: string | undefined;
  metadata?: JsonObject | undefined;
};

export type PipelineOptions<Input, Parsed = Input> = {
  id: string;
  inputSchema: z.ZodType<Parsed, Input>;
  name?: string | undefined;
  description?: string | undefined;
  metadata?: JsonObject | undefined;
  observability?: PipelineObservabilityOptions | undefined;
};

export type PipelineStageMetadata = {
  id: string;
  name?: string | undefined;
  description?: string | undefined;
  metadata?: JsonObject | undefined;
};

/** Trace options that place an Agent run under the current stage. */
export type PipelineStageTrace = Pick<AgentTraceOptions, "traceId" | "parentObservationId">;

export type PipelineStageContext<Input> = {
  input: Input;
  runId: string;
  pipelineId: string;
  runMetadata?: JsonObject | undefined;
  abortSignal?: AbortSignal | undefined;
  /** Pass to `agent.generate({ trace })` so runs started by this stage join the pipeline trace. */
  trace?: PipelineStageTrace | undefined;
};

export type PipelineStageKind =
  | "input"
  | "step"
  | "pipeline"
  | "parallel"
  | "branch"
  | "agent"
  | "extractor"
  | "decision"
  | "route"
  | "output";

export type PipelineNodePath = readonly string[];

export type PipelineGraphNode = {
  id: string;
  path: PipelineNodePath;
  kind: PipelineStageKind;
  label: string;
  description?: string | undefined;
  metadata?: JsonObject | undefined;
  agentId?: string | undefined;
  agentName?: string | undefined;
  pipelineId?: string | undefined;
  branchKey?: string | undefined;
  /** Kind of stage that owns a `branch` node. */
  branchOf?: "parallel" | "route" | undefined;
};

export type PipelineGraphEdge = {
  id: string;
  source: PipelineNodePath;
  target: PipelineNodePath;
  label?: string | undefined;
};

export type PipelineGraph = PipelineMetadata & {
  id: string;
  nodes: PipelineGraphNode[];
  edges: PipelineGraphEdge[];
};

type PipelineRunEventBase = {
  runId: string;
  pipelineId: string;
  path: PipelineNodePath;
  node: PipelineGraphNode;
};

export type PipelineRunEvent =
  | (PipelineRunEventBase & {
      type: "stage_started";
      input?: unknown;
    })
  | (PipelineRunEventBase & {
      type: "stage_completed";
      durationMs: number;
      output?: unknown;
    })
  | (PipelineRunEventBase & {
      type: "stage_failed";
      durationMs: number;
      error: unknown;
    });

export type PipelineRunObserver = {
  onEvent(event: PipelineRunEvent): void | Promise<void>;
};

export type PipelineTraceOptions = AgentTraceOptions;
export type PipelineTraceInfo = AgentTraceInfo;
export type PipelineObserverTraceInfo = AgentObserverTraceInfo;
export type PipelineObserverErrorPolicy = AgentObserverErrorPolicy;

export type PipelineRunStartArgs = {
  readonly runId: string;
  readonly pipelineId: string;
  readonly pipelineName?: string | undefined;
  readonly pipelineDescription?: string | undefined;
  readonly pipelineMetadata?: JsonObject | undefined;
  readonly runMetadata?: JsonObject | undefined;
  readonly trace?: PipelineTraceOptions | undefined;
  readonly input: unknown;
};

export type PipelineRunEndArgs = {
  readonly runId: string;
  readonly pipelineId: string;
  readonly output: unknown;
  readonly durationMs: number;
};

export type PipelineRunErrorArgs = {
  readonly runId: string;
  readonly pipelineId: string;
  readonly status: "failed" | "cancelled";
  readonly error: unknown;
  readonly durationMs: number;
};

export type PipelineStageStartArgs = Readonly<PipelineRunEventBase> & {
  readonly input: unknown;
};

export type PipelineStageEndArgs = Readonly<PipelineRunEventBase> & {
  readonly output: unknown;
  readonly durationMs: number;
};

export type PipelineStageErrorArgs = Readonly<PipelineRunEventBase> & {
  readonly error: unknown;
  readonly durationMs: number;
};

export interface PipelineStageObservation {
  readonly trace?: PipelineObserverTraceInfo | undefined;
  end(args: PipelineStageEndArgs): void | Promise<void>;
  error?(args: PipelineStageErrorArgs): void | Promise<void>;
}

export interface PipelineRunObservation {
  readonly trace?: PipelineObserverTraceInfo | undefined;
  startStage?(
    args: PipelineStageStartArgs,
  ): PipelineStageObservation | undefined | Promise<PipelineStageObservation | undefined>;
  end(args: PipelineRunEndArgs): void | Promise<void>;
  error?(args: PipelineRunErrorArgs): void | Promise<void>;
}

export interface PipelineObserver {
  startRun(
    args: PipelineRunStartArgs,
  ): PipelineRunObservation | undefined | Promise<PipelineRunObservation | undefined>;
}

export type PipelineObserverMap = Readonly<Record<string, PipelineObserver>>;

export type PipelineObservabilityOptions<
  Observers extends PipelineObserverMap = PipelineObserverMap,
> = {
  readonly observers: Observers;
  readonly primaryTrace?: Extract<keyof Observers, string> | undefined;
  readonly errorPolicy?: PipelineObserverErrorPolicy | undefined;
};

export type PipelineRunOptions<Input> = {
  input: Input;
  runId?: string | undefined;
  metadata?: JsonObject | undefined;
  trace?: PipelineTraceOptions | undefined;
  abortSignal?: AbortSignal | undefined;
  observer?: PipelineRunObserver | undefined;
  failOnObserverError?: boolean | undefined;
};

export type PipelineRunResult<Output> = {
  runId: string;
  output: Awaited<Output>;
  trace?: PipelineTraceInfo | undefined;
};

export type PipelineBatchOptions<Input> = {
  inputs: Iterable<Input>;
  concurrency: number;
  metadata?: JsonObject | undefined;
  trace?: PipelineTraceOptions | undefined;
  abortSignal?: AbortSignal | undefined;
  observer?: PipelineRunObserver | undefined;
  failOnObserverError?: boolean | undefined;
};

export type PipelineBatchItem<Output> =
  | {
      status: "completed";
      runId: string;
      output: Awaited<Output>;
      trace?: PipelineTraceInfo | undefined;
    }
  | {
      status: "failed";
      runId: string;
      error: unknown;
    };

export type PipelineStageObserversHandle = {
  readonly trace: PipelineTraceInfo | undefined;
  end(args: PipelineStageEndArgs): Promise<void>;
  error(args: PipelineStageErrorArgs): Promise<void>;
};

export type PipelineRunObserversHandle = {
  readonly trace: PipelineTraceInfo | undefined;
  startStage(args: PipelineStageStartArgs): Promise<PipelineStageObserversHandle>;
  end(args: PipelineRunEndArgs): Promise<void>;
  error(args: PipelineRunErrorArgs): Promise<void>;
};

export type PipelineOutput<Value> = Value extends {
  run(options: PipelineRunOptions<never>): Promise<PipelineRunResult<infer Output>>;
}
  ? Awaited<Output>
  : never;

export type ParallelOutput<Branches extends Record<string, unknown>> = {
  [Key in keyof Branches]: PipelineOutput<Branches[Key]>;
};

/** Output of a route stage, discriminated by the selected branch. */
export type RouteOutput<Branches extends Record<string, unknown>> = {
  [Key in Extract<keyof Branches, string>]: {
    branch: Key;
    answer: ChoiceAnswer<Extract<keyof Branches, string>>;
    /** Usage of the routing decision only; omitted when the provider does not report it. */
    usage?: Usage | undefined;
    output: PipelineOutput<Branches[Key]>;
  };
}[Extract<keyof Branches, string>];

export type PipelineRunContext = {
  runId: string;
  pipelineId: string;
  runMetadata?: JsonObject | undefined;
  abortSignal?: AbortSignal | undefined;
  observer?: PipelineRunObserver | undefined;
  failOnObserverError: boolean;
  observability: PipelineRunObserversHandle;
};

export type PipelineExecutor<Input, Output> = (
  input: Input,
  context: PipelineRunContext,
  pathPrefix: PipelineNodePath,
) => Output | Promise<Output>;

export type PipelineState = {
  graph: PipelineGraph;
  terminalPaths: PipelineNodePath[];
  stageIds: ReadonlySet<string>;
  nextEdgeIndex: number;
};

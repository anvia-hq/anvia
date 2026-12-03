import {
  CheckCircle,
  CircleNotch,
  Code,
  FlowArrow,
  FunnelSimple,
  GitBranch,
  GitFork,
  Robot,
  SignIn,
  SignOut,
  Signpost,
  WarningCircle,
  type Icon,
} from "@phosphor-icons/react";
import { type Edge, Handle, MarkerType, type Node, type NodeProps, Position } from "@xyflow/react";
import type {
  StudioPipelineDetail,
  StudioPipelineLogEntry,
  StudioPipelineStageRunRecord,
} from "../../../../types";
import { StudioIcon } from "../../components/ui/icon";

export const nodeTypes = {
  pipelineStage: PipelineStageNode,
};

export type PipelineFlow = { nodes: Node[]; edges: Edge[] };

const flowEdgeColor = "var(--muted-foreground)";
const flowCompletedEdgeColor = "var(--foreground)";
const flowFailedEdgeColor = "var(--destructive)";
const flowBackgroundColor = "var(--background)";
export const flowMutedForegroundColor = "var(--muted-foreground)";

export type NodeStatus = "running" | "completed" | "failed";

export type NodeExecution = {
  status: NodeStatus;
  durationMs?: number | undefined;
  input?: unknown;
  output?: unknown;
  error?: unknown;
  startedAt?: string | undefined;
  endedAt?: string | undefined;
};

type PipelineNodeData = {
  label: string;
  kind: StudioPipelineDetail["graph"]["nodes"][number]["kind"];
  description: string | undefined;
  status: NodeStatus | undefined;
  durationMs: number | undefined;
  branchKey: string | undefined;
  agentName: string | undefined;
};

export function stageKindIcon(kind: string): Icon {
  switch (kind) {
    case "input":
      return SignIn;
    case "output":
      return SignOut;
    case "parallel":
      return GitFork;
    case "branch":
      return GitBranch;
    case "agent":
      return Robot;
    case "extractor":
      return FunnelSimple;
    case "decision":
    case "route":
      return Signpost;
    case "pipeline":
      return FlowArrow;
    default:
      return Code;
  }
}

export function stageKindLabel(kind: string): string {
  switch (kind) {
    case "input":
      return "Input";
    case "output":
      return "Output";
    case "step":
      return "Step";
    case "parallel":
      return "Parallel";
    case "branch":
      return "Branch";
    case "agent":
      return "Agent";
    case "extractor":
      return "Extractor";
    case "decision":
      return "Decision";
    case "route":
      return "Route";
    case "pipeline":
      return "Sub-pipeline";
    default:
      return kind;
  }
}

function PipelineStageNode(props: NodeProps<Node<PipelineNodeData>>) {
  const { label, kind, description, status, durationMs, agentName } = props.data;
  const isBoundary = kind === "input" || kind === "output";
  const IconComponent = stageKindIcon(kind);

  return (
    <article
      className={[
        "group relative w-[252px] cursor-pointer rounded-xl bg-card px-3.5 py-3 text-left transition-all duration-150",
        nodeRingClass(props.selected === true, status),
      ].join(" ")}
    >
      {kind !== "input" ? (
        <Handle
          type="target"
          position={Position.Top}
          className="!h-2 !w-2 !border-2 !border-background !bg-muted-foreground/60"
        />
      ) : null}

      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className={[
            "flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors",
            iconTileClass(status, isBoundary),
          ].join(" ")}
        >
          <StudioIcon icon={IconComponent} size={15} aria-hidden="true" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium leading-tight text-foreground">{label}</div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
            <span className="truncate">{agentName ?? stageKindLabel(kind)}</span>
            {durationMs !== undefined ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 tabular-nums">{formatStageDuration(durationMs)}</span>
              </>
            ) : null}
          </div>
        </div>

        <NodeStatusGlyph status={status} />
      </div>

      {description !== undefined && description.length > 0 ? (
        <p className="m-0 mt-2 line-clamp-1 text-xs leading-4 text-muted-foreground">
          {description}
        </p>
      ) : null}

      {kind !== "output" ? (
        <Handle
          type="source"
          position={Position.Bottom}
          className="!h-2 !w-2 !border-2 !border-background !bg-muted-foreground/60"
        />
      ) : null}
    </article>
  );
}

function nodeRingClass(selected: boolean, status: NodeStatus | undefined): string {
  if (selected) {
    return "ring-2 ring-foreground shadow-sm";
  }

  if (status === "failed") {
    return "ring-1.5 ring-destructive hover:ring-2";
  }

  if (status === "running") {
    return "ring-2 ring-foreground/80 shadow-sm";
  }

  if (status === "completed") {
    return "ring-1 ring-border hover:ring-foreground/45";
  }

  return "ring-1 ring-border/80 hover:ring-foreground/35";
}

function iconTileClass(status: NodeStatus | undefined, isBoundary: boolean): string {
  if (status === "failed") {
    return "bg-status-danger-fill text-status-danger-ink";
  }

  if (status === "completed") {
    return "bg-status-success-fill text-status-success-ink";
  }

  if (status === "running") {
    return "bg-foreground text-background";
  }

  return isBoundary
    ? "bg-secondary text-foreground"
    : "bg-muted text-muted-foreground group-hover:text-foreground";
}

function NodeStatusGlyph(props: { status: NodeStatus | undefined }) {
  if (props.status === "running") {
    return (
      <StudioIcon
        icon={CircleNotch}
        size={16}
        className="shrink-0 animate-spin text-foreground"
        aria-label="Running"
      />
    );
  }

  if (props.status === "completed") {
    return (
      <StudioIcon
        icon={CheckCircle}
        weight="fill"
        size={16}
        className="shrink-0 text-status-success-ink"
        aria-label="Completed"
      />
    );
  }

  if (props.status === "failed") {
    return (
      <StudioIcon
        icon={WarningCircle}
        weight="fill"
        size={16}
        className="shrink-0 text-destructive"
        aria-label="Failed"
      />
    );
  }

  return null;
}

export function nodeExecutionFromLogs(
  logs: StudioPipelineLogEntry[],
  activeRunId: string,
  runSummary?: {
    status: "running" | "success" | "error";
    input?: unknown;
    output?: unknown;
    error?: unknown;
    stages?: StudioPipelineStageRunRecord[] | undefined;
    durationMs?: number | undefined;
    startedAt?: string | undefined;
    endedAt?: string | undefined;
  },
): Map<string, NodeExecution> {
  const executions = new Map<string, NodeExecution>();

  if (activeRunId.length === 0) {
    return executions;
  }

  const inputKey = pipelineNodeKey(["$input"]);
  const outputKey = pipelineNodeKey(["$output"]);

  if (runSummary !== undefined) {
    executions.set(inputKey, {
      status: "completed",
      output: runSummary.input,
      startedAt: runSummary.startedAt,
      endedAt: runSummary.startedAt,
    });
  }

  for (const log of logs) {
    if (log.runId !== activeRunId) {
      continue;
    }

    if (log.event === "pipeline.run_started" && !executions.has(inputKey)) {
      executions.set(inputKey, {
        status: "completed",
        startedAt: log.timestamp,
        endedAt: log.timestamp,
      });
    }

    if (log.event === "pipeline.run_completed") {
      const durationMs =
        typeof log.metadata?.durationMs === "number" ? log.metadata.durationMs : undefined;
      executions.set(outputKey, {
        status: "completed",
        durationMs,
        output: runSummary?.output,
        endedAt: log.timestamp,
      });
    }

    if (log.event === "pipeline.run_failed") {
      const durationMs =
        typeof log.metadata?.durationMs === "number" ? log.metadata.durationMs : undefined;
      executions.set(outputKey, {
        status: "failed",
        durationMs,
        error: runSummary?.error ?? log.metadata?.error,
        endedAt: log.timestamp,
      });
    }

    const nodePath = metadataPath(log.metadata, "nodePath");

    if (nodePath === undefined) {
      continue;
    }

    const nodeId = pipelineNodeKey(nodePath);
    const existing = executions.get(nodeId);

    if (log.event.endsWith(".started")) {
      executions.set(nodeId, {
        ...existing,
        status: "running",
        startedAt: log.timestamp,
      });
    }

    if (log.event.endsWith(".completed")) {
      const durationMs =
        typeof log.metadata?.durationMs === "number" ? log.metadata.durationMs : undefined;
      executions.set(nodeId, {
        ...existing,
        status: "completed",
        durationMs,
        endedAt: log.timestamp,
      });
    }

    if (log.event.endsWith(".failed")) {
      const durationMs =
        typeof log.metadata?.durationMs === "number" ? log.metadata.durationMs : undefined;
      const failedExecution: NodeExecution = {
        ...existing,
        status: "failed",
        durationMs,
        endedAt: log.timestamp,
      };

      if (log.metadata !== undefined && "error" in log.metadata) {
        failedExecution.error = log.metadata.error;
      }

      executions.set(nodeId, failedExecution);
    }
  }

  for (const stage of runSummary?.stages ?? []) {
    const nodeId = pipelineNodeKey(stage.path);
    const existing = executions.get(nodeId);
    const merged: NodeExecution = {
      ...existing,
      status: stage.status,
      durationMs: stage.durationMs ?? existing?.durationMs,
      startedAt: stage.startedAt ?? existing?.startedAt,
      endedAt: stage.endedAt ?? existing?.endedAt,
    };

    if (stage.input !== undefined) merged.input = stage.input;

    if (stage.output !== undefined) merged.output = stage.output;

    if (stage.error !== undefined) merged.error = stage.error;

    executions.set(nodeId, merged);
  }

  if (runSummary !== undefined && !executions.has(outputKey)) {
    if (runSummary.status === "success") {
      executions.set(outputKey, {
        status: "completed",
        durationMs: runSummary.durationMs,
        output: runSummary.output,
        endedAt: runSummary.endedAt,
      });
    } else if (runSummary.status === "error") {
      executions.set(outputKey, {
        status: "failed",
        durationMs: runSummary.durationMs,
        error: runSummary.error,
        endedAt: runSummary.endedAt,
      });
    }
  }

  return executions;
}

export function nodeStatusFromLogs(
  logs: StudioPipelineLogEntry[],
  activeRunId: string,
): Map<string, NodeStatus> {
  const executions = nodeExecutionFromLogs(logs, activeRunId);
  const statuses = new Map<string, NodeStatus>();

  for (const [nodeId, execution] of executions) {
    statuses.set(nodeId, execution.status);
  }

  return statuses;
}

export function toFlow(
  graph: StudioPipelineDetail["graph"],
  executions: Map<string, NodeExecution>,
): PipelineFlow {
  const depths = nodeDepths(graph);
  const depthSlots = new Map<number, number>();
  const depthCounts = new Map<number, number>();

  for (const depth of depths.values()) {
    depthCounts.set(depth, (depthCounts.get(depth) ?? 0) + 1);
  }

  const nodes: Node[] = graph.nodes.map((node) => {
    const nodeId = pipelineNodeKey(node.path);
    const depth = depths.get(nodeId) ?? 0;
    const slot = depthSlots.get(depth) ?? 0;
    depthSlots.set(depth, slot + 1);
    const count = depthCounts.get(depth) ?? 1;
    const execution = executions.get(nodeId);
    return {
      id: nodeId,
      type: "pipelineStage",
      position: {
        x: (slot - (count - 1) / 2) * 304,
        y: depth * 144,
      },
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: {
        label: node.label,
        kind: node.kind,
        description: node.description,
        status: execution?.status,
        durationMs: execution?.durationMs,
        branchKey: node.branchKey,
        agentName: node.agentName,
      },
    };
  });

  const edges: Edge[] = graph.edges.map((edge) => {
    const source = pipelineNodeKey(edge.source);
    const target = pipelineNodeKey(edge.target);
    const sourceStatus = executions.get(source)?.status;
    const targetStatus = executions.get(target)?.status;
    const edgeState = resolveEdgeState(sourceStatus, targetStatus);
    const stroke = edgeStrokeColor(edgeState);

    return {
      id: edge.id,
      source,
      target,
      type: "smoothstep",
      animated: edgeState === "running",
      className: `pipeline-flow-edge pipeline-flow-edge--${edgeState}`,
      label: edge.label,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 10,
        height: 10,
        color: stroke,
      },
      style: {
        stroke,
        strokeWidth: edgeState === "idle" ? 1.5 : 1.8,
        opacity: edgeState === "idle" ? 0.55 : 0.9,
      },
      labelShowBg: true,
      labelStyle: {
        fill: flowMutedForegroundColor,
        fontSize: 11,
        fontWeight: 600,
      },
      labelBgStyle: {
        fill: flowBackgroundColor,
        fillOpacity: 0.94,
      },
      labelBgPadding: [6, 3],
      labelBgBorderRadius: 4,
    };
  });

  return { nodes, edges };
}

type EdgeState = "idle" | "running" | "completed" | "failed";

function resolveEdgeState(
  sourceStatus: NodeStatus | undefined,
  targetStatus: NodeStatus | undefined,
): EdgeState {
  if (targetStatus === "failed") {
    return "failed";
  }

  if (targetStatus === "running") {
    return "running";
  }

  if (sourceStatus === "completed" && targetStatus === "completed") {
    return "completed";
  }

  return "idle";
}

function edgeStrokeColor(state: EdgeState): string {
  switch (state) {
    case "failed":
      return flowFailedEdgeColor;
    case "running":
    case "completed":
      return flowCompletedEdgeColor;
    default:
      return flowEdgeColor;
  }
}

function nodeDepths(graph: StudioPipelineDetail["graph"]): Map<string, number> {
  const depths = new Map<string, number>();
  for (const node of graph.nodes) {
    depths.set(pipelineNodeKey(node.path), 0);
  }

  for (let index = 0; index < graph.nodes.length; index += 1) {
    let changed = false;
    for (const edge of graph.edges) {
      const source = pipelineNodeKey(edge.source);
      const target = pipelineNodeKey(edge.target);
      const sourceDepth = depths.get(source);

      if (sourceDepth === undefined || !depths.has(target)) {
        continue;
      }

      const nextDepth = sourceDepth + 1;

      if (nextDepth > (depths.get(target) ?? 0)) {
        depths.set(target, nextDepth);
        changed = true;
      }
    }

    if (!changed) {
      break;
    }
  }
  return depths;
}

function metadataPath(
  metadata: StudioPipelineLogEntry["metadata"],
  key: string,
): string[] | undefined {
  const value = metadata?.[key];
  return Array.isArray(value) && value.every((segment) => typeof segment === "string")
    ? value
    : undefined;
}

export function pipelineNodeKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

export function formatStageDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

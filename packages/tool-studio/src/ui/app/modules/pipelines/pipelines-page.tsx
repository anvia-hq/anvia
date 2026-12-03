import {
  ArrowClockwise,
  ArrowLeft,
  ArrowUUpLeft,
  CaretLeft,
  CaretRight,
  Check,
  CheckCircle,
  Circle,
  CircleNotch,
  Copy,
  Play,
  Stop,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
  useStore,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import type {
  StudioConfig,
  StudioPipelineDetail,
  StudioPipelineLogEntry,
  StudioPipelineRunRecord,
} from "../../../../types";
import { Button } from "../../components/ui/button";
import { StudioIcon } from "../../components/ui/icon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { StudioEmptyState, StudioPageShell, StudioSurface } from "../../components/ui/studio";
import { JsonSyntax, JsonValueView } from "../shared/renderers";
import {
  flowMutedForegroundColor,
  formatStageDuration,
  type NodeExecution,
  nodeExecutionFromLogs,
  type NodeStatus,
  nodeTypes,
  type PipelineFlow,
  pipelineNodeKey,
  stageKindIcon,
  stageKindLabel,
  toFlow,
} from "./pipeline-flow";
import { inputPreviewText, samplePipelineInput } from "./pipeline-input";
import { PipelineInputEditor } from "./pipeline-input-editor";

export type PipelineSidebarTab = "run" | "history" | "logs";

type PipelineGraphNode = StudioPipelineDetail["graph"]["nodes"][number];

type PipelineStepItem = {
  id: string;
  node: PipelineGraphNode;
  execution: NodeExecution | undefined;
};

export function PipelinesPage(props: {
  pipelines: StudioConfig["pipelines"];
  selectedPipelineId: string;
  detail: StudioPipelineDetail | undefined;
  logs: StudioPipelineLogEntry[];
  activeRunId: string;
  runs: StudioPipelineRunRecord[];
  enabled: boolean;
  detailLoading: boolean;
  logsLoading: boolean;
  runsLoading: boolean;
  runState: "idle" | "running";
  runInput: string;
  runOutput: string;
  runError?: string;
  theme: "light" | "dark";
  activeTab: PipelineSidebarTab;
  onSelectPipeline: (pipelineId: string) => void;
  onRunInputChange: (value: string) => void;
  onRun: () => void;
  onStop?: () => void;
  onTabChange: (tab: PipelineSidebarTab) => void;
  onReplayRun: (runId: string) => void;
  onInspectRun?: (runId: string) => void;
}) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | undefined>();
  const graph = props.detail?.graph;
  const activeRunRecord = useMemo(
    () =>
      props.activeRunId.length > 0
        ? props.runs.find((run) => run.runId === props.activeRunId)
        : undefined,
    [props.activeRunId, props.runs],
  );
  const runSummary = useMemo(() => {
    if (activeRunRecord !== undefined) {
      return {
        status: activeRunRecord.status,
        input: activeRunRecord.input,
        output: activeRunRecord.output,
        error: activeRunRecord.error,
        stages: activeRunRecord.stages,
        durationMs: activeRunRecord.durationMs,
        startedAt: activeRunRecord.startedAt,
        endedAt: activeRunRecord.endedAt,
      };
    }

    if (props.activeRunId.length === 0) {
      return undefined;
    }

    let parsedInput: unknown;
    try {
      parsedInput = JSON.parse(props.runInput);
    } catch {
      parsedInput = props.runInput;
    }

    const parsedOutput = parseOptionalJson(props.runOutput);
    const hasError = (props.runError ?? "").length > 0;
    let status: "running" | "success" | "error" = "success";

    if (props.runState === "running") {
      status = "running";
    } else if (hasError) {
      status = "error";
    }

    return {
      status,
      input: parsedInput,
      output: props.runOutput.length > 0 ? parsedOutput : undefined,
      error: hasError ? props.runError : undefined,
    };
  }, [
    activeRunRecord,
    props.activeRunId,
    props.runError,
    props.runInput,
    props.runOutput,
    props.runState,
  ]);

  const nodeExecutions = useMemo(
    () => nodeExecutionFromLogs(props.logs, props.activeRunId, runSummary),
    [props.logs, props.activeRunId, runSummary],
  );

  const flow = useMemo(() => {
    if (graph === undefined) {
      return { nodes: [], edges: [] } satisfies PipelineFlow;
    }

    const base = toFlow(graph, nodeExecutions);
    return {
      ...base,
      nodes: base.nodes.map((node) => ({ ...node, selected: node.id === selectedNodeId })),
    };
  }, [graph, nodeExecutions, selectedNodeId]);

  const allNodes = useMemo<PipelineStepItem[]>(
    () =>
      (graph?.nodes ?? []).map((node) => {
        const id = pipelineNodeKey(node.path);
        return { id, node, execution: nodeExecutions.get(id) };
      }),
    [graph, nodeExecutions],
  );

  const stageSteps = useMemo<PipelineStepItem[]>(
    () => allNodes.filter((item) => item.node.kind !== "input" && item.node.kind !== "output"),
    [allNodes],
  );

  const selectedStage = useMemo(
    () =>
      selectedNodeId === undefined
        ? undefined
        : allNodes.find((item) => item.id === selectedNodeId),
    [allNodes, selectedNodeId],
  );

  if (!props.enabled || (!props.detailLoading && props.pipelines.length === 0)) {
    return (
      <StudioPageShell aria-label="Pipelines">
        <StudioEmptyState
          title={props.enabled ? "No pipelines" : "Pipelines unavailable"}
          text={
            props.enabled
              ? "No pipeline records are available in this Studio runtime."
              : "This Studio runtime does not expose pipelines."
          }
        />
      </StudioPageShell>
    );
  }

  return (
    <StudioPageShell aria-label="Pipelines">
      <div className="grid min-h-0 min-w-0">
        <StudioSurface className="grid grid-cols-[minmax(0,1fr)_420px] xl:grid-cols-[minmax(0,1fr)_460px] max-lg:grid-cols-1">
          <div className="relative min-h-0 min-w-0 overflow-hidden border-r border-hair bg-background max-lg:min-h-[360px] max-lg:border-b max-lg:border-r-0">
            {graph !== undefined ? (
              <PipelineCanvasHud
                detail={props.detail}
                runState={props.runState}
                activeRunRecord={activeRunRecord}
                runError={props.runError ?? ""}
                hasSelectedNode={selectedStage !== undefined}
                stageCount={stageSteps.length}
                completedStageCount={
                  stageSteps.filter((step) => step.execution?.status === "completed").length
                }
              />
            ) : null}

            {props.detailLoading && graph === undefined ? (
              <div className="grid h-full min-h-96 place-items-center p-6">
                <div className="grid w-full max-w-sm gap-4">
                  <div className="mx-auto h-14 w-60 animate-pulse rounded-xl bg-muted" />
                  <div className="mx-auto h-14 w-60 animate-pulse rounded-xl bg-muted" />
                  <div className="mx-auto h-14 w-60 animate-pulse rounded-xl bg-muted" />
                </div>
              </div>
            ) : null}

            {!props.detailLoading && graph === undefined ? (
              <StudioEmptyState
                className="h-full border-0"
                title={props.pipelines.length === 0 ? "No pipelines" : "No pipeline selected"}
                text={
                  props.pipelines.length === 0
                    ? "No pipeline records are available in this Studio runtime."
                    : "Choose a registered pipeline to inspect its graph and runtime logs."
                }
              />
            ) : null}

            {graph !== undefined ? (
              <ReactFlow
                nodes={flow.nodes}
                edges={flow.edges}
                className="pipeline-flow"
                style={
                  {
                    "--xy-edge-stroke": "var(--muted-foreground)",
                    "--xy-edge-stroke-width": "1.5",
                    "--xy-edge-stroke-selected": "var(--foreground)",
                  } as CSSProperties
                }
                fitView
                fitViewOptions={{ padding: 0.22, maxZoom: 0.98 }}
                minZoom={0.4}
                maxZoom={1.4}
                colorMode={props.theme}
                nodeTypes={nodeTypes}
                proOptions={{ hideAttribution: true }}
                defaultEdgeOptions={{
                  type: "smoothstep",
                  focusable: true,
                }}
                onNodeClick={(_, node) => setSelectedNodeId(node.id)}
                onPaneClick={() => setSelectedNodeId(undefined)}
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={16}
                  size={1.4}
                  color={flowMutedForegroundColor}
                  className="opacity-30"
                />
                <Controls showInteractive={false} />
                <FitViewWhenReady signature={`${props.selectedPipelineId}:${flow.nodes.length}`} />
              </ReactFlow>
            ) : null}
          </div>

          <PipelineInspectorSidebar
            pipelines={props.pipelines}
            selectedPipelineId={props.selectedPipelineId}
            detail={props.detail}
            logs={props.logs}
            runs={props.runs}
            logsLoading={props.logsLoading}
            runsLoading={props.runsLoading}
            runState={props.runState}
            runInput={props.runInput}
            runOutput={props.runOutput}
            runError={props.runError ?? ""}
            activeRunId={props.activeRunId}
            activeRunRecord={activeRunRecord}
            activeTab={props.activeTab}
            allNodes={allNodes}
            stageSteps={stageSteps}
            selectedStage={selectedStage}
            onSelectNode={setSelectedNodeId}
            onClearSelectedNode={() => setSelectedNodeId(undefined)}
            onSelectPipeline={(pipelineId) => {
              setSelectedNodeId(undefined);
              props.onSelectPipeline(pipelineId);
            }}
            onRunInputChange={props.onRunInputChange}
            onRun={props.onRun}
            onStop={props.onStop}
            onTabChange={(tab) => {
              setSelectedNodeId(undefined);
              props.onTabChange(tab);
            }}
            onReplayRun={(runId) => {
              setSelectedNodeId(undefined);
              props.onTabChange("run");
              props.onReplayRun(runId);
            }}
            onInspectRun={(runId) => {
              setSelectedNodeId(undefined);
              props.onInspectRun?.(runId);
              props.onTabChange("run");
            }}
          />
        </StudioSurface>
      </div>
    </StudioPageShell>
  );
}

function PipelineCanvasHud(props: {
  detail: StudioPipelineDetail | undefined;
  runState: "idle" | "running";
  activeRunRecord: StudioPipelineRunRecord | undefined;
  runError: string;
  hasSelectedNode: boolean;
  stageCount: number;
  completedStageCount: number;
}) {
  return (
    <>
      <div className="pointer-events-none absolute left-4 top-4 z-10 flex flex-wrap items-center gap-2">
        <div className="pointer-events-auto inline-flex items-center gap-2 rounded-lg border border-border/80 bg-background/90 px-2.5 py-1.5 text-xs text-muted-foreground backdrop-blur">
          <span className="font-medium tabular-nums text-foreground">
            {props.stageCount} {props.stageCount === 1 ? "stage" : "stages"}
          </span>
          {props.detail?.hasParallelStages ? (
            <>
              <span aria-hidden="true">·</span>
              <span>Parallel</span>
            </>
          ) : null}
          {props.detail !== undefined && props.detail.agentCount > 0 ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {props.detail.agentCount} {props.detail.agentCount === 1 ? "agent" : "agents"}
              </span>
            </>
          ) : null}
        </div>

        <PipelineCanvasRunBadge
          runState={props.runState}
          activeRunRecord={props.activeRunRecord}
          runError={props.runError}
          stageCount={props.stageCount}
          completedStageCount={props.completedStageCount}
        />
      </div>

      {!props.hasSelectedNode ? (
        <div className="pointer-events-none absolute bottom-4 right-4 z-10 rounded-lg border border-border/70 bg-background/85 px-2.5 py-1 text-xs text-muted-foreground backdrop-blur max-sm:hidden">
          Click any stage to inspect
        </div>
      ) : null}
    </>
  );
}

function PipelineCanvasRunBadge(props: {
  runState: "idle" | "running";
  activeRunRecord: StudioPipelineRunRecord | undefined;
  runError: string;
  stageCount: number;
  completedStageCount: number;
}) {
  if (props.runState === "running") {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-2.5 py-1.5 text-xs font-medium text-background">
        <StudioIcon icon={CircleNotch} size={13} className="animate-spin" aria-hidden="true" />
        <span>Running</span>
        <span className="tabular-nums opacity-80">
          {props.completedStageCount}/{props.stageCount}
        </span>
      </div>
    );
  }

  if (props.activeRunRecord !== undefined) {
    const isError = props.activeRunRecord.status === "error";
    return (
      <div
        className={[
          "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium",
          isError
            ? "bg-status-danger-fill text-status-danger-ink"
            : "bg-status-success-fill text-status-success-ink",
        ].join(" ")}
      >
        <StudioIcon
          icon={isError ? WarningCircle : CheckCircle}
          weight="fill"
          size={13}
          aria-hidden="true"
        />
        <span>{isError ? "Failed" : "Succeeded"}</span>
        {props.activeRunRecord.durationMs !== undefined ? (
          <span className="tabular-nums opacity-80">
            · {formatStageDuration(props.activeRunRecord.durationMs)}
          </span>
        ) : null}
      </div>
    );
  }

  if (props.runError.length > 0) {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg bg-status-danger-fill px-2.5 py-1.5 text-xs font-medium text-status-danger-ink">
        <StudioIcon icon={WarningCircle} weight="fill" size={13} aria-hidden="true" />
        <span>Failed</span>
      </div>
    );
  }

  return null;
}

/**
 * React Flow only fits the view once on mount. After a refresh the canvas can still be
 * 0px wide at that moment, which leaves the graph panned off-screen. Re-fit whenever the
 * canvas gets a real size, its nodes are measured, or the pipeline changes.
 */
function FitViewWhenReady(props: { signature: string }) {
  const { fitView } = useReactFlow();
  const initialized = useNodesInitialized();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);

  useEffect(() => {
    if (!initialized || width === 0 || height === 0) {
      return;
    }

    void fitView({ padding: 0.22, maxZoom: 0.98, minZoom: 0.4 });
  }, [initialized, width, height, props.signature, fitView]);

  return null;
}

function PipelineInspectorSidebar(props: {
  pipelines: StudioConfig["pipelines"];
  selectedPipelineId: string;
  detail: StudioPipelineDetail | undefined;
  logs: StudioPipelineLogEntry[];
  runs: StudioPipelineRunRecord[];
  logsLoading: boolean;
  runsLoading: boolean;
  runState: "idle" | "running";
  runInput: string;
  runOutput: string;
  runError: string;
  activeRunId: string;
  activeRunRecord: StudioPipelineRunRecord | undefined;
  activeTab: PipelineSidebarTab;
  allNodes: PipelineStepItem[];
  stageSteps: PipelineStepItem[];
  selectedStage: PipelineStepItem | undefined;
  onSelectPipeline: (pipelineId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onClearSelectedNode: () => void;
  onRunInputChange: (value: string) => void;
  onRun: () => void;
  onStop?: (() => void) | undefined;
  onTabChange: (tab: PipelineSidebarTab) => void;
  onReplayRun: (runId: string) => void;
  onInspectRun: (runId: string) => void;
}) {
  const sampleInput = useMemo(
    () => samplePipelineInput(props.detail?.metadata),
    [props.detail?.metadata],
  );
  const selectedIndex = props.pipelines.findIndex(
    (pipeline) => pipeline.id === props.selectedPipelineId,
  );
  const owner =
    typeof props.detail?.metadata?.owner === "string" ? props.detail.metadata.owner : undefined;

  return (
    <aside className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background">
      <header className="grid border-b border-hair px-5 pt-4">
        <div className="grid min-w-0 gap-2">
          {props.pipelines.length > 1 ? (
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>Pipeline</span>
                <span className="tabular-nums">
                  {selectedIndex >= 0 ? selectedIndex + 1 : 1} of {props.pipelines.length}
                </span>
              </div>
              <Select value={props.selectedPipelineId} onValueChange={props.onSelectPipeline}>
                <SelectTrigger className="h-9 w-full justify-between gap-2 rounded-lg border border-border bg-card px-3 text-sm font-semibold text-foreground shadow-none hover:border-foreground/40 hover:bg-card focus:ring-ring">
                  <SelectValue placeholder="Select pipeline" />
                </SelectTrigger>
                <SelectContent>
                  {props.pipelines.map((pipeline) => (
                    <SelectItem key={pipeline.id} value={pipeline.id} className="text-sm">
                      <span className="flex items-center gap-2">
                        <span>{pipeline.name ?? pipeline.id}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          ({pipeline.stageCount})
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <h1 className="m-0 truncate text-base font-semibold tracking-tight text-foreground">
              {props.detail?.name ?? props.pipelines[0]?.name ?? "Pipeline"}
            </h1>
          )}

          {props.detail?.description !== undefined && props.detail.description.length > 0 ? (
            <p className="m-0 text-pretty text-xs leading-5 text-muted-foreground">
              {props.detail.description}
            </p>
          ) : null}

          {owner !== undefined ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground/80">
              <span>Owner: {owner}</span>
            </div>
          ) : null}
        </div>

        <PipelineSidebarTabs
          activeTab={props.activeTab}
          runCount={props.runs.length}
          logCount={props.logs.length}
          hasSelectedStage={props.selectedStage !== undefined}
          onChange={props.onTabChange}
        />
      </header>

      <div
        className={[
          "min-h-0 min-w-0 px-5 py-5",
          props.selectedStage === undefined && props.activeTab === "logs"
            ? "grid overflow-hidden"
            : "overflow-auto",
        ].join(" ")}
      >
        {props.selectedStage !== undefined ? (
          <StageInspectorPanel
            stage={props.selectedStage}
            allNodes={props.allNodes}
            runState={props.runState}
            hasActiveRun={props.activeRunId.length > 0}
            onSelectNode={props.onSelectNode}
            onClose={props.onClearSelectedNode}
            onRun={() => {
              props.onClearSelectedNode();
              props.onTabChange("run");
              props.onRun();
            }}
          />
        ) : null}

        {props.selectedStage === undefined && props.activeTab === "run" ? (
          <div aria-labelledby={pipelineTabId("run")} id={pipelinePanelId("run")} role="tabpanel">
            <PipelineRunPanel
              detail={props.detail}
              inputSchema={props.detail?.inputSchema}
              sampleInput={sampleInput}
              runInput={props.runInput}
              runState={props.runState}
              runOutput={props.runOutput}
              runError={props.runError}
              activeRunId={props.activeRunId}
              activeRunRecord={props.activeRunRecord}
              steps={props.stageSteps}
              runs={props.runs}
              onSelectNode={props.onSelectNode}
              onRunInputChange={props.onRunInputChange}
              onRun={props.onRun}
              onStop={props.onStop}
              onInspectRun={props.onInspectRun}
              onReplayRun={props.onReplayRun}
              onOpenHistory={() => props.onTabChange("history")}
            />
          </div>
        ) : null}

        {props.selectedStage === undefined && props.activeTab === "history" ? (
          <div
            aria-labelledby={pipelineTabId("history")}
            id={pipelinePanelId("history")}
            role="tabpanel"
          >
            <PipelineHistoryPanel
              runs={props.runs}
              activeRunId={props.activeRunId}
              loading={props.runsLoading}
              disabled={props.runState === "running"}
              onInspectRun={props.onInspectRun}
              onLoadInput={(input) => {
                props.onRunInputChange(JSON.stringify(input, null, 2));
                props.onTabChange("run");
              }}
              onReplayRun={props.onReplayRun}
            />
          </div>
        ) : null}

        {props.selectedStage === undefined && props.activeTab === "logs" ? (
          <div aria-labelledby={pipelineTabId("logs")} id={pipelinePanelId("logs")} role="tabpanel">
            <PipelineLogsSection
              logs={props.logs}
              activeRunId={props.activeRunId}
              selectedPipelineId={props.selectedPipelineId}
              loading={props.logsLoading}
            />
          </div>
        ) : null}
      </div>
    </aside>
  );
}

function PipelineSidebarTabs(props: {
  activeTab: PipelineSidebarTab;
  runCount: number;
  logCount: number;
  hasSelectedStage: boolean;
  onChange: (tab: PipelineSidebarTab) => void;
}) {
  const tabs: Array<{ id: PipelineSidebarTab; label: string; count?: number }> = [
    { id: "run", label: "Run" },
    { id: "history", label: "History", count: props.runCount },
    { id: "logs", label: "Logs", count: props.logCount },
  ];

  return (
    <div
      className="mt-4 -mb-px flex items-center gap-5"
      role="tablist"
      aria-label="Pipeline workspace"
    >
      {tabs.map((tab) => {
        const isActive = !props.hasSelectedStage && props.activeTab === tab.id;
        return (
          <button
            aria-controls={pipelinePanelId(tab.id)}
            aria-selected={isActive}
            className={[
              "relative flex h-9 cursor-pointer items-center gap-1.5 border-b-2 text-sm font-medium transition-colors outline-none focus-visible:text-foreground",
              isActive
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            ].join(" ")}
            key={tab.id}
            id={pipelineTabId(tab.id)}
            onClick={() => props.onChange(tab.id)}
            role="tab"
            type="button"
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && tab.count > 0 ? (
              <span
                className={[
                  "rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums",
                  isActive ? "bg-muted text-foreground" : "bg-muted/60 text-muted-foreground",
                ].join(" ")}
              >
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function pipelineTabId(tab: PipelineSidebarTab): string {
  return `pipeline-tab-${tab}`;
}

function pipelinePanelId(tab: PipelineSidebarTab): string {
  return `pipeline-panel-${tab}`;
}

function PipelineRunPanel(props: {
  detail: StudioPipelineDetail | undefined;
  inputSchema: unknown;
  sampleInput: string | undefined;
  runInput: string;
  runState: "idle" | "running";
  runOutput: string;
  runError: string;
  activeRunId: string;
  activeRunRecord: StudioPipelineRunRecord | undefined;
  steps: PipelineStepItem[];
  runs: StudioPipelineRunRecord[];
  onSelectNode: (nodeId: string) => void;
  onRunInputChange: (value: string) => void;
  onRun: () => void;
  onStop?: (() => void) | undefined;
  onInspectRun: (runId: string) => void;
  onReplayRun: (runId: string) => void;
  onOpenHistory: () => void;
}) {
  const running = props.runState === "running";
  const canResetSample =
    props.sampleInput !== undefined && props.runInput.trim() !== props.sampleInput.trim();
  const showActiveResult =
    running ||
    props.activeRunId.length > 0 ||
    props.runOutput.length > 0 ||
    props.runError.length > 0;
  const completedCount = props.steps.filter(
    (step) => step.execution?.status === "completed",
  ).length;

  return (
    <div className="grid gap-6">
      <section className="grid gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-foreground">Input</span>
          {canResetSample ? (
            <button
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
              disabled={running}
              type="button"
              onClick={() => {
                if (props.sampleInput !== undefined) {
                  props.onRunInputChange(props.sampleInput);
                }
              }}
            >
              <StudioIcon icon={ArrowUUpLeft} size={12} aria-hidden="true" />
              Reset sample
            </button>
          ) : null}
          {!canResetSample && props.sampleInput !== undefined ? (
            <span className="text-xs text-muted-foreground">Sample loaded</span>
          ) : null}
        </div>

        <PipelineInputEditor
          disabled={running}
          schema={props.inputSchema}
          value={props.runInput}
          onChange={props.onRunInputChange}
          onSubmit={props.onRun}
        />

        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-xs text-muted-foreground">
            {running ? "Executing pipeline…" : "Press ⌘↵ to run"}
          </span>

          {running && props.onStop !== undefined ? (
            <Button
              className="h-9 gap-2 rounded-lg px-3.5 text-sm font-medium"
              variant="secondary"
              type="button"
              onClick={props.onStop}
            >
              <StudioIcon icon={Stop} weight="fill" size={13} aria-hidden="true" />
              Stop
            </Button>
          ) : (
            <Button
              className="h-9 gap-2 rounded-lg px-4 text-sm font-semibold"
              disabled={running || props.detail === undefined}
              type="button"
              onClick={props.onRun}
            >
              <StudioIcon
                icon={running ? CircleNotch : Play}
                weight={running ? "regular" : "fill"}
                size={14}
                className={running ? "animate-spin" : undefined}
                aria-hidden="true"
              />
              {running ? "Running" : "Run"}
            </Button>
          )}
        </div>
      </section>

      {props.runError.length > 0 ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg bg-status-danger-fill px-3.5 py-3 text-xs leading-5 text-status-danger-ink"
        >
          <StudioIcon
            icon={WarningCircle}
            weight="fill"
            size={16}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 break-words">{props.runError}</div>
        </div>
      ) : null}

      {showActiveResult ? (
        <section className="grid gap-5 border-t border-hair pt-5">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <RunStatusIcon
                status={
                  running
                    ? "running"
                    : (props.activeRunRecord?.status ??
                      (props.runError.length > 0 ? "error" : "success"))
                }
              />
              <span className="text-sm font-medium text-foreground">
                {runResultHeading(
                  running,
                  props.activeRunRecord?.status === "error" || props.runError.length > 0,
                )}
              </span>
              {props.activeRunRecord?.durationMs !== undefined ? (
                <span className="text-xs tabular-nums text-muted-foreground">
                  · {formatStageDuration(props.activeRunRecord.durationMs)}
                </span>
              ) : null}
            </div>

            {props.activeRunRecord !== undefined && !running ? (
              <Button
                className="h-7 gap-1.5 rounded-md px-2 text-xs"
                type="button"
                variant="ghost"
                onClick={() => props.onReplayRun(props.activeRunRecord!.runId)}
              >
                <StudioIcon icon={ArrowClockwise} size={12} aria-hidden="true" />
                Rerun
              </Button>
            ) : null}
          </div>

          {props.runOutput.length > 0 ? (
            <StructuredPayloadCard title="Output" text={props.runOutput} />
          ) : null}

          {props.steps.length > 0 ? (
            <div className="grid gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="m-0 text-sm font-medium text-foreground">Stages</h2>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {completedCount}/{props.steps.length} completed
                </span>
              </div>
              <PipelineStepList steps={props.steps} onSelectNode={props.onSelectNode} />
            </div>
          ) : null}
        </section>
      ) : (
        <section className="grid gap-5 border-t border-hair pt-5">
          {props.steps.length > 0 ? (
            <div className="grid gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="m-0 text-sm font-medium text-foreground">Stages</h2>
                <span className="text-xs text-muted-foreground">Click to inspect</span>
              </div>
              <PipelineStepList steps={props.steps} onSelectNode={props.onSelectNode} />
            </div>
          ) : null}

          {props.runs.length > 0 ? (
            <div className="grid gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="m-0 text-sm font-medium text-foreground">Recent runs</h2>
                <button
                  className="cursor-pointer text-xs text-muted-foreground transition-colors hover:text-foreground"
                  type="button"
                  onClick={props.onOpenHistory}
                >
                  View all ({props.runs.length})
                </button>
              </div>
              <div className="-mx-2 grid gap-0.5">
                {props.runs.slice(0, 3).map((run) => (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => props.onInspectRun(run.runId)}
                    className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent"
                  >
                    <RunStatusIcon status={run.status} />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                      {inputPreviewText(run.input)}
                    </span>
                    {run.durationMs !== undefined ? (
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {formatStageDuration(run.durationMs)}
                      </span>
                    ) : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}

function StageInspectorPanel(props: {
  stage: PipelineStepItem;
  allNodes: PipelineStepItem[];
  runState: "idle" | "running";
  hasActiveRun: boolean;
  onSelectNode: (nodeId: string) => void;
  onClose: () => void;
  onRun: () => void;
}) {
  const { node, execution } = props.stage;
  const IconComponent = stageKindIcon(node.kind);
  const currentIndex = props.allNodes.findIndex((item) => item.id === props.stage.id);
  const prevNode = currentIndex > 0 ? props.allNodes[currentIndex - 1] : undefined;
  const nextNode =
    currentIndex >= 0 && currentIndex < props.allNodes.length - 1
      ? props.allNodes[currentIndex + 1]
      : undefined;

  const hasInput = execution !== undefined && execution.input !== undefined;
  const hasOutput = execution !== undefined && execution.output !== undefined;
  const hasError = execution !== undefined && execution.error !== undefined;

  return (
    <div className="grid gap-5">
      <div className="flex items-center justify-between gap-2">
        <button
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 -ml-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          type="button"
          onClick={props.onClose}
        >
          <StudioIcon icon={ArrowLeft} size={13} aria-hidden="true" />
          Back
        </button>

        <div className="flex items-center gap-1">
          <span className="mr-1 text-xs tabular-nums text-muted-foreground">
            {currentIndex + 1} / {props.allNodes.length}
          </span>
          <Button
            aria-label="Previous stage"
            className="size-7 rounded-md"
            disabled={prevNode === undefined}
            size="icon"
            type="button"
            variant="ghost"
            onClick={() => {
              if (prevNode !== undefined) props.onSelectNode(prevNode.id);
            }}
          >
            <StudioIcon icon={CaretLeft} size={14} aria-hidden="true" />
          </Button>
          <Button
            aria-label="Next stage"
            className="size-7 rounded-md"
            disabled={nextNode === undefined}
            size="icon"
            type="button"
            variant="ghost"
            onClick={() => {
              if (nextNode !== undefined) props.onSelectNode(nextNode.id);
            }}
          >
            <StudioIcon icon={CaretRight} size={14} aria-hidden="true" />
          </Button>
          <Button
            aria-label="Close stage inspector"
            className="size-7 rounded-md"
            size="icon"
            type="button"
            variant="ghost"
            onClick={props.onClose}
          >
            <StudioIcon icon={X} size={14} aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="grid gap-3 rounded-xl bg-card p-4 ring-1 ring-border/70">
        <div className="flex items-start gap-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
            <StudioIcon icon={IconComponent} size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 break-words text-sm font-semibold text-foreground">{node.label}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span>{stageKindLabel(node.kind)}</span>
              {node.agentName !== undefined ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{node.agentName}</span>
                </>
              ) : null}
              {execution?.durationMs !== undefined ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatStageDuration(execution.durationMs)}</span>
                </>
              ) : null}
            </div>
          </div>
          <StageStatusPill status={execution?.status} />
        </div>

        {node.description !== undefined && node.description.length > 0 ? (
          <p className="m-0 text-pretty text-xs leading-5 text-muted-foreground">
            {node.description}
          </p>
        ) : null}

        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-hair pt-2.5 text-xs">
          <dt className="text-muted-foreground">Stage ID</dt>
          <dd className="m-0 truncate font-mono text-foreground">{node.id}</dd>
          {node.branchKey !== undefined ? (
            <>
              <dt className="text-muted-foreground">Branch</dt>
              <dd className="m-0 truncate font-mono text-foreground">{node.branchKey}</dd>
            </>
          ) : null}
          {node.path.length > 1 ? (
            <>
              <dt className="text-muted-foreground">Path</dt>
              <dd className="m-0 truncate font-mono text-foreground">{node.path.join(" / ")}</dd>
            </>
          ) : null}
        </dl>
      </div>

      {hasError ? (
        <StructuredPayloadCard
          title="Error"
          tone="danger"
          text={formatUnknownDisplay(execution.error)}
        />
      ) : null}

      {hasInput ? (
        <StructuredPayloadCard title="Input" text={formatUnknownDisplay(execution.input)} />
      ) : null}

      {hasOutput ? (
        <StructuredPayloadCard title="Output" text={formatUnknownDisplay(execution.output)} />
      ) : null}

      {!hasInput && !hasOutput && !hasError ? (
        <div className="grid gap-3 rounded-xl border border-dashed border-border p-4 text-center">
          <p className="m-0 text-xs leading-5 text-muted-foreground">
            {props.hasActiveRun
              ? "No input or output payload was recorded for this stage."
              : "Run this pipeline to inspect this stage's live input and output."}
          </p>
          {!props.hasActiveRun ? (
            <div className="flex justify-center">
              <Button
                className="h-8 gap-1.5 rounded-lg px-3 text-xs font-semibold"
                disabled={props.runState === "running"}
                type="button"
                onClick={props.onRun}
              >
                <StudioIcon icon={Play} weight="fill" size={12} aria-hidden="true" />
                Run pipeline
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function StageStatusPill(props: { status: NodeStatus | undefined }) {
  if (props.status === "completed") {
    return (
      <span className="inline-flex shrink-0 items-center rounded-md bg-status-success-fill px-2 py-0.5 text-[11px] font-medium text-status-success-ink">
        Completed
      </span>
    );
  }

  if (props.status === "running") {
    return (
      <span className="inline-flex shrink-0 items-center rounded-md bg-foreground px-2 py-0.5 text-[11px] font-medium text-background">
        Running
      </span>
    );
  }

  if (props.status === "failed") {
    return (
      <span className="inline-flex shrink-0 items-center rounded-md bg-status-danger-fill px-2 py-0.5 text-[11px] font-medium text-status-danger-ink">
        Failed
      </span>
    );
  }

  return (
    <span className="inline-flex shrink-0 items-center rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
      Idle
    </span>
  );
}

function PipelineStepList(props: {
  steps: PipelineStepItem[];
  onSelectNode: (nodeId: string) => void;
}) {
  return (
    <ol className="m-0 -mx-2 grid list-none gap-0.5 p-0">
      {props.steps.map((step) => {
        const status = step.execution?.status;
        const duration = step.execution?.durationMs;
        return (
          <li key={step.id}>
            <button
              className="group flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent"
              type="button"
              onClick={() => props.onSelectNode(step.id)}
            >
              <StageRowStatusIcon status={status} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-foreground">{step.node.label}</div>
                {step.node.description !== undefined && status === undefined ? (
                  <div className="truncate text-xs text-muted-foreground">
                    {step.node.description}
                  </div>
                ) : null}
              </div>
              {duration !== undefined ? (
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatStageDuration(duration)}
                </span>
              ) : (
                <span className="shrink-0 text-[11px] capitalize text-muted-foreground/70">
                  {stageKindLabel(step.node.kind)}
                </span>
              )}
              <StudioIcon
                icon={CaretRight}
                size={13}
                className="shrink-0 text-muted-foreground/40 transition-colors group-hover:text-foreground"
                aria-hidden="true"
              />
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function StageRowStatusIcon(props: { status: NodeStatus | undefined }) {
  if (props.status === "completed") {
    return (
      <StudioIcon
        icon={CheckCircle}
        weight="fill"
        size={15}
        className="shrink-0 text-status-success-ink"
        aria-hidden="true"
      />
    );
  }

  if (props.status === "running") {
    return (
      <StudioIcon
        icon={CircleNotch}
        size={15}
        className="shrink-0 animate-spin text-foreground"
        aria-hidden="true"
      />
    );
  }

  if (props.status === "failed") {
    return (
      <StudioIcon
        icon={WarningCircle}
        weight="fill"
        size={15}
        className="shrink-0 text-destructive"
        aria-hidden="true"
      />
    );
  }

  return (
    <StudioIcon
      icon={Circle}
      size={13}
      className="shrink-0 text-muted-foreground/45"
      aria-hidden="true"
    />
  );
}

function RunStatusIcon(props: { status: StudioPipelineRunRecord["status"] }) {
  if (props.status === "success") {
    return (
      <StudioIcon
        icon={CheckCircle}
        weight="fill"
        size={15}
        className="shrink-0 text-status-success-ink"
        aria-hidden="true"
      />
    );
  }

  if (props.status === "error") {
    return (
      <StudioIcon
        icon={WarningCircle}
        weight="fill"
        size={15}
        className="shrink-0 text-destructive"
        aria-hidden="true"
      />
    );
  }

  return (
    <StudioIcon
      icon={CircleNotch}
      size={15}
      className="shrink-0 animate-spin text-foreground"
      aria-hidden="true"
    />
  );
}

function StructuredPayloadCard(props: {
  title: string;
  text: string;
  tone?: "default" | "danger";
}) {
  const parsed = useMemo(() => parseStructuredObject(props.text), [props.text]);
  const [view, setView] = useState<"pretty" | "json">("pretty");
  const [copied, setCopied] = useState(false);

  const canPretty = parsed !== undefined;
  const effectiveView = canPretty ? view : "json";

  async function copyPayload() {
    try {
      await navigator.clipboard.writeText(props.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {}
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-medium text-foreground">{props.title}</h3>
        <div className="flex items-center gap-1.5">
          {canPretty ? (
            <div className="inline-grid h-6 grid-cols-2 rounded-md bg-muted p-0.5 text-[11px]">
              <button
                className={[
                  "cursor-pointer rounded-[4px] px-2 font-medium transition-colors",
                  effectiveView === "pretty"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                ].join(" ")}
                type="button"
                onClick={() => setView("pretty")}
              >
                Pretty
              </button>
              <button
                className={[
                  "cursor-pointer rounded-[4px] px-2 font-medium transition-colors",
                  effectiveView === "json"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                ].join(" ")}
                type="button"
                onClick={() => setView("json")}
              >
                JSON
              </button>
            </div>
          ) : null}

          <button
            aria-label={`Copy ${props.title.toLowerCase()}`}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            type="button"
            onClick={() => void copyPayload()}
          >
            <StudioIcon icon={copied ? Check : Copy} size={13} aria-hidden="true" />
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>

      {effectiveView === "pretty" && parsed !== undefined ? (
        <div
          className={[
            "max-h-72 overflow-auto rounded-xl p-3.5 ring-1",
            props.tone === "danger"
              ? "bg-status-danger-fill/40 ring-destructive/40"
              : "bg-card ring-border/70",
          ].join(" ")}
        >
          <JsonValueView value={parsed} />
        </div>
      ) : (
        <pre
          className={[
            "m-0 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl p-3.5 font-mono text-xs leading-5 ring-1",
            props.tone === "danger"
              ? "bg-status-danger-fill/40 text-status-danger-ink ring-destructive/40"
              : "bg-card text-foreground ring-border/70",
          ].join(" ")}
        >
          {props.text.length > 0 ? <PipelineOutputText text={props.text} /> : "No output saved."}
        </pre>
      )}
    </div>
  );
}

function PipelineHistoryPanel(props: {
  runs: StudioPipelineRunRecord[];
  activeRunId: string;
  loading: boolean;
  disabled: boolean;
  onInspectRun: (runId: string) => void;
  onLoadInput: (input: unknown) => void;
  onReplayRun: (runId: string) => void;
}) {
  if (props.loading && props.runs.length === 0) {
    return (
      <div className="grid gap-2.5">
        <div className="h-14 animate-pulse rounded-xl bg-muted" />
        <div className="h-14 animate-pulse rounded-xl bg-muted" />
        <div className="h-14 animate-pulse rounded-xl bg-muted" />
      </div>
    );
  }

  if (props.runs.length === 0) {
    return (
      <div className="grid gap-1.5 rounded-xl border border-dashed border-border p-6 text-center">
        <div className="text-sm font-medium text-foreground">No runs yet</div>
        <p className="m-0 text-xs leading-5 text-muted-foreground">
          Run the pipeline to inspect results, stage I/O, and replay past inputs here.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      {props.runs.map((run) => {
        const isActive = run.runId === props.activeRunId;
        return (
          <article
            key={run.runId}
            className={[
              "grid gap-2.5 rounded-xl p-3 transition-colors ring-1",
              isActive
                ? "bg-card ring-foreground/40"
                : "bg-card/50 ring-border/70 hover:bg-card hover:ring-border",
            ].join(" ")}
          >
            <button
              className="grid min-w-0 cursor-pointer gap-1.5 text-left"
              type="button"
              onClick={() => props.onInspectRun(run.runId)}
            >
              <div className="flex min-w-0 items-center gap-2">
                <RunStatusIcon status={run.status} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                  {inputPreviewText(run.input)}
                </span>
                {isActive ? (
                  <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                    Inspecting
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-2 pl-[23px] text-xs text-muted-foreground">
                <time className="tabular-nums">{formatRunTime(run.startedAt)}</time>
                {run.durationMs !== undefined ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatStageDuration(run.durationMs)}</span>
                  </>
                ) : null}
              </div>
            </button>

            <div className="flex items-center justify-end gap-1.5 border-t border-hair pt-2">
              <Button
                className="h-7 rounded-md px-2 text-xs"
                disabled={props.disabled}
                type="button"
                variant="ghost"
                onClick={() => props.onLoadInput(run.input)}
              >
                Load input
              </Button>
              <Button
                className="h-7 gap-1.5 rounded-md px-2 text-xs"
                disabled={props.disabled || run.status === "running"}
                type="button"
                variant="ghost"
                onClick={() => props.onReplayRun(run.runId)}
              >
                <StudioIcon icon={ArrowClockwise} size={12} aria-hidden="true" />
                Rerun
              </Button>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function formatRunTime(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatUnknownDisplay(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  return JSON.stringify(value, null, 2) ?? "";
}

function parseOptionalJson(text: string): unknown {
  if (text.length === 0) {
    return undefined;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function parseStructuredObject(text: string): Record<string, unknown> | unknown[] | undefined {
  const trimmed = text.trim();

  if (
    !(trimmed.startsWith("{") && trimmed.endsWith("}")) &&
    !(trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;

    if (Array.isArray(parsed) || (typeof parsed === "object" && parsed !== null)) {
      return parsed as Record<string, unknown> | unknown[];
    }
  } catch {}

  return undefined;
}

function PipelineOutputText(props: { text: string }) {
  return parseStructuredObject(props.text) !== undefined ? (
    <JsonSyntax text={props.text} />
  ) : (
    props.text
  );
}

function PipelineLogsSection(props: {
  logs: StudioPipelineLogEntry[];
  activeRunId: string;
  selectedPipelineId: string;
  loading: boolean;
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const [showDebug, setShowDebug] = useState(true);
  const [onlyActiveRun, setOnlyActiveRun] = useState(false);

  const hasMultipleRuns = useMemo(() => {
    const ids = new Set(props.logs.map((log) => log.runId).filter(Boolean));
    return ids.size > 1;
  }, [props.logs]);

  const visible = useMemo(() => {
    return props.logs.filter((log) => {
      if (!showDebug && log.level === "debug") {
        return false;
      }

      if (onlyActiveRun && props.activeRunId.length > 0 && log.runId !== props.activeRunId) {
        return false;
      }

      return true;
    });
  }, [props.logs, showDebug, onlyActiveRun, props.activeRunId]);

  const runStarts = useMemo(() => {
    const starts = new Map<string, number>();

    for (const log of props.logs) {
      const key = log.runId ?? "";
      const time = Date.parse(log.timestamp);

      if (!starts.has(key) && !Number.isNaN(time)) {
        starts.set(key, time);
      }
    }

    return starts;
  }, [props.logs]);

  useEffect(() => {
    const node = scrollerRef.current;

    if (node === null || !stickToBottomRef.current) {
      return;
    }

    node.scrollTop = node.scrollHeight;
  });

  function updateStickiness() {
    const node = scrollerRef.current;

    if (node === null) {
      return;
    }

    stickToBottomRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
  }

  return (
    <section className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium tabular-nums text-muted-foreground">
          {visible.length} {visible.length === 1 ? "event" : "events"}
        </span>

        <div className="flex items-center gap-3">
          {hasMultipleRuns && props.activeRunId.length > 0 ? (
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
              <input
                checked={onlyActiveRun}
                className="size-3.5 accent-foreground"
                type="checkbox"
                onChange={(event) => setOnlyActiveRun(event.target.checked)}
              />
              Current run
            </label>
          ) : null}

          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <input
              checked={showDebug}
              className="size-3.5 accent-foreground"
              type="checkbox"
              onChange={(event) => setShowDebug(event.target.checked)}
            />
            Debug
          </label>
        </div>
      </div>

      <div className="-mx-2 min-h-0 overflow-auto" ref={scrollerRef} onScroll={updateStickiness}>
        {props.selectedPipelineId.length === 0 ? (
          <StudioEmptyState
            size="compact"
            title="No pipeline selected"
            text="Choose a pipeline to view its events."
          />
        ) : null}
        {props.selectedPipelineId.length > 0 && props.loading && props.logs.length === 0 ? (
          <div className="grid gap-2 px-2 py-2">
            <div className="h-4 w-32 animate-pulse rounded-lg bg-muted" />
            <div className="h-4 w-64 max-w-full animate-pulse rounded-lg bg-muted" />
          </div>
        ) : null}
        {props.selectedPipelineId.length > 0 && !props.loading && visible.length === 0 ? (
          <div className="mx-2 grid gap-1.5 rounded-xl border border-dashed border-border p-6 text-center">
            <div className="text-sm font-medium text-foreground">No events yet</div>
            <p className="m-0 text-xs leading-5 text-muted-foreground">
              Run the pipeline to stream stage-by-stage execution logs.
            </p>
          </div>
        ) : null}
        {visible.map((log) => (
          <PipelineLogRow
            elapsedMs={elapsedSince(runStarts.get(log.runId ?? ""), log.timestamp)}
            log={log}
            key={log.id}
          />
        ))}
      </div>
    </section>
  );
}

function elapsedSince(start: number | undefined, timestamp: string): number | undefined {
  const time = Date.parse(timestamp);

  if (start === undefined || Number.isNaN(time)) {
    return undefined;
  }

  return Math.max(0, time - start);
}

const hiddenLogMetadataKeys = new Set(["nodeId", "nodePath", "kind", "label", "durationMs"]);

function PipelineLogRow(props: { log: StudioPipelineLogEntry; elapsedMs: number | undefined }) {
  const [open, setOpen] = useState(false);
  const duration = props.log.metadata?.durationMs;
  const details = Object.fromEntries(
    Object.entries(props.log.metadata ?? {}).filter(([key]) => !hiddenLogMetadataKeys.has(key)),
  );
  const hasDetails = Object.keys(details).length > 0;
  const tone = logTone(props.log.level);
  const detailsText = hasDetails ? JSON.stringify(details, null, 2) : "";

  return (
    <article className={open ? "rounded-lg bg-card" : "rounded-lg hover:bg-accent"}>
      <button
        aria-expanded={open}
        className="grid w-full min-w-0 cursor-pointer grid-cols-[3.25rem_minmax(0,1fr)_auto] items-baseline gap-2.5 px-2.5 py-1.5 text-left text-xs"
        type="button"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {props.elapsedMs === undefined ? "" : formatElapsed(props.elapsedMs)}
        </span>
        <span className={["min-w-0 truncate text-sm", tone].join(" ")}>{props.log.message}</span>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {typeof duration === "number" ? formatStageDuration(duration) : ""}
        </span>
      </button>
      {open ? (
        <div className="grid gap-2 px-2.5 pb-3 pl-[4.25rem] text-xs text-muted-foreground">
          <div>
            {props.log.level} · {props.log.category}/{props.log.event}
          </div>
          {hasDetails ? (
            <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-background p-2.5 font-mono text-xs leading-5 text-foreground ring-1 ring-border/60">
              <JsonSyntax text={detailsText} />
            </pre>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function logTone(level: StudioPipelineLogEntry["level"]): string {
  if (level === "error") {
    return "text-destructive";
  }

  return level === "debug" ? "text-muted-foreground" : "text-foreground";
}

function formatElapsed(ms: number): string {
  return ms < 1000 ? `+${ms}ms` : `+${(ms / 1000).toFixed(1)}s`;
}

function runResultHeading(running: boolean, isError: boolean): string {
  if (running) {
    return "Running";
  }

  return isError ? "Run failed" : "Run succeeded";
}

import { MagnifyingGlass, ShieldWarning, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  StudioAgentToolMetadata,
  StudioAgentToolsSummary,
  StudioConfig,
  StudioToolRunResponse,
} from "../../../../types";
import { StudioIcon } from "../../components/ui/icon";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { StudioEmptyState, StudioPageShell, StudioSurface } from "../../components/ui/studio";
import {
  formatJson,
  parseStudioToolRunResponse,
  schemaPropertyCount,
  ToolRunner,
  toolOriginLabel,
} from "./tool-runner";

type ToolOriginFilter = "all" | "static" | "dynamic" | "mcp" | "approval";

export function ToolsPage(props: {
  agents: StudioConfig["agents"];
  selectedAgentId: string;
  summary: StudioAgentToolsSummary | undefined;
  enabled: boolean;
  loading: boolean;
  onSelectAgent: (agentId: string) => void;
}) {
  const selectedAgent =
    props.agents.find((agent) => agent.id === props.selectedAgentId) ?? props.agents[0];
  const tools = useMemo(() => props.summary?.tools ?? [], [props.summary]);
  const [selectedToolName, setSelectedToolName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [originFilter, setOriginFilter] = useState<ToolOriginFilter>("all");
  const [argsText, setArgsText] = useState("{}");
  const [runState, setRunState] = useState<"idle" | "running">("idle");
  const [runResponse, setRunResponse] = useState<StudioToolRunResponse | undefined>();
  const [runError, setRunError] = useState("");

  const toolTotals = useMemo(() => summarizeTools(tools), [tools]);
  const filteredTools = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return tools.filter((tool) => {
      if (!matchesOriginFilter(tool, originFilter)) {
        return false;
      }

      if (query.length === 0) {
        return true;
      }

      return (
        tool.name.toLowerCase().includes(query) ||
        tool.description.toLowerCase().includes(query) ||
        (tool.mcpServerName?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [originFilter, searchQuery, tools]);

  const selectedTool = useMemo(
    () => tools.find((tool) => tool.name === selectedToolName) ?? filteredTools[0] ?? tools[0],
    [filteredTools, selectedToolName, tools],
  );
  const selectedToolRunKey =
    selectedAgent === undefined || selectedTool === undefined
      ? ""
      : `${selectedAgent.id}:${selectedTool.name}`;
  const selectedToolRunKeyRef = useRef(selectedToolRunKey);
  const runRequestIdRef = useRef(0);

  useEffect(() => {
    if (tools.length === 0) {
      setSelectedToolName("");
      return;
    }

    if (!tools.some((tool) => tool.name === selectedToolName)) {
      setSelectedToolName(tools[0]?.name ?? "");
    }
  }, [selectedToolName, tools]);

  useEffect(() => {
    if (selectedToolRunKeyRef.current === selectedToolRunKey) {
      return;
    }

    selectedToolRunKeyRef.current = selectedToolRunKey;
    runRequestIdRef.current += 1;
    setArgsText("{}");
    setRunState("idle");
    setRunError("");
    setRunResponse(undefined);
  }, [selectedToolRunKey]);

  async function runSelectedTool() {
    if (selectedAgent === undefined || selectedTool === undefined) {
      return;
    }

    let args: unknown;
    try {
      args = JSON.parse(argsText);
    } catch (parseError) {
      setRunError(parseError instanceof Error ? parseError.message : String(parseError));
      setRunResponse(undefined);
      return;
    }

    setRunState("running");
    setRunError("");
    setRunResponse(undefined);
    const runToolKey = selectedToolRunKey;
    const requestId = runRequestIdRef.current + 1;
    runRequestIdRef.current = requestId;
    const isCurrentRun = () =>
      runRequestIdRef.current === requestId && selectedToolRunKeyRef.current === runToolKey;
    try {
      const response = await fetch(
        `/agents/${encodeURIComponent(selectedAgent.id)}/tools/${encodeURIComponent(
          selectedTool.name,
        )}/runs`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({ args }),
        },
      );
      const rawBody = await response.json();

      if (!isCurrentRun()) {
        return;
      }

      const body = parseStudioToolRunResponse(rawBody);

      if (body === undefined) {
        setRunError(`Unexpected Studio tool run response: ${formatJson(rawBody)}`);
        return;
      }

      setRunResponse(body);

      if (!response.ok || body.status === "error") {
        setRunError(formatJson(body.error ?? body));
      }
    } catch (error) {
      if (isCurrentRun()) {
        setRunError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (isCurrentRun()) {
        setRunState("idle");
      }
    }
  }

  function renderBody() {
    if (!props.enabled) {
      return (
        <div className="p-6">
          <StudioEmptyState
            title="Tools unavailable"
            text="No registered Studio agent exposes static or dynamic tools."
          />
        </div>
      );
    }

    if (props.loading) {
      return (
        <div className="grid min-h-0 grid-cols-[320px_minmax(0,1fr)] max-lg:grid-cols-1">
          <div className="grid content-start gap-2.5 border-r border-hair p-4 max-lg:border-b max-lg:border-r-0">
            <div className="h-8 animate-pulse rounded-lg bg-muted" />
            <div className="h-16 animate-pulse rounded-xl bg-muted" />
            <div className="h-16 animate-pulse rounded-xl bg-muted" />
          </div>
          <div className="grid max-w-3xl content-start gap-4 p-6">
            <div className="h-6 w-48 animate-pulse rounded-lg bg-muted" />
            <div className="h-4 w-96 max-w-full animate-pulse rounded-lg bg-muted" />
            <div className="h-32 animate-pulse rounded-xl bg-muted" />
          </div>
        </div>
      );
    }

    if (tools.length === 0) {
      return (
        <div className="p-6">
          <StudioEmptyState title="No tools" text="The selected agent has no registered tools." />
        </div>
      );
    }

    return (
      <StudioSurface className="grid min-h-0 grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)] max-lg:grid-cols-1">
        <ToolListRail
          tools={filteredTools}
          totalCount={tools.length}
          totals={toolTotals}
          selectedToolName={selectedTool?.name ?? ""}
          searchQuery={searchQuery}
          originFilter={originFilter}
          onSearchQueryChange={setSearchQuery}
          onOriginFilterChange={setOriginFilter}
          onSelectTool={setSelectedToolName}
        />

        <div className="min-h-0 min-w-0 overflow-auto p-6">
          <ToolRunner
            argsText={argsText}
            runError={runError}
            runResponse={runResponse}
            runState={runState}
            selectedTool={selectedTool}
            onArgsTextChange={setArgsText}
            onRun={() => void runSelectedTool()}
          />
        </div>
      </StudioSurface>
    );
  }

  return (
    <StudioPageShell className="grid-rows-[auto_minmax(0,1fr)]" aria-label="Tools">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-hair px-6 py-4">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="m-0 font-heading text-lg font-semibold tracking-tight text-foreground">
            Tools
          </h1>
          <span className="text-xs tabular-nums text-muted-foreground">
            {toolTotals.total} {toolTotals.total === 1 ? "tool" : "tools"}
            {toolTotals.approvals > 0 ? ` · ${toolTotals.approvals} requiring approval` : ""}
          </span>
        </div>

        {props.agents.length > 1 ? (
          <Select value={selectedAgent?.id ?? ""} onValueChange={props.onSelectAgent}>
            <SelectTrigger className="h-8 w-60 rounded-lg border-border bg-card text-xs max-sm:w-full">
              <SelectValue placeholder="Select agent" />
            </SelectTrigger>
            <SelectContent align="end">
              {props.agents.map((agent) => (
                <SelectItem value={agent.id} key={agent.id} className="text-sm">
                  {agent.name ?? agent.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </header>

      <div className="grid min-h-0 min-w-0 overflow-hidden">{renderBody()}</div>
    </StudioPageShell>
  );
}

function ToolListRail(props: {
  tools: StudioAgentToolMetadata[];
  totalCount: number;
  totals: ToolTotals;
  selectedToolName: string;
  searchQuery: string;
  originFilter: ToolOriginFilter;
  onSearchQueryChange: (value: string) => void;
  onOriginFilterChange: (filter: ToolOriginFilter) => void;
  onSelectTool: (toolName: string) => void;
}) {
  const filterOptions = availableFilterOptions(props.totals);

  return (
    <aside className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden border-r border-hair bg-background max-lg:max-h-72 max-lg:border-b max-lg:border-r-0">
      <div className="grid gap-2.5 border-b border-hair p-3.5">
        <div className="relative min-w-0">
          <StudioIcon
            icon={MagnifyingGlass}
            size={14}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Filter tools"
            className="h-8 rounded-lg border-border bg-card/60 pl-8 pr-7 text-xs placeholder:text-muted-foreground/75"
            placeholder="Filter tools…"
            type="search"
            value={props.searchQuery}
            onChange={(event) => props.onSearchQueryChange(event.target.value)}
          />
          {props.searchQuery.length > 0 ? (
            <button
              aria-label="Clear tool filter"
              className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              type="button"
              onClick={() => props.onSearchQueryChange("")}
            >
              <StudioIcon icon={X} size={12} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {filterOptions.length > 2 ? (
          <div className="flex flex-wrap items-center gap-1">
            {filterOptions.map((option) => {
              const active = props.originFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => props.onOriginFilterChange(option.id)}
                  className={[
                    "inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors",
                    active
                      ? "bg-foreground text-background"
                      : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground",
                  ].join(" ")}
                >
                  <span>{option.label}</span>
                  <span className="tabular-nums opacity-75">{option.count}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 overflow-auto p-2.5">
        {props.tools.length === 0 ? (
          <div className="grid gap-1.5 rounded-xl border border-dashed border-border p-5 text-center">
            <div className="text-xs font-medium text-foreground">No matching tools</div>
            <p className="m-0 text-xs text-muted-foreground">
              Try a different search term or reset the active filter.
            </p>
          </div>
        ) : (
          <table className="w-full border-separate border-spacing-0 text-left">
            <tbody className="grid gap-1">
              {props.tools.map((tool) => {
                const active = props.selectedToolName === tool.name;
                const propertyCount = schemaPropertyCount(tool.parameters);
                return (
                  <tr key={`${tool.source}:${tool.name}`} className="block">
                    <td className="block p-0">
                      <button
                        type="button"
                        onClick={() => props.onSelectTool(tool.name)}
                        className={[
                          "grid w-full min-w-0 cursor-pointer gap-1 rounded-xl px-3 py-2.5 text-left transition-colors",
                          active ? "bg-card ring-1 ring-border" : "hover:bg-accent/60",
                        ].join(" ")}
                      >
                        <div className="flex min-w-0 items-center justify-between gap-2">
                          <span className="min-w-0 truncate font-mono text-xs font-semibold text-foreground">
                            {tool.name}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {tool.approval.required ? (
                              <StudioIcon
                                icon={ShieldWarning}
                                size={13}
                                className="text-status-pending-ink"
                                aria-label="Approval required"
                              />
                            ) : null}
                            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {toolOriginLabel(tool)}
                            </span>
                          </div>
                        </div>

                        <p className="m-0 line-clamp-2 text-xs leading-5 text-muted-foreground">
                          {tool.description}
                        </p>

                        <div className="flex items-center gap-2 pt-0.5 text-[11px] tabular-nums text-muted-foreground/75">
                          <span>
                            {propertyCount} {propertyCount === 1 ? "field" : "fields"}
                          </span>
                        </div>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </aside>
  );
}

type ToolTotals = {
  approvals: number;
  dynamic: number;
  mcp: number;
  static: number;
  total: number;
};

function summarizeTools(tools: StudioAgentToolMetadata[]): ToolTotals {
  return tools.reduce(
    (totals, tool) => {
      totals.total += 1;

      if (tool.source === "dynamic") {
        totals.dynamic += 1;
      } else {
        totals.static += 1;
      }

      if (tool.mcpServerName !== undefined) {
        totals.mcp += 1;
      }

      if (tool.approval.required) {
        totals.approvals += 1;
      }

      return totals;
    },
    { approvals: 0, dynamic: 0, mcp: 0, static: 0, total: 0 },
  );
}

function availableFilterOptions(
  totals: ToolTotals,
): Array<{ id: ToolOriginFilter; label: string; count: number }> {
  const options: Array<{ id: ToolOriginFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: totals.total },
  ];

  if (totals.dynamic > 0) {
    options.push({ id: "dynamic", label: "Dynamic", count: totals.dynamic });
  }

  if (totals.static > 0) {
    options.push({ id: "static", label: "Static", count: totals.static });
  }

  if (totals.mcp > 0) {
    options.push({ id: "mcp", label: "MCP", count: totals.mcp });
  }

  if (totals.approvals > 0) {
    options.push({ id: "approval", label: "Approval", count: totals.approvals });
  }

  return options;
}

function matchesOriginFilter(tool: StudioAgentToolMetadata, filter: ToolOriginFilter): boolean {
  switch (filter) {
    case "dynamic":
      return tool.source === "dynamic";
    case "static":
      return tool.source === "static";
    case "mcp":
      return tool.mcpServerName !== undefined;
    case "approval":
      return tool.approval.required;
    default:
      return true;
  }
}

import {
  ArrowUUpLeft,
  CaretRight,
  Check,
  CheckCircle,
  CircleNotch,
  Copy,
  Play,
  ShieldWarning,
  WarningCircle,
} from "@phosphor-icons/react";
import { type KeyboardEvent, useMemo, useState } from "react";
import type { StudioAgentToolMetadata, StudioToolRunResponse } from "../../../../types";
import { Button } from "../../components/ui/button";
import { StudioIcon } from "../../components/ui/icon";
import { parseToolDisplayValue } from "../shared/format";
import { isRecord } from "../shared/object";
import { JsonSyntax, JsonValueView } from "../shared/renderers";
import { SchemaArgumentEditor } from "./schema-argument-editor";

export type ToolRunState = "idle" | "running";

export function ToolRunner(props: {
  selectedTool: StudioAgentToolMetadata | undefined;
  argsText: string;
  runState: ToolRunState;
  runError: string;
  runResponse: StudioToolRunResponse | undefined;
  onArgsTextChange: (value: string) => void;
  onRun: () => void;
}) {
  const running = props.runState === "running";
  const propertyCount =
    props.selectedTool === undefined ? 0 : schemaPropertyCount(props.selectedTool.parameters);
  const canReset = props.argsText.trim() !== "{}";

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (
      !running &&
      props.selectedTool !== undefined &&
      (event.metaKey || event.ctrlKey) &&
      event.key === "Enter"
    ) {
      event.preventDefault();
      props.onRun();
    }
  }

  if (props.selectedTool === undefined) {
    return (
      <div className="grid h-full min-h-64 place-items-center p-6 text-center">
        <div className="grid max-w-xs gap-1.5">
          <div className="text-sm font-medium text-foreground">No tool selected</div>
          <p className="m-0 text-xs leading-5 text-muted-foreground">
            Choose a tool from the list to inspect its schema and run it with test arguments.
          </p>
        </div>
      </div>
    );
  }

  const tool = props.selectedTool;
  const meta = [
    tool.mcpServerName === undefined
      ? `${capitalize(tool.source)} tool`
      : `MCP · ${tool.mcpServerName}`,
    `${propertyCount} ${propertyCount === 1 ? "field" : "fields"}`,
  ];

  return (
    <section className="grid w-full max-w-3xl content-start gap-8" onKeyDown={handleKeyDown}>
      <header className="grid gap-2">
        <h2 className="m-0 min-w-0 break-all font-mono text-lg font-semibold tracking-tight text-foreground">
          {tool.name}
        </h2>
        <p className="m-0 text-xs text-muted-foreground">{meta.join(" · ")}</p>
        <p className="m-0 mt-1 text-pretty text-sm leading-relaxed text-muted-foreground">
          {tool.description}
        </p>

        {tool.approval.required ? (
          <div className="mt-2 flex items-start gap-2 rounded-lg bg-status-pending-fill/60 px-3 py-2 text-xs leading-5 text-status-pending-ink">
            <StudioIcon
              icon={ShieldWarning}
              size={14}
              className="mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <span>
              Requires approval
              {tool.approval.reason !== undefined && tool.approval.reason.length > 0
                ? ` · ${tool.approval.reason}`
                : ""}
            </span>
          </div>
        ) : null}
      </header>

      <div className="grid min-w-0 gap-6">
        <div className="grid gap-5">
          <SchemaArgumentEditor
            disabled={running}
            schema={tool.parameters}
            value={props.argsText}
            onChange={props.onArgsTextChange}
          />

          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="truncate text-xs text-muted-foreground">
                {running ? "Running tool…" : "⌘↵ to run"}
              </span>
              {canReset ? (
                <button
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                  disabled={running}
                  type="button"
                  onClick={() => props.onArgsTextChange("{}")}
                >
                  <StudioIcon icon={ArrowUUpLeft} size={12} aria-hidden="true" />
                  Reset
                </button>
              ) : null}
            </div>

            <Button look="mono" size="sm" type="button" disabled={running} onClick={props.onRun}>
              <StudioIcon
                icon={running ? CircleNotch : Play}
                weight={running ? "regular" : "fill"}
                size={12}
                className={running ? "animate-spin" : undefined}
                aria-hidden="true"
              />
              {running ? "Running" : "Run"}
            </Button>
          </div>
        </div>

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
            <div className="min-w-0 flex-1 break-words font-mono">{props.runError}</div>
          </div>
        ) : null}

        {props.runResponse === undefined ? null : <ToolRunResult response={props.runResponse} />}

        <details className="group">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground marker:hidden [&::-webkit-details-marker]:hidden">
            <StudioIcon
              icon={CaretRight}
              size={12}
              className="transition-transform group-open:rotate-90"
              aria-hidden="true"
            />
            <span>Parameter schema</span>
            <span className="font-mono text-[11px] font-normal">{schemaType(tool.parameters)}</span>
          </summary>
          <div className="mt-3">
            <SchemaBlock value={tool.parameters} title="JSON schema" />
          </div>
        </details>
      </div>
    </section>
  );
}

function capitalize(value: string): string {
  return value.length === 0 ? value : `${value[0]?.toUpperCase()}${value.slice(1)}`;
}

function ToolRunResult(props: { response: StudioToolRunResponse }) {
  const hasResult = Object.hasOwn(props.response, "result");
  const primaryValue = hasResult ? props.response.result : props.response.error;
  const displayValue = useMemo(() => displayToolRunValue(primaryValue), [primaryValue]);
  const formattedJson = useMemo(() => formatSchema(displayValue), [displayValue]);
  const isStructured = Array.isArray(displayValue) || isRecord(displayValue);
  const [view, setView] = useState<"pretty" | "json">("pretty");
  const [copied, setCopied] = useState(false);
  const isError = props.response.status === "error" || !hasResult;
  const effectiveView = isStructured ? view : "json";

  async function copyResult() {
    try {
      await navigator.clipboard.writeText(
        typeof displayValue === "string" ? displayValue : formattedJson,
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {}
  }

  return (
    <div className="grid gap-3">
      <section className="grid gap-3 rounded-lg bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StudioIcon
              icon={isError ? WarningCircle : CheckCircle}
              weight="fill"
              size={16}
              className={isError ? "text-destructive" : "text-muted-foreground"}
              aria-hidden="true"
            />
            <span className="text-sm font-medium text-foreground">
              {isError ? "Tool error" : "Result"}
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">
              · {formatToolDuration(props.response.durationMs)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {isStructured ? (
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
              aria-label="Copy tool result"
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              type="button"
              onClick={() => void copyResult()}
            >
              <StudioIcon icon={copied ? Check : Copy} size={13} aria-hidden="true" />
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
        </div>

        {effectiveView === "pretty" && isStructured ? (
          <div className="max-h-80 overflow-auto rounded-md bg-background p-3.5">
            <JsonValueView value={displayValue} />
          </div>
        ) : (
          <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-background p-3.5 font-mono text-xs leading-5 text-foreground ring-1 ring-border/60">
            <code>
              {typeof displayValue === "string" ? (
                displayValue
              ) : (
                <JsonSyntax text={formattedJson} />
              )}
            </code>
          </pre>
        )}

        <details className="group pt-2.5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground marker:hidden">
            <span className="inline-flex items-center gap-1.5">
              <StudioIcon
                icon={CaretRight}
                size={12}
                className="transition-transform group-open:rotate-90"
                aria-hidden="true"
              />
              Raw run envelope
            </span>
            <span className="tabular-nums">
              {props.response.status} · {formatToolDuration(props.response.durationMs)}
            </span>
          </summary>
          <div className="mt-2.5">
            <SchemaBlock value={props.response} title="Studio envelope" />
          </div>
        </details>
      </section>
    </div>
  );
}

export function SchemaBlock(props: { value: unknown; title: string }) {
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => formatSchema(props.value), [props.value]);

  async function copySchema() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {}
  }

  return (
    <section className="grid min-w-0 content-start overflow-hidden rounded-lg bg-card">
      <div className="flex min-h-8 items-center justify-between gap-3 px-3 pt-1">
        <span className="text-xs font-medium text-muted-foreground">{props.title}</span>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] text-muted-foreground">
            {schemaType(props.value)}
          </span>
          <button
            aria-label={`Copy ${props.title.toLowerCase()}`}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            type="button"
            onClick={() => void copySchema()}
          >
            <StudioIcon icon={copied ? Check : Copy} size={12} aria-hidden="true" />
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>
      <div className="min-w-0 overflow-x-auto">
        <pre className="m-0 max-h-80 min-w-max p-3 font-mono text-xs leading-5 text-foreground">
          <code>
            <JsonSyntax text={text} />
          </code>
        </pre>
      </div>
    </section>
  );
}

export function sourceBadgeClass(source: "static" | "dynamic"): string {
  return source === "dynamic"
    ? "border-0 bg-muted text-foreground"
    : "border-0 bg-muted text-muted-foreground";
}

export function toolOriginLabel(tool: StudioAgentToolMetadata): string {
  return tool.mcpServerName === undefined ? tool.source : `MCP · ${tool.mcpServerName}`;
}

export function schemaType(value: unknown): string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "value";
  }

  const type = (value as { type?: unknown }).type;
  return typeof type === "string" ? type : "object";
}

export function schemaPropertyCount(value: unknown): number {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return 0;
  }

  const properties = (value as { properties?: unknown }).properties;
  return typeof properties === "object" && properties !== null && !Array.isArray(properties)
    ? Object.keys(properties).length
    : 0;
}

export function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function parseStudioToolRunResponse(value: unknown): StudioToolRunResponse | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  if (typeof value.agentId !== "string" || value.agentId.length === 0) {
    return undefined;
  }

  if (typeof value.toolName !== "string" || value.toolName.length === 0) {
    return undefined;
  }

  if (value.status !== "success" && value.status !== "error") {
    return undefined;
  }

  if (typeof value.durationMs !== "number" || !Number.isFinite(value.durationMs)) {
    return undefined;
  }

  if (typeof value.startedAt !== "string" || typeof value.endedAt !== "string") {
    return undefined;
  }

  if (!Array.isArray(value.events)) {
    return undefined;
  }

  return value as StudioToolRunResponse;
}

function formatToolDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function displayToolRunValue(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }

  const parsed = parseToolDisplayValue(value);
  return parsed.kind === "json" ? parsed.value : value;
}

function formatSchema(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

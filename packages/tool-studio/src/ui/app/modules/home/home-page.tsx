import { ArrowUpRight } from "@mynaui/icons-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  StudioConfig,
  StudioSessionSummary,
  StudioStatusSummary,
  StudioTraceSummary,
} from "../../../../types";
import { StudioDisclosure, StudioLinkCard, StudioRefreshButton } from "../../components/ui/studio";
import { cn } from "../../lib/utils";
import { sessionListLimit } from "../sessions/use-studio-sessions";
import {
  agentLabel,
  errorMessage,
  formatDuration,
  formatRelativeTime,
  formatTimeAgo,
} from "../shared/format";
import { requestJson } from "../shared/request";
import type { ActivePage } from "../shared/types";
import { navIcons } from "../shell/nav-button";
import type { NavigationLeaf } from "../shell/navigation-model";
import {
  dailySeries,
  formatCompactNumber,
  homeWindowDays,
  runsByAgent,
  withinDays,
} from "./home-metrics";

const traceSampleLimit = 100;

export type HomePageProps = {
  agents: StudioConfig["agents"];
  pipelines: StudioConfig["pipelines"];
  teams: StudioConfig["teams"];
  sessions: StudioSessionSummary[];
  sessionsEnabled: boolean;
  statusEnabled: boolean;
  tracesEnabled: boolean;
  /** Recently visited destinations, already resolved and filtered to served pages. */
  recentLeaves: NavigationLeaf[];
  onChatWithAgent: (agentId: string) => void;
  onNavigate: (page: ActivePage) => void;
  onNavigateLeaf: (leaf: NavigationLeaf) => void;
  onOpenSession: (sessionId: string) => void;
  onOpenTrace: (traceId: string) => void;
  onRefreshSessions: () => Promise<void>;
};

export function HomePage(props: HomePageProps) {
  const [status, setStatus] = useState<StudioStatusSummary | undefined>();
  const [traces, setTraces] = useState<StudioTraceSummary[]>([]);
  const [loadedAt, setLoadedAt] = useState<Date | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { statusEnabled, tracesEnabled, onRefreshSessions } = props;

  const loadController = useRef<AbortController | undefined>(undefined);
  const [, setClock] = useState(0);

  const load = useCallback(
    async (refreshSessions = false) => {
      loadController.current?.abort();
      const controller = new AbortController();
      loadController.current = controller;
      const { signal } = controller;
      setLoading(true);
      setError("");
      const [statusResult, tracesResult, sessionsResult] = await Promise.allSettled([
        statusEnabled
          ? requestJson<StudioStatusSummary>("/status", "Status", signal, "no-store")
          : Promise.resolve(undefined),
        tracesEnabled
          ? requestJson<{ traces: StudioTraceSummary[] }>(
              `/traces?limit=${traceSampleLimit}`,
              "Traces",
              signal,
              "no-store",
            ).then((body) => body.traces)
          : Promise.resolve([]),
        refreshSessions ? onRefreshSessions() : Promise.resolve(),
      ]);

      if (signal.aborted) return;

      if (statusResult.status === "fulfilled") setStatus(statusResult.value);

      if (tracesResult.status === "fulfilled") setTraces(tracesResult.value);

      const failures = [statusResult, tracesResult, sessionsResult].flatMap((result) =>
        result.status === "rejected" ? [errorMessage(result.reason)] : [],
      );
      setError(failures.join(" "));
      setLoadedAt(new Date());
      setLoading(false);
    },
    [onRefreshSessions, statusEnabled, tracesEnabled],
  );

  useEffect(() => {
    void load();
    return () => loadController.current?.abort();
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock((tick) => tick + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const metrics = useMemo(() => {
    const now = loadedAt ?? new Date(0);
    const recentTraces = withinDays(traces, (trace) => trace.startedAt, homeWindowDays, now);
    const recentSessions = withinDays(
      props.sessions,
      (session) => session.updatedAt,
      homeWindowDays,
      now,
    );
    const seriesOptions = { days: homeWindowDays, now };
    const oldestTrace = traces.at(-1);
    const oldestSession = props.sessions.at(-1);
    return {
      recentTraces,
      recentSessions,
      failedRuns: recentTraces.filter((trace) => trace.status === "error").length,
      tokens: recentTraces.reduce((total, trace) => total + (trace.usage?.totalTokens ?? 0), 0),
      runSeries: dailySeries(traces, (trace) => trace.startedAt, seriesOptions),
      tokenSeries: dailySeries(traces, (trace) => trace.startedAt, {
        ...seriesOptions,
        weight: (trace) => trace.usage?.totalTokens ?? 0,
      }),
      sessionSeries: dailySeries(props.sessions, (session) => session.updatedAt, seriesOptions),
      agentShares: runsByAgent(recentTraces, props.sessions, props.agents),
      /** The trace sample is capped; when the cap is hit inside the window, totals are partial. */
      traceSampleTruncated:
        traces.length >= traceSampleLimit &&
        oldestTrace !== undefined &&
        recentTraces.includes(oldestTrace),
      /** Same for the session list, which feeds the session activity figures. */
      sessionSampleTruncated:
        props.sessions.length >= sessionListLimit &&
        oldestSession !== undefined &&
        recentSessions.includes(oldestSession),
    };
  }, [loadedAt, props.agents, props.sessions, traces]);

  return (
    <section aria-label="Home" className="h-full min-h-0 overflow-y-auto bg-background">
      <div className="mx-auto grid w-full max-w-[1400px] gap-7 px-4 py-5 md:px-6">
        <div className="flex min-h-8 items-center justify-between gap-3">
          <p className="m-0 text-sm text-muted-foreground">
            {loadedAt === undefined
              ? "Loading overview"
              : `Last updated ${formatTimeAgo(loadedAt.toISOString())}`}
          </p>
          <StudioRefreshButton loading={loading} onClick={() => void load(true)} />
        </div>

        {error.length > 0 ? (
          <p className="m-0 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        ) : null}

        {props.recentLeaves.length > 0 ? (
          <StudioDisclosure title="Recents">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {props.recentLeaves.map((leaf) => {
                const Icon = navIcons[leaf.icon];
                return (
                  <StudioLinkCard
                    icon={<Icon />}
                    key={leaf.key}
                    title={
                      leaf.knowledgeTab === undefined ? leaf.label : `Knowledge · ${leaf.label}`
                    }
                    onClick={() => props.onNavigateLeaf(leaf)}
                  />
                );
              })}
            </div>
          </StudioDisclosure>
        ) : null}

        <StudioDisclosure title="Snapshots">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {props.agents.length > 0 || props.pipelines.length === 0 ? (
              <SnapshotCard
                title="Agents"
                value={props.agents.length}
                caption={primitivesCaption(props.teams?.length ?? 0, props.pipelines.length)}
                onOpen={() => props.onNavigate("agents")}
              >
                <SnapshotLinks
                  items={props.agents.map((agent) => ({
                    id: agent.id,
                    label: agent.name ?? agent.id,
                    open: () => props.onChatWithAgent(agent.id),
                  }))}
                />
              </SnapshotCard>
            ) : (
              <SnapshotCard
                title="Pipelines"
                value={props.pipelines.length}
                caption={primitivesCaption(props.teams?.length ?? 0, 0)}
                onOpen={() => props.onNavigate("pipelines")}
              >
                <SnapshotLinks
                  items={props.pipelines.map((pipeline) => ({
                    id: pipeline.id,
                    label: pipeline.name ?? pipeline.id,
                    open: () => props.onNavigate("pipelines"),
                  }))}
                />
              </SnapshotCard>
            )}
            <SnapshotCard
              title="Sessions"
              value={
                props.sessionsEnabled
                  ? sampledTotal(status?.counts.sessions, props.sessions.length, sessionListLimit)
                  : "–"
              }
              caption={
                props.sessionsEnabled
                  ? `${metrics.recentSessions.length} active in the last ${homeWindowDays} days`
                  : "No session store configured"
              }
              series={props.sessionsEnabled ? metrics.sessionSeries : undefined}
              onOpen={props.sessionsEnabled ? () => props.onNavigate("sessions") : undefined}
            />
            <SnapshotCard
              title="Runs"
              value={
                props.tracesEnabled
                  ? sampledTotal(status?.counts.traces, traces.length, traceSampleLimit)
                  : "–"
              }
              caption={
                props.tracesEnabled
                  ? runsCaption(metrics.recentTraces.length, metrics.failedRuns)
                  : "No trace store configured"
              }
              series={props.tracesEnabled ? metrics.runSeries : undefined}
              onOpen={props.tracesEnabled ? () => props.onNavigate("tracing") : undefined}
            />
            <SnapshotCard
              title="Tokens"
              value={props.tracesEnabled ? formatCompactNumber(metrics.tokens) : "–"}
              caption={
                props.tracesEnabled
                  ? `Across ${metrics.recentTraces.length} runs in the last ${homeWindowDays} days`
                  : "Token usage comes from traces"
              }
              series={props.tracesEnabled ? metrics.tokenSeries : undefined}
              onOpen={props.tracesEnabled ? () => props.onNavigate("tracing") : undefined}
            />
          </div>
          {metrics.traceSampleTruncated ? (
            <p className="m-0 text-xs text-muted-foreground">
              Run and token figures for the last {homeWindowDays} days cover the latest{" "}
              {traceSampleLimit} runs.
            </p>
          ) : null}
          {metrics.sessionSampleTruncated ? (
            <p className="m-0 text-xs text-muted-foreground">
              Session activity for the last {homeWindowDays} days covers the latest{" "}
              {sessionListLimit} sessions.
            </p>
          ) : null}
        </StudioDisclosure>

        <div className="grid gap-3 lg:grid-cols-3">
          <HomePanel title="Runs by agent" caption={`Last ${homeWindowDays} days`}>
            <AgentShareChart shares={metrics.agentShares} tracesEnabled={props.tracesEnabled} />
          </HomePanel>
          <HomePanel
            title="Recent runs"
            onOpen={props.tracesEnabled ? () => props.onNavigate("tracing") : undefined}
          >
            {traces.length === 0 ? (
              <PanelNote>
                {props.tracesEnabled ? "No runs recorded yet." : "No trace store configured."}
              </PanelNote>
            ) : (
              <ul className="m-0 grid list-none p-0">
                {traces.slice(0, 6).map((trace) => (
                  <PanelRow
                    key={trace.id}
                    label={trace.name ?? trace.id}
                    detail={[traceStatusLabel(trace.status), formatDuration(trace.durationMs)]
                      .filter(Boolean)
                      .join(" · ")}
                    detailTone={trace.status === "error" ? "danger" : "muted"}
                    time={trace.startedAt}
                    onClick={() => props.onOpenTrace(trace.id)}
                  />
                ))}
              </ul>
            )}
          </HomePanel>
          <HomePanel
            title="Recent sessions"
            onOpen={props.sessionsEnabled ? () => props.onNavigate("sessions") : undefined}
          >
            {props.sessions.length === 0 ? (
              <PanelNote>
                {sessionsEmptyText(
                  props.sessionsEnabled,
                  props.agents.length + (props.teams?.length ?? 0) > 0,
                )}
              </PanelNote>
            ) : (
              <ul className="m-0 grid list-none p-0">
                {props.sessions.slice(0, 6).map((session) => (
                  <PanelRow
                    key={session.id}
                    label={session.title ?? session.id}
                    detail={`${agentLabel(props.agents, session.agentId)} · ${session.messageCount} messages`}
                    time={session.updatedAt}
                    onClick={() => props.onOpenSession(session.id)}
                  />
                ))}
              </ul>
            )}
          </HomePanel>
        </div>
      </div>
    </section>
  );
}

function SnapshotCard(props: {
  title: string;
  value: ReactNode;
  caption: string;
  series?: number[] | undefined;
  onOpen?: (() => void) | undefined;
  children?: ReactNode;
}) {
  return (
    <article className="flex min-h-56 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
      <PanelHeading title={props.title} onOpen={props.onOpen} />
      <div className="grid gap-1 px-4">
        <span className="text-3xl font-medium tabular-nums tracking-tight text-foreground">
          {props.value}
        </span>
        <span className="text-sm text-muted-foreground">{props.caption}</span>
      </div>
      {props.series === undefined ? null : <Sparkline className="mt-auto" values={props.series} />}
      {props.children}
    </article>
  );
}

function HomePanel(props: {
  title: string;
  caption?: string | undefined;
  onOpen?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <section className="flex min-h-72 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
      <PanelHeading title={props.title} caption={props.caption} onOpen={props.onOpen} />
      <div className="flex min-h-0 flex-1 flex-col px-2 pb-2">{props.children}</div>
    </section>
  );
}

function PanelHeading(props: {
  title: string;
  caption?: string | undefined;
  onOpen?: (() => void) | undefined;
}) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 px-4 pt-1">
      <h2 className="m-0 text-sm font-medium text-muted-foreground">{props.title}</h2>
      {props.caption ? (
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
          {props.caption}
        </span>
      ) : null}
      {props.onOpen ? (
        <button
          aria-label={`Open ${props.title}`}
          className="-mr-1.5 flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent"
          type="button"
          onClick={props.onOpen}
        >
          <ArrowUpRight aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

function PanelRow(props: {
  label: string;
  detail: string;
  detailTone?: "muted" | "danger";
  time: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-2 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
        type="button"
        onClick={props.onClick}
      >
        <span className="min-w-0 truncate text-sm text-foreground">{props.label}</span>
        <span className="text-xs tabular-nums text-muted-foreground">
          {formatRelativeTime(props.time)}
        </span>
        <span
          className={cn(
            "col-span-2 min-w-0 truncate text-xs",
            props.detailTone === "danger" ? "text-status-danger-ink" : "text-muted-foreground",
          )}
        >
          {props.detail}
        </span>
      </button>
    </li>
  );
}

function PanelNote(props: { children: ReactNode }) {
  return (
    <p className="m-auto px-4 py-8 text-center text-sm text-muted-foreground">{props.children}</p>
  );
}

function AgentShareChart(props: {
  shares: { label: string; runs: number }[];
  tracesEnabled: boolean;
}) {
  if (props.shares.length === 0) {
    return (
      <PanelNote>
        {props.tracesEnabled ? "No runs in this window." : "No trace store configured."}
      </PanelNote>
    );
  }

  const total = props.shares.reduce((sum, share) => sum + share.runs, 0);
  const max = props.shares[0]?.runs ?? 1;
  return (
    <ul className="m-0 grid list-none gap-3 px-2 pt-1">
      {props.shares.slice(0, 6).map((share) => (
        <li className="grid gap-1.5" key={share.label}>
          <div className="flex min-w-0 items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-foreground">{share.label}</span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {share.runs} · {Math.round((share.runs / total) * 100)}%
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-accent">
            <div
              className="h-full rounded-full bg-foreground/70"
              style={{ width: `${Math.max(2, (share.runs / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Daily activity line with a soft fill; flat when there is no activity in the window. */
function Sparkline(props: { values: number[]; className?: string }) {
  const width = 240;
  const height = 64;
  const max = Math.max(...props.values, 0);
  const step = props.values.length > 1 ? width / (props.values.length - 1) : width;
  const points = props.values.map((value, index) => {
    const y = max === 0 ? height - 2 : height - 2 - (value / max) * (height - 8);
    return `${(index * step).toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M${points.join(" L")}`;
  return (
    <svg
      aria-hidden="true"
      className={cn("block h-16 w-full text-foreground/60", props.className)}
      preserveAspectRatio="none"
      viewBox={`0 0 ${width} ${height}`}
    >
      <path d={`${line} L${width},${height} L0,${height} Z`} fill="currentColor" opacity={0.08} />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function sessionsEmptyText(sessionsEnabled: boolean, chatAvailable: boolean): string {
  if (!sessionsEnabled) return "No session store configured.";

  return chatAvailable ? "No sessions yet. Start one from Chat." : "No sessions yet.";
}

function SnapshotLinks(props: { items: { id: string; label: string; open: () => void }[] }) {
  return (
    <div className="mt-auto grid gap-1.5 p-3 pt-0">
      {props.items.slice(0, 3).map((item) => (
        <StudioLinkCard
          className="bg-background p-2 px-2.5"
          key={item.id}
          title={item.label}
          onClick={item.open}
        />
      ))}
    </div>
  );
}

function primitivesCaption(teams: number, pipelines: number): string {
  const extras = [
    teams === 0 ? undefined : `${teams} ${teams === 1 ? "team" : "teams"}`,
    pipelines === 0 ? undefined : `${pipelines} ${pipelines === 1 ? "pipeline" : "pipelines"}`,
  ].filter((extra) => extra !== undefined);

  return extras.length === 0 ? "Registered in this runtime" : `Plus ${extras.join(" and ")}`;
}

function runsCaption(runs: number, failed: number): string {
  const base = `${runs} in the last ${homeWindowDays} days`;
  return failed === 0 ? base : `${base} · ${failed} failed`;
}

function traceStatusLabel(status: StudioTraceSummary["status"]): string {
  return status === "success" ? "" : status;
}

/** Exact total when Status reports it; otherwise the loaded count, marked when the list was capped. */
function sampledTotal(reported: number | undefined, loaded: number, limit: number): string {
  if (reported !== undefined) return formatCompactNumber(reported);

  return loaded >= limit ? `${limit}+` : formatCompactNumber(loaded);
}

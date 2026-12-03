import type { StudioConfig, StudioSessionSummary, StudioTraceSummary } from "../../../../types";
import { isRecord } from "../shared/object";

const dayMs = 24 * 60 * 60 * 1000;

export const homeWindowDays = 14;

/** Start of the local day `daysAgo` days before `now`. */
function startOfDay(now: Date, daysAgo: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime() - daysAgo * dayMs;
}

/**
 * Sums `weight` per local calendar day for the last `days` days, oldest first.
 * Entries outside the window or with unparsable timestamps are ignored.
 */
export function dailySeries<T>(
  entries: readonly T[],
  timestamp: (entry: T) => string,
  options: { days: number; now: Date; weight?: (entry: T) => number },
): number[] {
  const buckets = Array.from({ length: options.days }, () => 0);
  const firstDay = startOfDay(options.now, options.days - 1);

  for (const entry of entries) {
    const time = Date.parse(timestamp(entry));

    if (Number.isNaN(time) || time < firstDay) continue;

    const index = Math.floor((time - firstDay) / dayMs);

    if (index >= 0 && index < options.days) {
      buckets[index] = (buckets[index] ?? 0) + (options.weight?.(entry) ?? 1);
    }
  }

  return buckets;
}

export function withinDays<T>(
  entries: readonly T[],
  timestamp: (entry: T) => string,
  days: number,
  now: Date,
): T[] {
  const firstDay = startOfDay(now, days - 1);
  return entries.filter((entry) => {
    const time = Date.parse(timestamp(entry));
    return !Number.isNaN(time) && time >= firstDay;
  });
}

export type AgentRunShare = { label: string; runs: number };

/**
 * Runs per agent, most-used first. The agent comes from the trace's session when that session
 * is loaded, else from the agent name recorded in trace metadata.
 */
export function runsByAgent(
  traces: readonly StudioTraceSummary[],
  sessions: readonly StudioSessionSummary[],
  agents: StudioConfig["agents"],
): AgentRunShare[] {
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name ?? agent.id]));
  const sessionAgents = new Map(sessions.map((session) => [session.id, session.agentId]));
  const counts = new Map<string, number>();

  for (const trace of traces) {
    const agentId = sessionAgents.get(trace.sessionId);
    const metadataName =
      isRecord(trace.metadata) && typeof trace.metadata.agentName === "string"
        ? trace.metadata.agentName
        : undefined;
    const label =
      (agentId === undefined ? undefined : agentNames.get(agentId)) ??
      metadataName ??
      agentId ??
      "Unknown agent";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  return [...counts.entries()]
    .map(([label, runs]) => ({ label, runs }))
    .sort((left, right) => right.runs - left.runs || left.label.localeCompare(right.label));
}

export function formatCompactNumber(value: number): string {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}

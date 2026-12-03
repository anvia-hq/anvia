import { describe, expect, it, vi } from "vitest";
import type { StudioSessionSummary, StudioTraceSummary } from "../src/types";
import { dailySeries, runsByAgent, withinDays } from "../src/ui/app/modules/home/home-metrics";
import { buildCommandItems, filterCommandItems } from "../src/ui/app/modules/shell/command-palette";
import {
  activePageLabel,
  type NavigationFeatures,
  navigationGroups,
  navigationLeaves,
} from "../src/ui/app/modules/shell/navigation-model";
import { pushRecentPage } from "../src/ui/app/modules/shell/recent-pages";

const noFeatures: NavigationFeatures = {
  graphsEnabled: false,
  hasAgents: false,
  hasTeams: false,
  knowledgeEnabled: false,
  mcpsEnabled: false,
  memoryEnabled: false,
  pipelinesEnabled: false,
  sandboxesEnabled: false,
  sessionsEnabled: false,
  statusEnabled: false,
  toolsEnabled: false,
  tracesEnabled: false,
};

const allFeatures: NavigationFeatures = Object.fromEntries(
  Object.keys(noFeatures).map((key) => [key, true]),
) as NavigationFeatures;

describe("Studio navigation model", () => {
  it("only lists destinations the runtime serves and drops empty groups", () => {
    const groups = navigationGroups({ ...noFeatures, hasAgents: true, tracesEnabled: true });

    expect(groups.map((group) => group.label ?? "main")).toEqual([
      "main",
      "Build",
      "Observability",
    ]);
    expect(navigationLeaves(groups).map((leaf) => leaf.key)).toEqual([
      "home",
      "playground",
      "agents",
      "tracing",
    ]);
  });

  it("hides Chat when the runtime has neither agents nor teams", () => {
    const pipelinesOnly = navigationLeaves(
      navigationGroups({ ...noFeatures, pipelinesEnabled: true }),
    ).map((leaf) => leaf.key);
    const teamsOnly = navigationLeaves(navigationGroups({ ...noFeatures, hasTeams: true })).map(
      (leaf) => leaf.key,
    );

    expect(pipelinesOnly).toEqual(["home", "pipelines"]);
    expect(teamsOnly).toEqual(["home", "playground"]);
  });

  it("flattens the knowledge branch into one leaf per inspector tab", () => {
    const keys = navigationLeaves(navigationGroups(allFeatures)).map((leaf) => leaf.key);

    expect(keys).toContain("knowledge:static-context");
    expect(keys).toContain("knowledge:retrieval-log");
    expect(keys).not.toContain("knowledge");
  });

  it("labels the header breadcrumb from the navigation groups", () => {
    expect(activePageLabel("tracing", "static-context")).toBe("Traces");
    expect(activePageLabel("knowledge", "dynamic-tools")).toBe("Dynamic Tools");
  });
});

describe("Studio recent pages", () => {
  it("moves a revisited page to the front and caps the list", () => {
    expect(pushRecentPage(["tools", "agents"], "agents")).toEqual(["agents", "tools"]);
    expect(pushRecentPage(["a", "b", "c", "d", "e", "f"], "g")).toEqual([
      "g",
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
  });
});

describe("Studio command palette", () => {
  const sessions: StudioSessionSummary[] = Array.from({ length: 12 }, (_, index) => ({
    id: `session_${index}`,
    agentId: "support",
    title: index === 3 ? "Refund escalation" : undefined,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    messageCount: 2,
  })) as StudioSessionSummary[];

  function items(onOpenSession = vi.fn()) {
    return buildCommandItems({
      leaves: navigationLeaves(navigationGroups(allFeatures)),
      agents: [{ id: "support", name: "Support", quickPrompts: [] }],
      teams: [],
      sessions,
      theme: "dark",
      onNavigateLeaf: vi.fn(),
      onChatWithAgent: vi.fn(),
      onOpenTeam: vi.fn(),
      onOpenSession,
      onToggleTheme: vi.fn(),
    });
  }

  it("caps idle session results and matches every query term", () => {
    const idle = filterCommandItems(items(), "");
    expect(idle.filter((item) => item.group === "Sessions")).toHaveLength(8);

    const matches = filterCommandItems(items(), "refund support");
    expect(matches.map((item) => item.label)).toEqual(["Refund escalation"]);
  });

  it("runs the matching action for a session", () => {
    const onOpenSession = vi.fn();
    const [match] = filterCommandItems(items(onOpenSession), "refund");
    match?.run();
    expect(onOpenSession).toHaveBeenCalledWith("session_3");
  });
});

describe("Studio home metrics", () => {
  const now = new Date(2026, 11, 3, 15, 0, 0);
  const at = (daysAgo: number, hour = 10) =>
    new Date(2026, 11, 3 - daysAgo, hour, 0, 0).toISOString();

  it("buckets activity per local day, oldest first, ignoring entries outside the window", () => {
    const entries = [at(0), at(0, 1), at(2), at(3), at(30), "not-a-date"];

    expect(dailySeries(entries, (entry) => entry, { days: 3, now })).toEqual([1, 0, 2]);
    expect(withinDays(entries, (entry) => entry, 3, now)).toHaveLength(3);
  });

  it("keeps local day boundaries across a daylight-saving change", () => {
    const previousTz = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      const dstNow = new Date(2026, 10, 10, 12, 0, 0);
      const earlyMorning = new Date(2026, 9, 30, 0, 30, 0).toISOString();
      const firstDayMidnight = new Date(2026, 9, 28, 0, 15, 0).toISOString();
      const series = dailySeries([earlyMorning, firstDayMidnight], (entry) => entry, {
        days: 14,
        now: dstNow,
      });

      expect(series[0]).toBe(1);
      expect(series[2]).toBe(1);
    } finally {
      process.env.TZ = previousTz;
    }
  });

  it("weights buckets when a weight is given", () => {
    const traces = [
      { startedAt: at(0), tokens: 120 },
      { startedAt: at(0), tokens: 30 },
    ];

    expect(
      dailySeries(traces, (trace) => trace.startedAt, {
        days: 2,
        now,
        weight: (trace) => trace.tokens,
      }),
    ).toEqual([0, 150]);
  });

  it("attributes runs to agents via their session, then trace metadata", () => {
    const trace = (id: string, sessionId: string, extra: Partial<StudioTraceSummary> = {}) =>
      ({
        id,
        sessionId,
        status: "success",
        startedAt: at(0),
        observationCount: 1,
        ...extra,
      }) satisfies StudioTraceSummary;
    const traces = [
      trace("t1", "s1"),
      trace("t2", "s1"),
      trace("t3", "gone", { status: "error", metadata: { agentName: "Planner" } }),
      trace("t4", "gone", { status: "error" }),
    ];
    const traceSessions = [{ id: "s1", agentId: "support" }] as StudioSessionSummary[];

    expect(
      runsByAgent(traces, traceSessions, [{ id: "support", name: "Support", quickPrompts: [] }]),
    ).toEqual([
      { label: "Support", runs: 2 },
      { label: "Planner", runs: 1 },
      { label: "Unknown agent", runs: 1 },
    ]);
  });
});

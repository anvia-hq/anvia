import { knowledgeTabs } from "../knowledge/knowledge-model";
import type { ActivePage, KnowledgeTab } from "../shared/types";
import type { IconName } from "./nav-button";

/** Capability flags that decide which destinations a Studio runtime actually serves. */
export type NavigationFeatures = {
  graphsEnabled: boolean;
  hasAgents: boolean;
  hasTeams: boolean;
  knowledgeEnabled: boolean;
  mcpsEnabled: boolean;
  memoryEnabled: boolean;
  pipelinesEnabled: boolean;
  sandboxesEnabled: boolean;
  sessionsEnabled: boolean;
  statusEnabled: boolean;
  toolsEnabled: boolean;
  tracesEnabled: boolean;
};

export type NavigationLeaf = {
  kind: "page";
  key: string;
  label: string;
  icon: IconName;
  page: ActivePage;
  knowledgeTab?: KnowledgeTab;
};

/** A destination with sub-pages, e.g. Knowledge and its inspector tabs. */
export type NavigationBranch = {
  kind: "branch";
  key: string;
  label: string;
  icon: IconName;
  page: ActivePage;
  children: NavigationLeaf[];
};

export type NavigationEntry = NavigationLeaf | NavigationBranch;

export type NavigationGroup = {
  key: string;
  /** Groups without a label render as the ungrouped top section. */
  label?: string;
  entries: NavigationEntry[];
};

const knowledgeTabIcons: Record<KnowledgeTab, IconName> = {
  "static-context": "book-open-text",
  "dynamic-context": "database-lightning",
  "dynamic-tools": "tools",
  "retrieval-log": "search-list",
};

function leaf(page: ActivePage, label: string, icon: IconName): NavigationLeaf {
  return { kind: "page", key: page, label, icon, page };
}

const allGroups: NavigationGroup[] = [
  {
    key: "main",
    entries: [
      leaf("home", "Home", "home"),
      leaf("playground", "Chat", "message"),
      leaf("pipelines", "Pipelines", "workflow"),
    ],
  },
  {
    key: "build",
    label: "Build",
    entries: [
      leaf("agents", "Agents", "bot"),
      leaf("tools", "Tools", "wrench"),
      leaf("mcps", "MCPs", "plug"),
      leaf("sandboxes", "Sandboxes", "container"),
    ],
  },
  {
    key: "observability",
    label: "Observability",
    entries: [
      leaf("sessions", "Sessions", "list"),
      leaf("tracing", "Traces", "activity"),
      leaf("status", "Status", "gauge"),
    ],
  },
  {
    key: "knowledge",
    label: "Knowledge",
    entries: [
      {
        kind: "branch",
        key: "knowledge",
        label: "Knowledge",
        icon: "book-open-text",
        page: "knowledge",
        children: knowledgeTabs.map((tab) => ({
          kind: "page",
          key: `knowledge:${tab.id}`,
          label: tab.label,
          icon: knowledgeTabIcons[tab.id],
          page: "knowledge",
          knowledgeTab: tab.id,
        })),
      },
      leaf("memory", "Memory", "database"),
      leaf("graphs", "Graphs", "graph"),
    ],
  },
];

export function pageIsServed(page: ActivePage, features: NavigationFeatures): boolean {
  switch (page) {
    case "home":
      return true;
    case "playground":
      return features.hasAgents || features.hasTeams;
    case "agents":
      return features.hasAgents;
    case "pipelines":
      return features.pipelinesEnabled;
    case "tools":
      return features.toolsEnabled;
    case "mcps":
      return features.mcpsEnabled;
    case "sandboxes":
      return features.sandboxesEnabled;
    case "sessions":
      return features.sessionsEnabled;
    case "tracing":
      return features.tracesEnabled;
    case "status":
      return features.statusEnabled;
    case "knowledge":
      return features.knowledgeEnabled;
    case "memory":
      return features.memoryEnabled;
    case "graphs":
      return features.graphsEnabled;
  }
}

/** Navigation groups trimmed to destinations this runtime serves; empty groups are dropped. */
export function navigationGroups(features: NavigationFeatures): NavigationGroup[] {
  return allGroups
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) => pageIsServed(entry.page, features)),
    }))
    .filter((group) => group.entries.length > 0);
}

/** Every leaf destination in display order, flattening branches into their children. */
export function navigationLeaves(groups: NavigationGroup[]): NavigationLeaf[] {
  return groups.flatMap((group) =>
    group.entries.flatMap((entry) => (entry.kind === "branch" ? entry.children : [entry])),
  );
}

export function leafIsActive(
  item: NavigationLeaf,
  activePage: ActivePage,
  knowledgeTab: KnowledgeTab,
): boolean {
  return (
    item.page === activePage &&
    (item.knowledgeTab === undefined || item.knowledgeTab === knowledgeTab)
  );
}

export function activePageLabel(activePage: ActivePage, knowledgeTab: KnowledgeTab): string {
  if (activePage === "knowledge") {
    return knowledgeTabs.find((tab) => tab.id === knowledgeTab)?.label ?? "Knowledge";
  }

  for (const group of allGroups) {
    for (const entry of group.entries) {
      if (entry.page === activePage) {
        return entry.label;
      }
    }
  }

  return activePage;
}

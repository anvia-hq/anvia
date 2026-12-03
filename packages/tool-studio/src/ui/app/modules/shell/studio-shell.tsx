import {
  BookOpen,
  ChevronRight,
  ExternalLink,
  Github,
  type Icon,
  Menu,
  Moon,
  Plus,
  Sun,
} from "@mynaui/icons-react";
import { type ReactNode, useState } from "react";
import type { StudioTheme } from "../../app-theme";
import { AnviaLensLogo } from "../../components/anvia-lens-logo";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "../../components/ui/dialog";
import { knowledgeTabs } from "../knowledge/knowledge-model";
import { pageTitle } from "../shared/format";
import { navigationSection } from "../shared/navigation";
import type { ActivePage, KnowledgeTab } from "../shared/types";
import { type IconName, NavButton } from "./nav-button";

const knowledgeNavIcons = {
  "static-context": "book-open-text",
  "dynamic-context": "database-lightning",
  "dynamic-tools": "tools",
  "retrieval-log": "search-list",
} as const;

export type StudioNavigationProps = {
  activePage: ActivePage;
  graphsEnabled: boolean;
  hasAgents: boolean;
  knowledgeEnabled: boolean;
  mcpsEnabled: boolean;
  memoryEnabled: boolean;
  pipelinesEnabled: boolean;
  sandboxesEnabled: boolean;
  sessionsEnabled: boolean;
  status: string;
  statusEnabled: boolean;
  toolsEnabled: boolean;
  tracesEnabled: boolean;
  knowledgeTab: KnowledgeTab;
  onNavigate: (page: ActivePage) => void;
  onNavigateKnowledgeTab: (tab: KnowledgeTab) => void;
};

type NavigationItem = {
  label: string;
  icon: IconName;
  page: ActivePage;
  knowledgeTab?: KnowledgeTab;
};

function navigationItems(): NavigationItem[] {
  return [
    {
      page: "playground",
      label: "Chat",
      icon: "message",
    },
    {
      page: "pipelines",
      label: "Pipelines",
      icon: "workflow",
    },
    { page: "sessions", label: "Sessions", icon: "list" },
    { page: "tracing", label: "Traces", icon: "activity" },
    { page: "agents", label: "Studio", icon: "bot" },
    { page: "tools", label: "Tools", icon: "wrench" },
    {
      page: "sandboxes",
      label: "Sandboxes",
      icon: "container",
    },
    { page: "mcps", label: "MCPs", icon: "plug" },
    { page: "graphs", label: "Graphs", icon: "graph" },
    ...knowledgeTabs.map((tab) => ({
      page: "knowledge" as const,
      label: tab.label,
      icon: knowledgeNavIcons[tab.id],
      knowledgeTab: tab.id,
    })),
    { page: "memory", label: "Memory", icon: "database" },
    { page: "status", label: "Status", icon: "gauge" },
  ];
}

function itemIsActive(item: NavigationItem, props: StudioNavigationProps): boolean {
  return (
    item.page === props.activePage &&
    (item.knowledgeTab === undefined || item.knowledgeTab === props.knowledgeTab)
  );
}

function navigateToItem(item: NavigationItem, props: StudioNavigationProps): void {
  if (item.knowledgeTab === undefined) {
    props.onNavigate(item.page);
  } else {
    props.onNavigateKnowledgeTab(item.knowledgeTab);
  }
}

export function StudioSidebar(props: StudioNavigationProps) {
  const items = navigationItems();
  const workspaceItems = items.filter((item) => navigationSection(item.page) === "workspace");
  const inspectItems = items.filter((item) => navigationSection(item.page) === "inspect");

  return (
    <aside className="hidden h-full w-64 min-h-0 shrink-0 flex-col overflow-hidden text-sidebar-foreground lg:flex">
      <div className="flex h-14 shrink-0 items-center px-3 pt-2">
        <button
          className="flex w-full items-center gap-2.5 rounded-lg px-1 py-1 text-left outline-none transition-colors hover:text-foreground focus-visible:bg-sidebar-accent [&>span:first-child]:size-7 [&>span:first-child]:rounded-md [&_svg]:h-3.5"
          type="button"
          aria-label="Open Chat"
          title="Anvia Studio"
          onClick={() => props.onNavigate("playground")}
        >
          <AnviaLensLogo />
          <span className="whitespace-nowrap text-base font-semibold tracking-tight text-foreground">
            Anvia Studio
          </span>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        <SidebarSection label="Workspace">
          {workspaceItems.map((item) => (
            <NavButton
              active={itemIsActive(item, props)}
              icon={item.icon}
              key={`${item.page}-${item.knowledgeTab ?? "page"}`}
              label={item.label}
              onClick={() => navigateToItem(item, props)}
            />
          ))}
        </SidebarSection>
        <SidebarSection className="mt-5" label="Inspect">
          {inspectItems.map((item) => (
            <NavButton
              active={itemIsActive(item, props)}
              icon={item.icon}
              key={`${item.page}-${item.knowledgeTab ?? "page"}`}
              label={item.label}
              onClick={() => navigateToItem(item, props)}
            />
          ))}
        </SidebarSection>
      </div>
      <div className="shrink-0 border-t border-sidebar-border p-2">
        <SidebarLink
          href="https://github.com/anvia-hq/anvia"
          icon={Github}
          label="Star on GitHub"
        />
        <SidebarLink href="https://docs.anvia.dev" icon={BookOpen} label="Documentation" />
      </div>
    </aside>
  );
}

export function StudioHeader(props: {
  showNewSession?: boolean;
  activePage: ActivePage;
  knowledgeTab: KnowledgeTab;
  navigation: StudioNavigationProps;
  selectedAgentLabel: string;
  sessionsEnabled: boolean;
  theme: StudioTheme;
  onNewSession: () => void;
  onToggleTheme: () => void;
}) {
  const section = navigationSection(props.activePage);
  let pageLabel: string;

  if (props.activePage === "playground") {
    pageLabel = "Chat";
  } else if (props.activePage === "knowledge") {
    pageLabel = knowledgeTabs.find((tab) => tab.id === props.knowledgeTab)?.label ?? "Knowledge";
  } else {
    pageLabel = pageTitle(props.activePage, undefined);
  }

  const nextTheme = props.theme === "light" ? "dark" : "light";
  const themeLabel = `Theme: ${props.theme}. Switch to ${nextTheme} theme`;
  const ThemeIcon = props.theme === "light" ? Sun : Moon;

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-4">
      <StudioMobileNavigation {...props.navigation} />
      <nav className="flex min-w-0 flex-1 items-center gap-1.5" aria-label="Breadcrumb">
        <span className="hidden text-sm text-muted-foreground sm:inline">
          {section === "workspace" ? "Workspace" : "Inspect"}
        </span>
        <ChevronRight
          aria-hidden="true"
          className="hidden size-3.5 shrink-0 text-muted-foreground/60 sm:block"
        />
        <h1 className="truncate text-sm font-semibold tracking-tight">{pageLabel}</h1>
        {props.activePage === "playground" ? (
          <>
            <ChevronRight
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground/60"
            />
            <span className="truncate text-sm text-muted-foreground">
              {props.selectedAgentLabel}
            </span>
          </>
        ) : null}
      </nav>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          aria-label={themeLabel}
          title={themeLabel}
          type="button"
          variant="ghost"
          size="icon"
          onClick={props.onToggleTheme}
        >
          <ThemeIcon aria-hidden="true" className="size-4" />
        </Button>
        {props.showNewSession !== false && (
          <Button type="button" disabled={!props.sessionsEnabled} onClick={props.onNewSession}>
            <Plus aria-hidden="true" className="size-4" />
            New session
          </Button>
        )}
      </div>
    </header>
  );
}

function StudioMobileNavigation(props: StudioNavigationProps) {
  const [open, setOpen] = useState(false);
  const items = navigationItems();
  const workspaceItems = items.filter((item) => navigationSection(item.page) === "workspace");
  const inspectItems = items.filter((item) => navigationSection(item.page) === "inspect");
  const navigate = (item: NavigationItem) => {
    navigateToItem(item, props);
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          aria-label="Open navigation"
          className="lg:hidden"
          size="icon"
          type="button"
          variant="ghost"
        >
          <Menu aria-hidden="true" className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-32px)] gap-0 overflow-y-auto p-0 lg:hidden">
        <DialogTitle className="sr-only">Studio navigation</DialogTitle>
        <DialogDescription className="sr-only">
          Navigate between Studio workspace and inspection pages.
        </DialogDescription>
        <nav className="grid gap-1 p-2" aria-label="Workspace">
          {workspaceItems.map((item) => (
            <NavButton
              active={itemIsActive(item, props)}
              icon={item.icon}
              key={`${item.page}-${item.knowledgeTab ?? "page"}`}
              label={item.label}
              onClick={() => navigate(item)}
            />
          ))}
        </nav>
        <hr className="border-sidebar-border" />
        <nav className="grid gap-1 p-2" aria-label="Inspect">
          {inspectItems.map((item) => (
            <NavButton
              active={itemIsActive(item, props)}
              icon={item.icon}
              key={`${item.page}-${item.knowledgeTab ?? "page"}`}
              label={item.label}
              onClick={() => navigate(item)}
            />
          ))}
        </nav>
      </DialogContent>
    </Dialog>
  );
}

function SidebarSection(props: { label: string; className?: string; children: ReactNode }) {
  return (
    <nav className={props.className} aria-label={props.label}>
      <p className="mb-1.5 px-2.5 text-xs font-medium uppercase tracking-wider text-muted-foreground/70">
        {props.label}
      </p>
      <div className="grid gap-0.5">{props.children}</div>
    </nav>
  );
}

function SidebarLink(props: { href: string; label: string; icon: Icon }) {
  return (
    <a
      className="group flex h-8 items-center gap-2.5 rounded-md px-2.5 text-base text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
      href={props.href}
      target="_blank"
      rel="noreferrer"
    >
      <props.icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{props.label}</span>
      <ExternalLink
        aria-hidden="true"
        className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
      />
    </a>
  );
}

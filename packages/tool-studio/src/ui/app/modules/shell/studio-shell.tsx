import {
  BookOpen,
  ChevronDown,
  ExternalLink,
  Github,
  type Icon,
  Menu,
  Moon,
  Plus,
  Search,
  Servers,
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
import { cn } from "../../lib/utils";
import type { ActivePage, KnowledgeTab } from "../shared/types";
import { NavButton } from "./nav-button";
import {
  activePageLabel,
  leafIsActive,
  type NavigationEntry,
  type NavigationFeatures,
  type NavigationGroup,
  type NavigationLeaf,
  navigationGroups,
} from "./navigation-model";

export const docsUrl = "https://docs.anvia.dev";
const githubUrl = "https://github.com/anvia-hq/anvia";

export type StudioNavigationProps = NavigationFeatures & {
  activePage: ActivePage;
  status: string;
  knowledgeTab: KnowledgeTab;
  onNavigate: (page: ActivePage) => void;
  onNavigateKnowledgeTab: (tab: KnowledgeTab) => void;
  onOpenCommandPalette?: () => void;
};

function navigateToLeaf(item: NavigationLeaf, props: StudioNavigationProps): void {
  if (item.knowledgeTab === undefined) {
    props.onNavigate(item.page);
  } else {
    props.onNavigateKnowledgeTab(item.knowledgeTab);
  }
}

export function StudioSidebar(props: StudioNavigationProps) {
  return (
    <aside className="hidden h-full w-60 min-h-0 shrink-0 flex-col overflow-hidden text-sidebar-foreground lg:flex">
      <div className="grid shrink-0 gap-3 px-3 pb-2 pt-3">
        <button
          className="flex h-9 w-full items-center gap-2.5 rounded-lg px-1 text-left outline-none transition-colors hover:text-foreground focus-visible:bg-sidebar-accent [&>span:first-child]:size-7 [&>span:first-child]:rounded-md [&_svg]:h-3.5"
          type="button"
          aria-label="Open Home"
          title="Anvia Studio"
          onClick={() => props.onNavigate("home")}
        >
          <AnviaLensLogo />
          <span className="whitespace-nowrap text-sm font-semibold tracking-tight text-foreground">
            Anvia Studio
          </span>
        </button>
        {props.onOpenCommandPalette ? <SearchTrigger onClick={props.onOpenCommandPalette} /> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-2">
        <SidebarNavigation {...props} />
      </div>
      <div className="grid shrink-0 gap-0.5 border-t border-sidebar-border px-3 py-2">
        <SidebarLink href={docsUrl} icon={BookOpen} label="Documentation" />
        <SidebarLink href={githubUrl} icon={Github} label="Star on GitHub" />
      </div>
    </aside>
  );
}

function SearchTrigger(props: { onClick: () => void }) {
  return (
    <button
      className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-background/40 px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:border-foreground/25 hover:text-foreground focus-visible:border-ring"
      type="button"
      aria-keyshortcuts="Meta+K Control+K"
      onClick={props.onClick}
    >
      <Search aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 text-left">Search</span>
      <kbd className="font-mono text-[11px] tracking-wide text-muted-foreground/80">⌘K</kbd>
    </button>
  );
}

/** Shared by the desktop sidebar and the mobile navigation dialog. */
function SidebarNavigation(props: StudioNavigationProps & { onAfterNavigate?: () => void }) {
  const groups = navigationGroups(props);
  const navigate = (item: NavigationLeaf) => {
    navigateToLeaf(item, props);
    props.onAfterNavigate?.();
  };

  return (
    <div className="grid gap-5">
      {groups.map((group) => (
        <SidebarGroup group={group} key={group.key}>
          {group.entries.map((entry) => (
            <SidebarEntry entry={entry} key={entry.key} navigation={props} onNavigate={navigate} />
          ))}
        </SidebarGroup>
      ))}
    </div>
  );
}

function SidebarGroup(props: { group: NavigationGroup; children: ReactNode }) {
  const [open, setOpen] = useState(true);

  if (props.group.label === undefined) {
    return (
      <nav aria-label="Main" className="grid gap-0.5">
        {props.children}
      </nav>
    );
  }

  return (
    <nav aria-label={props.group.label} className="grid gap-1">
      <button
        className="flex h-7 w-full cursor-pointer items-center justify-between rounded-md px-2.5 text-left text-sm text-foreground/85 outline-none transition-colors hover:text-foreground focus-visible:bg-sidebar-accent"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {props.group.label}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3.5 text-muted-foreground transition-transform",
            open ? "rotate-180" : "rotate-0",
          )}
        />
      </button>
      {open ? <div className="grid gap-0.5">{props.children}</div> : null}
    </nav>
  );
}

function SidebarEntry(props: {
  entry: NavigationEntry;
  navigation: StudioNavigationProps;
  onNavigate: (item: NavigationLeaf) => void;
}) {
  const { entry, navigation } = props;
  const branchActive = entry.kind === "branch" && entry.page === navigation.activePage;
  const [expanded, setExpanded] = useState(branchActive);

  if (entry.kind === "page") {
    return (
      <NavButton
        active={leafIsActive(entry, navigation.activePage, navigation.knowledgeTab)}
        icon={entry.icon}
        label={entry.label}
        onClick={() => props.onNavigate(entry)}
      />
    );
  }

  const open = expanded || branchActive;
  return (
    <>
      <NavButton
        active={branchActive && !open}
        expanded={open}
        icon={entry.icon}
        label={entry.label}
        onClick={() => setExpanded(!open)}
      />
      {open
        ? entry.children.map((child) => (
            <NavButton
              active={leafIsActive(child, navigation.activePage, navigation.knowledgeTab)}
              icon={child.icon}
              key={child.key}
              label={child.label}
              nested
              onClick={() => props.onNavigate(child)}
            />
          ))
        : null}
    </>
  );
}

export function StudioHeader(props: {
  showNewSession?: boolean;
  activePage: ActivePage;
  knowledgeTab: KnowledgeTab;
  navigation: StudioNavigationProps;
  selectedAgentLabel: string;
  sessionsEnabled: boolean;
  studioName?: string | undefined;
  theme: StudioTheme;
  onNewSession: () => void;
  onToggleTheme: () => void;
}) {
  const pageLabel = activePageLabel(props.activePage, props.knowledgeTab);
  const nextTheme = props.theme === "light" ? "dark" : "light";
  const themeLabel = `Theme: ${props.theme}. Switch to ${nextTheme} theme`;
  const ThemeIcon = props.theme === "light" ? Sun : Moon;

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b bg-background px-3 sm:px-4">
      <StudioMobileNavigation {...props.navigation} />
      <nav className="flex min-w-0 flex-1 items-center gap-2" aria-label="Breadcrumb">
        <button
          className="hidden min-w-0 shrink items-center gap-2 rounded-md px-1 py-1 text-sm text-foreground outline-none transition-colors hover:text-foreground focus-visible:bg-accent sm:flex"
          type="button"
          onClick={() => props.navigation.onNavigate("home")}
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground">
            <Servers aria-hidden="true" className="size-3.5" />
          </span>
          <span className="truncate">{props.studioName ?? "Anvia Studio"}</span>
        </button>
        {props.activePage === "home" ? null : (
          <>
            <BreadcrumbSeparator className="hidden sm:block" />
            <h1 className="m-0 truncate text-sm font-medium tracking-tight">{pageLabel}</h1>
          </>
        )}
        {props.activePage === "playground" ? (
          <>
            <BreadcrumbSeparator />
            <span className="truncate text-sm text-muted-foreground">
              {props.selectedAgentLabel}
            </span>
          </>
        ) : null}
      </nav>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button asChild className="max-sm:hidden" look="mono" size="sm" variant="outline">
          <a href={docsUrl} rel="noreferrer" target="_blank">
            <BookOpen aria-hidden="true" />
            Docs
          </a>
        </Button>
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
        {props.showNewSession !== false && props.activePage === "playground" ? (
          <Button
            type="button"
            look="mono"
            size="sm"
            disabled={!props.sessionsEnabled}
            onClick={props.onNewSession}
          >
            <Plus aria-hidden="true" />
            New session
          </Button>
        ) : null}
      </div>
    </header>
  );
}

function BreadcrumbSeparator(props: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("shrink-0 text-muted-foreground/50", props.className)}>
      /
    </span>
  );
}

function StudioMobileNavigation(props: StudioNavigationProps) {
  const [open, setOpen] = useState(false);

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
      <DialogContent className="max-h-[calc(100dvh-32px)] gap-0 overflow-y-auto p-3 lg:hidden">
        <DialogTitle className="sr-only">Studio navigation</DialogTitle>
        <DialogDescription className="sr-only">
          Navigate between Studio workspace and inspection pages.
        </DialogDescription>
        <SidebarNavigation {...props} onAfterNavigate={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function SidebarLink(props: { href: string; label: string; icon: Icon }) {
  return (
    <a
      className="group flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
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

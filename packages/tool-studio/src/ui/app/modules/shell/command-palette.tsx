import { Chat, LayoutDashboard, Moon, Search, Sun, Users } from "@mynaui/icons-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useState } from "react";
import type { StudioConfig, StudioSessionSummary } from "../../../../types";
import type { StudioTheme } from "../../app-theme";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import { formatRelativeTime } from "../shared/format";
import { navIcons } from "./nav-button";
import type { NavigationLeaf } from "./navigation-model";

export type CommandPaletteItem = {
  id: string;
  group: string;
  label: string;
  hint?: string | undefined;
  icon: ReactNode;
  /** Extra text matched by the filter but not displayed. */
  keywords?: string | undefined;
  run: () => void;
};

const sessionLimit = 8;

export function buildCommandItems(props: {
  leaves: NavigationLeaf[];
  agents: StudioConfig["agents"];
  teams: StudioConfig["teams"];
  sessions: StudioSessionSummary[];
  theme: StudioTheme;
  onNavigateLeaf: (leaf: NavigationLeaf) => void;
  onChatWithAgent: (agentId: string) => void;
  onOpenTeam: (teamId: string) => void;
  onOpenSession: (sessionId: string) => void;
  onToggleTheme: () => void;
}): CommandPaletteItem[] {
  const agentNames = new Map(props.agents.map((agent) => [agent.id, agent.name ?? agent.id]));
  const pages = props.leaves.map((leaf): CommandPaletteItem => {
    const Icon = navIcons[leaf.icon];
    return {
      id: `page:${leaf.key}`,
      group: "Pages",
      label: leaf.knowledgeTab === undefined ? leaf.label : `Knowledge: ${leaf.label}`,
      icon: <Icon aria-hidden="true" />,
      run: () => props.onNavigateLeaf(leaf),
    };
  });
  const agents = props.agents.map((agent): CommandPaletteItem => ({
    id: `agent:${agent.id}`,
    group: "Agents",
    label: `Chat with ${agent.name ?? agent.id}`,
    hint: agent.name === undefined ? undefined : agent.id,
    keywords: agent.description,
    icon: <LayoutDashboard aria-hidden="true" />,
    run: () => props.onChatWithAgent(agent.id),
  }));
  const teams = (props.teams ?? []).map((team): CommandPaletteItem => ({
    id: `team:${team.id}`,
    group: "Teams",
    label: team.id,
    hint: `${team.members.length} members`,
    icon: <Users aria-hidden="true" />,
    run: () => props.onOpenTeam(team.id),
  }));
  const sessions = props.sessions.map((session): CommandPaletteItem => ({
    id: `session:${session.id}`,
    group: "Sessions",
    label: session.title ?? session.id,
    hint: `${agentNames.get(session.agentId) ?? session.agentId} · ${formatRelativeTime(session.updatedAt)}`,
    keywords: session.id,
    icon: <Chat aria-hidden="true" />,
    run: () => props.onOpenSession(session.id),
  }));
  const ThemeIcon = props.theme === "light" ? Moon : Sun;
  const actions: CommandPaletteItem[] = [
    {
      id: "action:theme",
      group: "Actions",
      label: `Switch to ${props.theme === "light" ? "dark" : "light"} theme`,
      icon: <ThemeIcon aria-hidden="true" />,
      run: props.onToggleTheme,
    },
  ];

  return [...pages, ...agents, ...teams, ...sessions, ...actions];
}

/** Case-insensitive match on every whitespace-separated term; sessions are capped when idle. */
export function filterCommandItems(
  items: CommandPaletteItem[],
  query: string,
): CommandPaletteItem[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  if (terms.length === 0) {
    let sessions = 0;
    return items.filter((item) => item.group !== "Sessions" || sessions++ < sessionLimit);
  }

  return items.filter((item) => {
    const haystack = `${item.label} ${item.hint ?? ""} ${item.keywords ?? ""}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export function CommandPalette(props: {
  open: boolean;
  items: CommandPaletteItem[];
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = useId();
  const results = useMemo(() => filterCommandItems(props.items, query), [props.items, query]);
  const active = results[Math.min(activeIndex, results.length - 1)];

  useEffect(() => {
    if (!props.open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [props.open]);

  useEffect(() => {
    if (active === undefined) return;

    document
      .getElementById(optionId(listId, results.indexOf(active)))
      ?.scrollIntoView({ block: "nearest" });
  }, [active, listId, results]);

  function run(item: CommandPaletteItem) {
    props.onOpenChange(false);
    item.run();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) =>
        results.length === 0
          ? 0
          : (Math.min(current, results.length - 1) + step + results.length) % results.length,
      );
      return;
    }

    if (event.key === "Enter" && !event.nativeEvent.isComposing && active !== undefined) {
      event.preventDefault();
      run(active);
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="top-[18%] w-[min(560px,calc(100vw-32px))] translate-y-0 gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Search Studio</DialogTitle>
        <DialogDescription className="sr-only">
          Jump to a page, agent, team, or session.
        </DialogDescription>
        <div className="flex items-center gap-2.5 border-b border-border px-3.5">
          <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <input
            aria-activedescendant={
              active === undefined ? undefined : optionId(listId, results.indexOf(active))
            }
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded="true"
            aria-label="Search Studio"
            autoFocus
            className="h-12 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            placeholder="Search pages, agents, sessions…"
            role="combobox"
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
          />
          <kbd className="font-mono text-[11px] text-muted-foreground">ESC</kbd>
        </div>
        <div className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5" id={listId} role="listbox">
          {results.length === 0 ? (
            <p className="m-0 px-3 py-8 text-center text-sm text-muted-foreground">
              No matches for “{query.trim()}”.
            </p>
          ) : (
            groupResults(results).map((group, groupIndex) => {
              const headingId = `${listId}-group-${groupIndex}`;
              return (
                <div aria-labelledby={headingId} key={group.label} role="group">
                  <div
                    className="px-2.5 pb-1 pt-2.5 font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground"
                    id={headingId}
                  >
                    {group.label}
                  </div>
                  {group.items.map(({ item, index }) => {
                    const selected = item === active;
                    return (
                      <div
                        aria-selected={selected}
                        className={cn(
                          "flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm text-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
                          selected && "bg-accent",
                        )}
                        id={optionId(listId, index)}
                        key={item.id}
                        role="option"
                        tabIndex={-1}
                        onClick={() => run(item)}
                        onMouseMove={() => setActiveIndex(index)}
                      >
                        {item.icon}
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.hint ? (
                          <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">
                            {item.hint}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** DOM id for the option at `index` in the current results; indexes are unique, item ids may not be valid ids. */
function optionId(listId: string, index: number): string {
  return `${listId}-option-${index}`;
}

/** Consecutive results sharing a group, keeping each item's index in the flat result list. */
function groupResults(
  results: readonly CommandPaletteItem[],
): { label: string; items: { item: CommandPaletteItem; index: number }[] }[] {
  const groups: { label: string; items: { item: CommandPaletteItem; index: number }[] }[] = [];

  for (const [index, item] of results.entries()) {
    const last = groups.at(-1);

    if (last?.label === item.group) last.items.push({ item, index });
    else groups.push({ label: item.group, items: [{ item, index }] });
  }

  return groups;
}

/** True on macOS and iOS, where the palette shortcut is ⌘K rather than Ctrl+K. */
export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;

  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}

export function commandPaletteShortcutLabel(): string {
  return isApplePlatform() ? "⌘K" : "Ctrl K";
}

/**
 * ⌘K on Apple platforms, Ctrl+K elsewhere. Ignores repeats, other modifiers and keys another
 * handler already claimed, so Ctrl+K keeps its text-editing meaning on macOS.
 */
export function isCommandPaletteShortcut(event: KeyboardEvent | globalThis.KeyboardEvent): boolean {
  if (event.key.toLowerCase() !== "k" || event.repeat || event.defaultPrevented) return false;

  if (event.altKey || event.shiftKey) return false;

  return isApplePlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

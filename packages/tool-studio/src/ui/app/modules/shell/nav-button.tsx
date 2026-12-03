import {
  Activity,
  Archive,
  BookOpen,
  Box,
  Chat,
  ChartLine,
  ChartNetwork,
  ChevronDown,
  Database,
  GitBranch,
  Home,
  LayoutDashboard,
  List,
  Search,
  Tool,
  Wrench,
} from "@mynaui/icons-react";
import type { ComponentType } from "react";
import { cn } from "../../lib/utils";
import { McpIcon } from "./mcp-icon";

/**
 * Sidebar destination. The active item is the one place the brand green appears in the
 * shell, on the icon only, so the current location reads at a glance without tinting text.
 */
export function NavButton(props: {
  active: boolean;
  icon: IconName;
  label: string;
  onClick: () => void;
  /** Sub-page of a branch: indented, no icon tile. */
  nested?: boolean;
  /** Branch toggle state; renders a trailing chevron when defined. */
  expanded?: boolean;
}) {
  const Icon = navIcons[props.icon];
  return (
    <button
      className={cn(
        "group flex h-8 min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground focus-visible:bg-sidebar-accent focus-visible:text-sidebar-accent-foreground",
        props.nested && "pl-[2.125rem]",
        props.active && "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
      )}
      aria-current={props.active ? "page" : undefined}
      aria-expanded={props.expanded}
      type="button"
      onClick={props.onClick}
    >
      {props.nested ? null : (
        <Icon
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 transition-colors",
            props.active
              ? "text-[var(--sb-action)]"
              : "text-muted-foreground group-hover:text-foreground",
          )}
        />
      )}
      <span className="min-w-0 flex-1 truncate">{props.label}</span>
      {props.expanded === undefined ? null : (
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            props.expanded ? "rotate-0" : "-rotate-90",
          )}
        />
      )}
    </button>
  );
}

type NavIconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;

export type IconName =
  | "activity"
  | "bot"
  | "book-open-text"
  | "container"
  | "database"
  | "database-lightning"
  | "gauge"
  | "graph"
  | "home"
  | "list"
  | "message"
  | "plug"
  | "search-list"
  | "tools"
  | "wrench"
  | "workflow";

export const navIcons: Record<IconName, NavIconComponent> = {
  activity: Activity,
  bot: LayoutDashboard,
  "book-open-text": BookOpen,
  container: Box,
  database: Archive,
  "database-lightning": Database,
  gauge: ChartLine,
  graph: ChartNetwork,
  home: Home,
  list: List,
  message: Chat,
  plug: McpIcon,
  "search-list": Search,
  tools: Tool,
  wrench: Wrench,
  workflow: GitBranch,
};

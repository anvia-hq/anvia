import {
  Activity,
  Archive,
  BookOpen,
  Box,
  Chat,
  ChartLine,
  ChartNetwork,
  Database,
  GitBranch,
  LayoutDashboard,
  List,
  Search,
  Tool,
  Wrench,
} from "@mynaui/icons-react";
import type { ComponentType } from "react";
import { McpIcon } from "./mcp-icon";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";

export function NavButton(props: {
  active: boolean;
  icon: IconName;
  label: string;
  onClick: () => void;
}) {
  const Icon = navIcons[props.icon];
  return (
    <Button
      className={cn(
        "group h-8 min-h-8 w-full justify-start gap-2.5 rounded-md bg-transparent px-2.5 text-base font-normal text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
        props.active &&
          "bg-sidebar-accent font-medium text-sidebar-accent-foreground hover:bg-sidebar-accent",
      )}
      aria-current={props.active ? "page" : undefined}
      variant="ghost"
      type="button"
      onClick={props.onClick}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 transition-colors",
          props.active ? "text-foreground" : "text-muted-foreground group-hover:text-foreground",
        )}
      />
      <span className="truncate">{props.label}</span>
    </Button>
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
  list: List,
  message: Chat,
  plug: McpIcon,
  "search-list": Search,
  tools: Tool,
  wrench: Wrench,
  workflow: GitBranch,
};

import { ArrowUpRight, ChevronDown, Refresh } from "@mynaui/icons-react";
import type * as React from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

export function StudioPageShell({ className, ...props }: React.ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "grid h-full min-h-0 min-w-0 max-h-full max-w-full overflow-hidden bg-background",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Page toolbar under the console header. The page name already sits in the header breadcrumb,
 * so the title is kept for assistive tech while the bar shows the description and actions.
 */
export function StudioPageHeader(
  props: {
    title: string;
    description: string;
    action?: React.ReactNode;
  } & Omit<React.ComponentProps<"header">, "children">,
) {
  const { title, description, action, className, ...headerProps } = props;
  return (
    <header
      className={cn(
        "flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-hair px-4 py-2 md:px-6",
        className,
      )}
      {...headerProps}
    >
      <div className="min-w-0 flex-1">
        <h2 className="sr-only">{title}</h2>
        <p className="m-0 max-w-[80ch] truncate text-sm text-muted-foreground" title={description}>
          {description}
        </p>
      </div>
      {action}
    </header>
  );
}

export function StudioPageContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div className={cn("min-h-0 min-w-0 px-4 pb-4 pt-5 md:px-6 md:pb-6", className)} {...props} />
  );
}

export function StudioHeaderMetric(props: {
  label: string;
  value: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-8 items-center gap-1.5 px-1 text-xs text-muted-foreground",
        props.className,
      )}
    >
      <span className="font-medium tabular-nums text-foreground">{props.value}</span>
      {props.label}
    </span>
  );
}

export function StudioSurface({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div className={cn("min-h-0 min-w-0 overflow-hidden bg-background", className)} {...props} />
  );
}

export function StudioSection({ className, ...props }: React.ComponentProps<"section">) {
  return (
    <section
      className={cn("grid gap-3 rounded-lg border border-border bg-card p-4", className)}
      {...props}
    />
  );
}

/**
 * Collapsible titled group, e.g. "Recents" or "Snapshots" on Home.
 * Uses native `<details>` so state survives without extra wiring.
 */
export function StudioDisclosure(props: {
  title: string;
  defaultOpen?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <details
      className={cn("group/disclosure grid gap-3", props.className)}
      open={props.defaultOpen ?? true}
    >
      <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-md text-sm font-medium text-muted-foreground outline-none transition-colors marker:hidden hover:text-foreground focus-visible:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronDown
          aria-hidden="true"
          className="size-3.5 -rotate-90 transition-transform group-open/disclosure:rotate-0"
        />
        {props.title}
      </summary>
      {props.children}
    </details>
  );
}

/** Bordered row/card that navigates somewhere; shows an up-right arrow on the trailing edge. */
export function StudioLinkCard({
  className,
  icon,
  title,
  children,
  ...props
}: Omit<React.ComponentProps<"button">, "title"> & {
  icon?: React.ReactNode;
  title: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={cn(
        "group/link grid min-w-0 cursor-pointer gap-3 rounded-lg border border-border bg-card p-3 text-left outline-none transition-colors hover:border-foreground/25 focus-visible:border-ring",
        className,
      )}
      {...props}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        {icon ? (
          <span
            aria-hidden="true"
            className="flex shrink-0 text-muted-foreground transition-colors group-hover/link:text-foreground [&_svg]:size-4"
          >
            {icon}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{title}</span>
        <ArrowUpRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover/link:text-foreground"
        />
      </span>
      {children}
    </button>
  );
}

export function StudioMetric(props: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-1 rounded-lg border border-border bg-card p-4", props.className)}>
      <span className="text-xs font-medium text-muted-foreground">{props.label}</span>
      <span className="text-lg font-semibold tabular-nums text-foreground">{props.value}</span>
    </div>
  );
}

/**
 * Empty, loading, and error placeholder.
 *
 * - `compact`: dashed inline placeholder inside a panel or list.
 * - `default`: centered placeholder that fills its panel.
 * - `hero`: page-level empty state with an icon tile and larger title.
 */
export function StudioEmptyState(props: {
  title: string;
  text: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
  size?: "default" | "compact" | "hero";
  className?: string;
}) {
  const size = props.size ?? "default";
  return (
    <div
      data-size={size}
      data-slot="studio-empty-state"
      className={cn(
        "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center text-balance",
        size === "compact" && "min-h-32 rounded-lg border border-dashed border-border",
        size === "default" && "h-full min-h-64",
        size === "hero" && "h-full min-h-80 gap-6",
        props.className,
      )}
    >
      {props.icon ? (
        <div
          aria-hidden="true"
          className="flex size-11 items-center justify-center rounded-xl border border-border bg-card text-foreground [&_svg]:size-5"
        >
          {props.icon}
        </div>
      ) : null}
      <div className="flex max-w-sm flex-col items-center gap-2">
        <h2
          className={cn(
            "m-0 font-heading font-medium tracking-tight text-foreground",
            size === "hero" ? "text-2xl" : "text-sm",
          )}
        >
          {props.title}
        </h2>
        <p className="m-0 text-sm/relaxed text-muted-foreground">{props.text}</p>
      </div>
      {props.action ? (
        <div className="flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 text-sm text-balance">
          {props.action}
        </div>
      ) : null}
    </div>
  );
}

export function StudioStatusBadge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-4xl bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function StudioTabs({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("grid gap-1 rounded-lg bg-muted p-1", className)} {...props} />;
}

/** The page-level refresh action; spins its icon while `loading`. */
export function StudioRefreshButton(props: {
  disabled?: boolean | undefined;
  loading?: boolean | undefined;
  className?: string | undefined;
  onClick: () => void;
}) {
  return (
    <Button
      className={props.className}
      disabled={props.disabled === true || props.loading === true}
      look="mono"
      size="sm"
      type="button"
      variant="outline"
      onClick={props.onClick}
    >
      <Refresh aria-hidden="true" className={cn(props.loading === true && "animate-spin")} />
      Refresh
    </Button>
  );
}

/** Label/value rows without dividers; values are right-aligned and truncated. */
export function StudioFactList(props: {
  facts: Array<[string, React.ReactNode]>;
  className?: string | undefined;
}) {
  return (
    <dl className={cn("m-0 grid gap-2", props.className)}>
      {props.facts.map(([label, value]) => (
        <div className="flex min-w-0 items-baseline justify-between gap-4" key={label}>
          <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
          <dd
            className="m-0 min-w-0 truncate text-right text-sm tabular-nums text-foreground"
            title={
              typeof value === "string" || typeof value === "number" ? String(value) : undefined
            }
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Classes for a selectable list row: a soft fill on hover and a steady fill when selected,
 * so the selection never disappears under the pointer. The focus ring is inset so scrolling
 * list containers cannot clip it.
 */
export function studioSelectableRowClass(active: boolean): string {
  return cn(
    "rounded-md outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
    active ? "bg-muted text-foreground" : "hover:bg-muted/50 hover:text-foreground",
  );
}

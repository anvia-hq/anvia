"use client";

import {
  type ComposedGap,
  type ComposedLayoutOverrides,
  type ComposedUIActionContext,
  type UIBadgeProps,
  type UIButtonProps,
  type UICardProps,
  type UICheckboxProps,
  type UIDividerProps,
  type UIGridProps,
  type UIInputProps,
  type UIMetricProps,
  type UISelectProps,
  type UIStackProps,
  UISurfaceRenderer,
  type UITabsProps,
  type UITextProps,
  useChatContext,
  useChatUISurfaces,
  useToolOutputs,
} from "@anvia/react";
import { type ReactNode, useCallback, useId, useState } from "react";

const GAP_CLASSES: Record<ComposedGap, string> = {
  sm: "gap-2",
  md: "gap-3",
  lg: "gap-5",
};

const GRID_COLUMNS: Record<1 | 2 | 3 | 4, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
};

function StyledStack({ direction = "vertical", gap = "md", children }: UIStackProps) {
  const dirClass = direction === "horizontal" ? "flex-row flex-wrap items-center" : "flex-col";
  return <div className={`flex ${dirClass} ${GAP_CLASSES[gap]}`}>{children}</div>;
}

function StyledGrid({ columns = 2, gap = "md", children }: UIGridProps) {
  return <div className={`grid ${GRID_COLUMNS[columns]} ${GAP_CLASSES[gap]}`}>{children}</div>;
}

function StyledCard({ title, subtitle, children }: UICardProps) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xs">
      {title !== undefined || subtitle !== undefined ? (
        <header className="mb-3 space-y-0.5">
          {title !== undefined ? <h3 className="text-sm font-semibold">{title}</h3> : null}
          {subtitle !== undefined ? (
            <p className="text-xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </header>
      ) : null}
      <div>{children}</div>
    </section>
  );
}

function StyledText({ text, variant = "body" }: UITextProps) {
  if (variant === "heading") {
    return <h2 className="text-base font-semibold tracking-tight text-foreground">{text}</h2>;
  }

  if (variant === "muted") {
    return <p className="text-xs text-muted-foreground">{text}</p>;
  }

  return <p className="text-sm text-foreground">{text}</p>;
}

function StyledMetric({ label, value, change, trend = "neutral" }: UIMetricProps) {
  let changeClass = "text-xs text-muted-foreground";

  if (trend === "up") {
    changeClass = "text-xs font-medium text-emerald-600 dark:text-emerald-400";
  } else if (trend === "down") {
    changeClass = "text-xs font-medium text-destructive";
  }

  return (
    <div className="grid gap-1 rounded-xl border border-border bg-card p-3.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <strong className="text-xl font-semibold tracking-tight text-foreground">{value}</strong>
      {change !== undefined ? <span className={changeClass}>{change}</span> : null}
    </div>
  );
}

function StyledBadge({ text, tone = "neutral" }: UIBadgeProps) {
  let toneClass = "border-border bg-muted text-foreground";

  if (tone === "info") {
    toneClass = "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
  } else if (tone === "success") {
    toneClass = "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  } else if (tone === "warning") {
    toneClass = "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  } else if (tone === "danger") {
    toneClass = "border-destructive/40 bg-destructive/10 text-destructive";
  }

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${toneClass}`}
    >
      {text}
    </span>
  );
}

function StyledDivider({ label }: UIDividerProps) {
  if (label !== undefined) {
    return (
      <div className="flex items-center gap-3 text-xs text-muted-foreground" role="separator">
        <span className="h-px flex-1 bg-border" />
        <span>{label}</span>
        <span className="h-px flex-1 bg-border" />
      </div>
    );
  }

  return <hr className="my-1 border-0 border-t border-border" />;
}

function StyledTabs({ tabs, defaultTabId }: UITabsProps) {
  const baseId = useId();
  const initialId = tabs.find((tab) => tab.id === defaultTabId)?.id ?? tabs[0]?.id ?? "";
  const [activeId, setActiveId] = useState(initialId);
  const activeIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === activeId),
  );
  const activeTab = tabs[activeIndex];

  return (
    <div className="grid gap-3">
      <div className="inline-flex w-fit items-center gap-1 rounded-lg bg-muted p-1" role="tablist">
        {tabs.map((tab, idx) => {
          const selected = idx === activeIndex;
          const activeClass = selected
            ? "bg-background text-foreground shadow-xs"
            : "text-muted-foreground hover:text-foreground";
          return (
            <button
              aria-controls={`${baseId}-panel-${idx}`}
              aria-selected={selected}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${activeClass}`}
              id={`${baseId}-tab-${idx}`}
              key={`${tab.id}-${idx}`}
              role="tab"
              type="button"
              onClick={() => setActiveId(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        aria-labelledby={`${baseId}-tab-${activeIndex}`}
        id={`${baseId}-panel-${activeIndex}`}
        role="tabpanel"
      >
        {activeTab?.content ?? null}
      </div>
    </div>
  );
}

function StyledButton({ label, variant = "secondary", onClick }: UIButtonProps) {
  let variantClass =
    "border border-border bg-secondary text-secondary-foreground hover:bg-secondary/80";

  if (variant === "primary") {
    variantClass = "bg-primary text-primary-foreground hover:bg-primary/90";
  } else if (variant === "ghost") {
    variantClass = "bg-transparent text-foreground hover:bg-muted";
  } else if (variant === "danger") {
    variantClass = "bg-destructive text-destructive-foreground hover:bg-destructive/90";
  }

  return (
    <button
      className={`inline-flex items-center justify-center rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${variantClass}`}
      type="button"
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function StyledInput({
  name,
  label,
  inputType = "text",
  placeholder,
  value,
  error,
  onChange,
}: UIInputProps) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const fieldClass =
    "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="grid gap-1.5">
      {label !== undefined ? (
        <label className="text-xs font-medium text-foreground" htmlFor={inputId}>
          {label}
        </label>
      ) : null}
      {inputType === "textarea" ? (
        <textarea
          aria-describedby={error !== undefined ? errorId : undefined}
          aria-invalid={error !== undefined}
          className={fieldClass}
          id={inputId}
          name={name}
          placeholder={placeholder}
          rows={3}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          aria-describedby={error !== undefined ? errorId : undefined}
          aria-invalid={error !== undefined}
          className={fieldClass}
          id={inputId}
          name={name}
          placeholder={placeholder}
          type={inputType}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {error !== undefined ? (
        <span className="text-xs text-destructive" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

function StyledSelect({ name, label, options, value, error, onChange }: UISelectProps) {
  const selectId = useId();
  const errorId = `${selectId}-error`;

  return (
    <div className="grid gap-1.5">
      {label !== undefined ? (
        <label className="text-xs font-medium text-foreground" htmlFor={selectId}>
          {label}
        </label>
      ) : null}
      <select
        aria-describedby={error !== undefined ? errorId : undefined}
        aria-invalid={error !== undefined}
        className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        id={selectId}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((opt, idx) => (
          <option key={`${opt.value}-${idx}`} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {error !== undefined ? (
        <span className="text-xs text-destructive" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

function StyledCheckbox({ name, label, checked, error, onChange }: UICheckboxProps) {
  const checkboxId = useId();
  const errorId = `${checkboxId}-error`;

  return (
    <div className="grid gap-1">
      <label
        className="inline-flex items-center gap-2 text-sm text-foreground"
        htmlFor={checkboxId}
      >
        <input
          aria-describedby={error !== undefined ? errorId : undefined}
          aria-invalid={error !== undefined}
          checked={checked}
          className="size-4 rounded border-input accent-primary"
          id={checkboxId}
          name={name}
          type="checkbox"
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{label}</span>
      </label>
      {error !== undefined ? (
        <span className="text-xs text-destructive" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** Editable Tailwind + shadcn-token layout overrides for `ComposedUITree` and `UISurfaceRenderer`. */
export const generativeUILayouts: ComposedLayoutOverrides = {
  stack: (props) => <StyledStack {...props} />,
  grid: (props) => <StyledGrid {...props} />,
  card: (props) => <StyledCard {...props} />,
  text: (props) => <StyledText {...props} />,
  metric: (props) => <StyledMetric {...props} />,
  badge: (props) => <StyledBadge {...props} />,
  divider: (props) => <StyledDivider {...props} />,
  tabs: (props) => <StyledTabs {...props} />,
  button: (props) => <StyledButton {...props} />,
  input: (props) => <StyledInput {...props} />,
  select: (props) => <StyledSelect {...props} />,
  checkbox: (props) => <StyledCheckbox {...props} />,
};

export type GenerativeUISurfacesProps = {
  components?: Record<string, (props: unknown) => ReactNode> | undefined;
  className?: string | undefined;
};

/** Drop-in live surface host wired to the active `ChatProvider` and styled with `generativeUILayouts`. */
export function GenerativeUISurfaces({ components, className }: GenerativeUISurfacesProps) {
  const chat = useChatContext();
  const surfaces = useChatUISurfaces();
  const toolOutputs = useToolOutputs(chat.messages);

  const handleAction = useCallback(
    (action: { type: string; prompt?: string }, _context: ComposedUIActionContext) => {
      if (action.type === "send_message" && typeof action.prompt === "string") {
        void chat.sendMessage({ text: action.prompt });
      }
    },
    [chat],
  );

  if (surfaces.size === 0) return null;

  return (
    <div className={className ?? "grid gap-3"}>
      {[...surfaces.values()].map((surface) => (
        <UISurfaceRenderer
          components={components}
          key={surface.surfaceId}
          layouts={generativeUILayouts}
          onAction={handleAction}
          surface={surface}
          toolOutputs={toolOutputs}
        />
      ))}
    </div>
  );
}

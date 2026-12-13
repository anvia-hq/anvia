"use client";

import {
  type ComposedGap,
  type ComposedLayoutOverrides,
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
  type UISurfaceRendererProps,
  type UITabsProps,
  type UITextProps,
  useChatContext,
  useChatUISurfaces,
  useToolOutputs,
} from "@anvia/react";
import { type KeyboardEvent, useCallback, useId, useRef, useState } from "react";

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

const FOCUS_RING_CLASS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function resolveGapClass(gap: ComposedGap | undefined): string {
  if (gap !== undefined && Object.hasOwn(GAP_CLASSES, gap)) {
    return GAP_CLASSES[gap];
  }

  return GAP_CLASSES.md;
}

function resolveGridColumnsClass(columns: 1 | 2 | 3 | 4 | undefined): string {
  if (columns !== undefined && Object.hasOwn(GRID_COLUMNS, columns)) {
    return GRID_COLUMNS[columns];
  }

  return GRID_COLUMNS[2];
}

function StyledStack({ direction = "vertical", gap = "md", children }: UIStackProps) {
  const dirClass = direction === "horizontal" ? "flex-row flex-wrap items-center" : "flex-col";
  return <div className={`flex ${dirClass} ${resolveGapClass(gap)}`}>{children}</div>;
}

function StyledGrid({ columns = 2, gap = "md", children }: UIGridProps) {
  return (
    <div className={`grid ${resolveGridColumnsClass(columns)} ${resolveGapClass(gap)}`}>
      {children}
    </div>
  );
}

function StyledCard({ title, subtitle, children }: UICardProps) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 text-card-foreground shadow-sm">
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
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
        <span>{label}</span>
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
      </div>
    );
  }

  return <hr className="my-1 border-0 border-t border-border" />;
}

function StyledTabs({ tabs, defaultTabId, activeTabId, onTabChange }: UITabsProps) {
  const baseId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const initialId = tabs.find((tab) => tab.id === defaultTabId)?.id ?? tabs[0]?.id ?? "";
  const [uncontrolledId, setUncontrolledId] = useState(initialId);
  const currentId = activeTabId ?? uncontrolledId;

  const selectTab = (tabId: string) => {
    setUncontrolledId(tabId);
    onTabChange?.(tabId);
  };

  if (tabs.length === 0) return null;

  const activeIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === currentId),
  );
  const activeTab = tabs[activeIndex];

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | undefined;

    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex === undefined) return;

    event.preventDefault();
    const targetTab = tabs[nextIndex];

    if (targetTab !== undefined) {
      selectTab(targetTab.id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div className="grid gap-3">
      <div className="inline-flex w-fit items-center gap-1 rounded-lg bg-muted p-1" role="tablist">
        {tabs.map((tab, idx) => {
          const selected = idx === activeIndex;
          const activeClass = selected
            ? "bg-background text-foreground shadow-sm"
            : "text-muted-foreground hover:text-foreground";
          return (
            <button
              aria-controls={`${baseId}-panel-${idx}`}
              aria-selected={selected}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${FOCUS_RING_CLASS} ${activeClass}`}
              id={`${baseId}-tab-${idx}`}
              key={`${tab.id}-${idx}`}
              ref={(node) => {
                tabRefs.current[idx] = node;
              }}
              role="tab"
              tabIndex={selected ? 0 : -1}
              type="button"
              onClick={() => selectTab(tab.id)}
              onKeyDown={(event) => handleKeyDown(event, idx)}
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
        tabIndex={0}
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
      className={`inline-flex items-center justify-center rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${FOCUS_RING_CLASS} ${variantClass}`}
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
  const borderClass = error !== undefined ? "border-destructive" : "border-input";
  const fieldClass = `w-full rounded-lg border ${borderClass} bg-background px-3 py-2 text-sm text-foreground ${FOCUS_RING_CLASS}`;
  const safeInputType =
    inputType === "email" || inputType === "number" || inputType === "password"
      ? inputType
      : "text";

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
          type={safeInputType}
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
  const borderClass = error !== undefined ? "border-destructive" : "border-input";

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
        className={`w-full rounded-lg border ${borderClass} bg-background px-3 py-2 text-sm text-foreground ${FOCUS_RING_CLASS}`}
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
          className={`size-4 rounded border-input accent-primary ${FOCUS_RING_CLASS}`}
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

type SurfaceActionHandler = NonNullable<UISurfaceRendererProps["onAction"]>;

export type GenerativeUISurfacesProps = {
  components?: UISurfaceRendererProps["components"];
  componentSchemas?: UISurfaceRendererProps["componentSchemas"];
  layouts?: ComposedLayoutOverrides | undefined;
  errorFallback?: UISurfaceRendererProps["errorFallback"];
  onWidgetError?: UISurfaceRendererProps["onWidgetError"];
  maxDepth?: UISurfaceRendererProps["maxDepth"];
  autoSendMessage?: boolean | undefined;
  onAction?: UISurfaceRendererProps["onAction"];
  onSubmitForm?: UISurfaceRendererProps["onSubmitForm"];
  onActionError?: ((error: Error) => void) | undefined;
  className?: string | undefined;
};

/** Drop-in live surface host wired to the active `ChatProvider` and styled with `generativeUILayouts`. */
export function GenerativeUISurfaces({
  components,
  componentSchemas,
  layouts,
  errorFallback,
  onWidgetError,
  maxDepth,
  autoSendMessage = true,
  onAction,
  onSubmitForm,
  onActionError,
  className,
}: GenerativeUISurfacesProps) {
  const chat = useChatContext();
  const surfaces = useChatUISurfaces();
  const toolOutputs = useToolOutputs(chat.messages);

  const handleAction = useCallback<SurfaceActionHandler>(
    (action, context) => {
      if (action.type === "send_message" && autoSendMessage) {
        try {
          void Promise.resolve(chat.sendMessage({ text: action.prompt })).catch((err: unknown) => {
            onActionError?.(err instanceof Error ? err : new Error(String(err)));
          });
        } catch (err: unknown) {
          onActionError?.(err instanceof Error ? err : new Error(String(err)));
        }
      }

      onAction?.(action, context);
    },
    [autoSendMessage, chat, onAction, onActionError],
  );

  if (surfaces.size === 0) return null;

  const containerClass = ["grid gap-3", className].filter(Boolean).join(" ");

  return (
    <div className={containerClass}>
      {[...surfaces.values()].map((surface) => (
        <UISurfaceRenderer
          components={components}
          componentSchemas={componentSchemas}
          errorFallback={errorFallback}
          key={surface.surfaceId}
          layouts={layouts ?? generativeUILayouts}
          maxDepth={maxDepth}
          onAction={handleAction}
          onSubmitForm={onSubmitForm}
          onWidgetError={onWidgetError}
          surface={surface}
          toolOutputs={toolOutputs}
        />
      ))}
    </div>
  );
}

import type { ComposedSelectOption } from "@anvia/core/ui";
import { type CSSProperties, type ReactNode, useId, useState } from "react";

export type ComposedGap = "sm" | "md" | "lg";

const GAP_VALUES: Record<ComposedGap, string> = {
  sm: "0.5rem",
  md: "0.75rem",
  lg: "1.25rem",
};

export type UIStackProps = {
  direction?: "vertical" | "horizontal" | undefined;
  gap?: ComposedGap | undefined;
  children?: ReactNode;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UIStack({
  direction = "vertical",
  gap = "md",
  children,
  className,
  style,
}: UIStackProps) {
  return (
    <div
      className={className}
      data-direction={direction}
      data-ui-component="stack"
      style={{
        display: "flex",
        flexDirection: direction === "horizontal" ? "row" : "column",
        gap: GAP_VALUES[gap],
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export type UIGridProps = {
  columns?: 1 | 2 | 3 | 4 | undefined;
  gap?: ComposedGap | undefined;
  children?: ReactNode;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UIGrid({ columns = 2, gap = "md", children, className, style }: UIGridProps) {
  return (
    <div
      className={className}
      data-columns={columns}
      data-ui-component="grid"
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gap: GAP_VALUES[gap],
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export type UICardProps = {
  title?: string | undefined;
  subtitle?: string | undefined;
  children?: ReactNode;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UICard({ title, subtitle, children, className, style }: UICardProps) {
  return (
    <section
      className={className}
      data-ui-component="card"
      style={{
        border: "1px solid currentColor",
        borderColor: "color-mix(in srgb, currentColor 15%, transparent)",
        borderRadius: "0.5rem",
        padding: "0.75rem",
        ...style,
      }}
    >
      {title !== undefined || subtitle !== undefined ? (
        <header data-ui-slot="card-header" style={{ marginBottom: "0.5rem" }}>
          {title !== undefined ? (
            <h3 data-ui-slot="card-title" style={{ fontWeight: 600, margin: 0 }}>
              {title}
            </h3>
          ) : null}
          {subtitle !== undefined ? (
            <p data-ui-slot="card-subtitle" style={{ opacity: 0.7, margin: 0 }}>
              {subtitle}
            </p>
          ) : null}
        </header>
      ) : null}
      <div data-ui-slot="card-body">{children}</div>
    </section>
  );
}

export type UITextProps = {
  text: string;
  variant?: "body" | "heading" | "muted" | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UIText({ text, variant = "body", className, style }: UITextProps) {
  if (variant === "heading") {
    return (
      <h2
        className={className}
        data-ui-component="text"
        data-variant={variant}
        style={{ fontWeight: 600, fontSize: "1.125rem", margin: 0, ...style }}
      >
        {text}
      </h2>
    );
  }

  return (
    <p
      className={className}
      data-ui-component="text"
      data-variant={variant}
      style={{
        margin: 0,
        opacity: variant === "muted" ? 0.7 : undefined,
        ...style,
      }}
    >
      {text}
    </p>
  );
}

export type UIMetricProps = {
  label: string;
  value: string | number;
  change?: string | undefined;
  trend?: "up" | "down" | "neutral" | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UIMetric({
  label,
  value,
  change,
  trend = "neutral",
  className,
  style,
}: UIMetricProps) {
  return (
    <div
      className={className}
      data-trend={trend}
      data-ui-component="metric"
      style={{ display: "grid", gap: "0.25rem", ...style }}
    >
      <span data-ui-slot="metric-label" style={{ opacity: 0.7, fontSize: "0.75rem" }}>
        {label}
      </span>
      <strong data-ui-slot="metric-value" style={{ fontSize: "1.25rem", fontWeight: 600 }}>
        {value}
      </strong>
      {change !== undefined ? (
        <span data-ui-slot="metric-change" style={{ fontSize: "0.75rem", opacity: 0.85 }}>
          {change}
        </span>
      ) : null}
    </div>
  );
}

export type UIBadgeProps = {
  text: string;
  tone?: "neutral" | "info" | "success" | "warning" | "danger" | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UIBadge({ text, tone = "neutral", className, style }: UIBadgeProps) {
  return (
    <span
      className={className}
      data-tone={tone}
      data-ui-component="badge"
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "0.125rem 0.5rem",
        borderRadius: "9999px",
        border: "1px solid color-mix(in srgb, currentColor 20%, transparent)",
        fontSize: "0.75rem",
        fontWeight: 500,
        ...style,
      }}
    >
      {text}
    </span>
  );
}

export type UIDividerProps = {
  label?: string | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UIDivider({ label, className, style }: UIDividerProps) {
  if (label !== undefined) {
    return (
      <div
        className={className}
        data-ui-component="divider"
        role="separator"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          fontSize: "0.75rem",
          opacity: 0.7,
          ...style,
        }}
      >
        <span>{label}</span>
      </div>
    );
  }

  return (
    <hr
      className={className}
      data-ui-component="divider"
      style={{
        border: 0,
        borderTop: "1px solid color-mix(in srgb, currentColor 15%, transparent)",
        margin: "0.25rem 0",
        ...style,
      }}
    />
  );
}

export type UITabsProps = {
  tabs: readonly { id: string; label: string; content: ReactNode }[];
  defaultTabId?: string | undefined;
  activeTabId?: string | undefined;
  onTabChange?: ((tabId: string) => void) | undefined;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UITabs({
  tabs,
  defaultTabId,
  activeTabId,
  onTabChange,
  className,
  style,
}: UITabsProps) {
  const baseId = useId();
  const initialId = tabs.find((tab) => tab.id === defaultTabId)?.id ?? tabs[0]?.id ?? "";
  const [uncontrolledId, setUncontrolledId] = useState(initialId);
  const currentId = activeTabId ?? uncontrolledId;
  const selectTab = (tabId: string) => {
    setUncontrolledId(tabId);
    onTabChange?.(tabId);
  };
  const activeIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === currentId),
  );
  const activeTab = tabs[activeIndex];
  const activeTabButtonId = `${baseId}-tab-${activeIndex}`;
  const activePanelId = `${baseId}-panel-${activeIndex}`;

  return (
    <div
      className={className}
      data-ui-component="tabs"
      style={{ display: "grid", gap: "0.5rem", ...style }}
    >
      <div data-ui-slot="tabs-list" role="tablist" style={{ display: "flex", gap: "0.375rem" }}>
        {tabs.map((tab, idx) => {
          const selected = idx === activeIndex;
          return (
            <button
              aria-controls={`${baseId}-panel-${idx}`}
              aria-selected={selected}
              data-state={selected ? "active" : "inactive"}
              id={`${baseId}-tab-${idx}`}
              key={`${tab.id}-${idx}`}
              role="tab"
              style={{
                padding: "0.25rem 0.625rem",
                borderRadius: "0.375rem",
                border: "1px solid color-mix(in srgb, currentColor 20%, transparent)",
                background: selected
                  ? "color-mix(in srgb, currentColor 10%, transparent)"
                  : "transparent",
                cursor: "pointer",
              }}
              type="button"
              onClick={() => selectTab(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        aria-labelledby={activeTabButtonId}
        data-ui-slot="tabs-panel"
        id={activePanelId}
        role="tabpanel"
      >
        {activeTab?.content ?? null}
      </div>
    </div>
  );
}

export type UIButtonProps = {
  label: string;
  variant?: "primary" | "secondary" | "ghost" | "danger" | undefined;
  onClick: () => void;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UIButton({
  label,
  variant = "secondary",
  onClick,
  className,
  style,
}: UIButtonProps) {
  return (
    <button
      className={className}
      data-ui-component="button"
      data-variant={variant}
      style={{
        padding: "0.375rem 0.75rem",
        borderRadius: "0.375rem",
        border: "1px solid color-mix(in srgb, currentColor 25%, transparent)",
        cursor: "pointer",
        fontWeight: variant === "primary" ? 600 : 500,
        ...style,
      }}
      type="button"
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export type UIInputProps = {
  name: string;
  label?: string | undefined;
  inputType?: "text" | "email" | "number" | "textarea" | "password" | undefined;
  placeholder?: string | undefined;
  value: string;
  error?: string | undefined;
  onChange: (value: string) => void;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UIInput({
  name,
  label,
  inputType = "text",
  placeholder,
  value,
  error,
  onChange,
  className,
  style,
}: UIInputProps) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  return (
    <div
      className={className}
      data-ui-component="input"
      style={{ display: "grid", gap: "0.25rem", ...style }}
    >
      {label !== undefined ? <label htmlFor={inputId}>{label}</label> : null}
      {inputType === "textarea" ? (
        <textarea
          aria-describedby={error !== undefined ? errorId : undefined}
          aria-invalid={error !== undefined}
          id={inputId}
          name={name}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          aria-describedby={error !== undefined ? errorId : undefined}
          aria-invalid={error !== undefined}
          id={inputId}
          name={name}
          placeholder={placeholder}
          type={inputType}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {error !== undefined ? (
        <span data-ui-slot="field-error" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export type UISelectProps = {
  name: string;
  label?: string | undefined;
  options: readonly ComposedSelectOption[];
  value: string;
  error?: string | undefined;
  onChange: (value: string) => void;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UISelect({
  name,
  label,
  options,
  value,
  error,
  onChange,
  className,
  style,
}: UISelectProps) {
  const selectId = useId();
  const errorId = `${selectId}-error`;
  return (
    <div
      className={className}
      data-ui-component="select"
      style={{ display: "grid", gap: "0.25rem", ...style }}
    >
      {label !== undefined ? <label htmlFor={selectId}>{label}</label> : null}
      <select
        aria-describedby={error !== undefined ? errorId : undefined}
        aria-invalid={error !== undefined}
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
        <span data-ui-slot="field-error" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export type UICheckboxProps = {
  name: string;
  label: string;
  checked: boolean;
  error?: string | undefined;
  onChange: (checked: boolean) => void;
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UICheckbox({
  name,
  label,
  checked,
  error,
  onChange,
  className,
  style,
}: UICheckboxProps) {
  const checkboxId = useId();
  const errorId = `${checkboxId}-error`;
  return (
    <div
      className={className}
      data-ui-component="checkbox"
      style={{ display: "grid", gap: "0.25rem", ...style }}
    >
      <label
        htmlFor={checkboxId}
        style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}
      >
        <input
          aria-describedby={error !== undefined ? errorId : undefined}
          aria-invalid={error !== undefined}
          checked={checked}
          id={checkboxId}
          name={name}
          type="checkbox"
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{label}</span>
      </label>
      {error !== undefined ? (
        <span data-ui-slot="field-error" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export type ComposedLayoutOverrides = {
  stack?: (props: UIStackProps) => ReactNode;
  grid?: (props: UIGridProps) => ReactNode;
  card?: (props: UICardProps) => ReactNode;
  text?: (props: UITextProps) => ReactNode;
  metric?: (props: UIMetricProps) => ReactNode;
  badge?: (props: UIBadgeProps) => ReactNode;
  divider?: (props: UIDividerProps) => ReactNode;
  tabs?: (props: UITabsProps) => ReactNode;
  button?: (props: UIButtonProps) => ReactNode;
  input?: (props: UIInputProps) => ReactNode;
  select?: (props: UISelectProps) => ReactNode;
  checkbox?: (props: UICheckboxProps) => ReactNode;
};

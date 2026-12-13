import type { UIToolMessagePart } from "@anvia/client";
import type { JsonObject, JsonValue } from "@anvia/core/completion";
import {
  type ComposedDynamicValue,
  type ComposedSelectOption,
  type ComposedTabItem,
  type ComposedUIAction,
  type ComposedUIFieldCheck,
  type DataBindingContext,
  evaluateFieldChecks,
  isDynamicBinding,
  parsePartialComposedUITree,
  resolveBoundProps,
  resolveBoundValue,
  resolveJsonPointer,
  setJsonPointer,
} from "@anvia/core/ui";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { ToolUIErrorBoundary } from "./error-boundary";
import {
  formatValidationError,
  type ToolUIRenderFn,
  type UIToolDeclaration,
  type UIToolSchema,
  type UIToolSchemaOutput,
} from "./tool-ui";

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
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

export function UITabs({ tabs, defaultTabId, className, style }: UITabsProps) {
  const initialId = tabs.find((tab) => tab.id === defaultTabId)?.id ?? tabs[0]?.id ?? "";
  const [activeId, setActiveId] = useState(initialId);
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0];

  return (
    <div
      className={className}
      data-ui-component="tabs"
      style={{ display: "grid", gap: "0.5rem", ...style }}
    >
      <div data-ui-slot="tabs-list" role="tablist" style={{ display: "flex", gap: "0.375rem" }}>
        {tabs.map((tab) => {
          const selected = tab.id === activeTab?.id;
          return (
            <button
              aria-selected={selected}
              data-state={selected ? "active" : "inactive"}
              key={tab.id}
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
              onClick={() => setActiveId(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div data-ui-slot="tabs-panel" role="tabpanel">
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
  inputType?: "text" | "email" | "number" | "textarea" | undefined;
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
  const inputId = `anvia-ui-input-${name}`;
  return (
    <div
      className={className}
      data-ui-component="input"
      style={{ display: "grid", gap: "0.25rem", ...style }}
    >
      {label !== undefined ? <label htmlFor={inputId}>{label}</label> : null}
      {inputType === "textarea" ? (
        <textarea
          aria-invalid={error !== undefined}
          id={inputId}
          name={name}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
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
        <span data-ui-slot="field-error" role="alert">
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
  const selectId = `anvia-ui-select-${name}`;
  return (
    <div
      className={className}
      data-ui-component="select"
      style={{ display: "grid", gap: "0.25rem", ...style }}
    >
      {label !== undefined ? <label htmlFor={selectId}>{label}</label> : null}
      <select
        aria-invalid={error !== undefined}
        id={selectId}
        name={name}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {error !== undefined ? (
        <span data-ui-slot="field-error" role="alert">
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
  const checkboxId = `anvia-ui-checkbox-${name}`;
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
        <span data-ui-slot="field-error" role="alert">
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

export type ComposedRenderNode =
  | {
      id: string;
      kind: "stack";
      direction?: "vertical" | "horizontal" | undefined;
      gap?: ComposedGap | undefined;
      childIds: readonly string[];
    }
  | {
      id: string;
      kind: "grid";
      columns?: 1 | 2 | 3 | 4 | undefined;
      gap?: ComposedGap | undefined;
      childIds: readonly string[];
    }
  | {
      id: string;
      kind: "card";
      title?: ComposedDynamicValue<string> | undefined;
      subtitle?: ComposedDynamicValue<string> | undefined;
      childIds: readonly string[];
    }
  | {
      id: string;
      kind: "text";
      text: ComposedDynamicValue<string>;
      variant?: "body" | "heading" | "muted" | undefined;
    }
  | {
      id: string;
      kind: "metric";
      label: ComposedDynamicValue<string>;
      value: ComposedDynamicValue<string | number>;
      change?: ComposedDynamicValue<string> | undefined;
      trend?: "up" | "down" | "neutral" | undefined;
    }
  | {
      id: string;
      kind: "badge";
      text: ComposedDynamicValue<string>;
      tone?: "neutral" | "info" | "success" | "warning" | "danger" | undefined;
    }
  | {
      id: string;
      kind: "divider";
      label?: string | undefined;
    }
  | {
      id: string;
      kind: "tabs";
      defaultTabId?: string | undefined;
      tabs: readonly ComposedTabItem[];
    }
  | {
      id: string;
      kind: "list";
      itemsPath: string;
      itemTemplateId: string;
      emptyText?: string | undefined;
      gap?: ComposedGap | undefined;
    }
  | {
      id: string;
      kind: "button";
      label: ComposedDynamicValue<string>;
      variant?: "primary" | "secondary" | "ghost" | "danger" | undefined;
      action: ComposedUIAction;
    }
  | {
      id: string;
      kind: "input";
      name: string;
      label?: string | undefined;
      inputType?: "text" | "email" | "number" | "textarea" | undefined;
      placeholder?: string | undefined;
      defaultValue?: string | undefined;
      bindPath?: string | undefined;
      checks?: readonly ComposedUIFieldCheck[] | undefined;
    }
  | {
      id: string;
      kind: "select";
      name: string;
      label?: string | undefined;
      options: readonly ComposedSelectOption[];
      defaultValue?: string | undefined;
      bindPath?: string | undefined;
      checks?: readonly ComposedUIFieldCheck[] | undefined;
    }
  | {
      id: string;
      kind: "checkbox";
      name: string;
      label: string;
      defaultChecked?: boolean | undefined;
      bindPath?: string | undefined;
      checks?: readonly ComposedUIFieldCheck[] | undefined;
    }
  | {
      id: string;
      kind: string;
      props?: unknown;
      [key: string]: unknown;
    };

export type ComposedRenderTreeInput = {
  rootId: string;
  data?: JsonObject | undefined;
  nodes: readonly ComposedRenderNode[];
};

export type ComposedComponentRendererMap<Components extends readonly UIToolDeclaration[]> = {
  [Name in Components[number]["name"]]: (
    props: UIToolSchemaOutput<Extract<Components[number], { name: Name }>["inputSchema"]>,
  ) => ReactNode;
};

export type ComposedUIActionContext = {
  data: JsonObject;
  formValues: Record<string, JsonValue>;
};

export type ComposedUITreeProps = {
  tree: ComposedRenderTreeInput;
  components: Record<string, (props: unknown) => ReactNode>;
  componentSchemas?: ReadonlyMap<string, UIToolSchema> | undefined;
  layouts?: ComposedLayoutOverrides | undefined;
  toolOutputs?: ReadonlyMap<string, JsonValue> | undefined;
  onAction?: ((action: ComposedUIAction, context: ComposedUIActionContext) => void) | undefined;
  onSubmitForm?: ((values: Record<string, JsonValue>, data: JsonObject) => void) | undefined;
  maxDepth?: number | undefined;
};

const DEFAULT_MAX_DEPTH = 6;

function resolveTextValue(value: unknown, context: DataBindingContext): string {
  const resolved = resolveBoundValue(value, context);

  if (resolved === undefined || resolved === null) return "";

  return String(resolved);
}

function resolveOptionalText(value: unknown, context: DataBindingContext): string | undefined {
  if (value === undefined) return undefined;

  const resolved = resolveBoundValue(value, context);

  if (resolved === undefined || resolved === null) return undefined;

  return String(resolved);
}

function buildInitialFormValues(
  nodes: readonly ComposedRenderNode[],
  data: JsonObject,
): Record<string, JsonValue> {
  const values: Record<string, JsonValue> = {};

  for (const node of nodes) {
    if (node.kind === "input") {
      const inputNode = node as Extract<ComposedRenderNode, { kind: "input" }>;
      const bound = inputNode.bindPath ? resolveJsonPointer(data, inputNode.bindPath) : undefined;
      values[inputNode.name] =
        typeof bound === "string" || typeof bound === "number"
          ? String(bound)
          : (inputNode.defaultValue ?? "");
      continue;
    }

    if (node.kind === "select") {
      const selectNode = node as Extract<ComposedRenderNode, { kind: "select" }>;
      const bound = selectNode.bindPath ? resolveJsonPointer(data, selectNode.bindPath) : undefined;
      values[selectNode.name] =
        typeof bound === "string"
          ? bound
          : (selectNode.defaultValue ?? selectNode.options[0]?.value ?? "");
      continue;
    }

    if (node.kind === "checkbox") {
      const checkboxNode = node as Extract<ComposedRenderNode, { kind: "checkbox" }>;
      const bound = checkboxNode.bindPath
        ? resolveJsonPointer(data, checkboxNode.bindPath)
        : undefined;
      values[checkboxNode.name] =
        typeof bound === "boolean" ? bound : (checkboxNode.defaultChecked ?? false);
    }
  }

  return values;
}

export function ComposedUITree({
  tree,
  components,
  componentSchemas,
  layouts,
  toolOutputs,
  onAction,
  onSubmitForm,
  maxDepth = DEFAULT_MAX_DEPTH,
}: ComposedUITreeProps) {
  const [dataModel, setDataModel] = useState<JsonObject>(() => (tree.data ? { ...tree.data } : {}));
  const [formValues, setFormValues] = useState<Record<string, JsonValue>>(() =>
    buildInitialFormValues(tree.nodes, tree.data ?? {}),
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (tree.data !== undefined) {
      setDataModel({ ...tree.data });
    }
  }, [tree.data]);

  const byId = new Map<string, ComposedRenderNode>();
  for (const node of tree.nodes) {
    byId.set(node.id, node);
  }

  const updateFieldValue = (
    name: string,
    bindPath: string | undefined,
    value: JsonValue,
    checks?: readonly ComposedUIFieldCheck[],
  ): void => {
    setFormValues((prev) => ({ ...prev, [name]: value }));

    if (bindPath !== undefined) {
      setDataModel((prev) => setJsonPointer(prev, bindPath, value));
    }

    if (checks !== undefined) {
      const err = evaluateFieldChecks(value, checks);
      setFieldErrors((prev) => {
        const next = { ...prev };

        if (err === undefined) {
          delete next[name];
        } else {
          next[name] = err;
        }

        return next;
      });
    }
  };

  const handleAction = (action: ComposedUIAction): void => {
    if (action.type === "submit_form") {
      const errors: Record<string, string> = {};
      for (const node of tree.nodes) {
        if (node.kind === "input" || node.kind === "select" || node.kind === "checkbox") {
          const field = node as Extract<
            ComposedRenderNode,
            { kind: "input" | "select" | "checkbox" }
          >;
          const val = formValues[field.name];
          const err = evaluateFieldChecks(val, field.checks);

          if (err !== undefined) {
            errors[field.name] = err;
          }
        }
      }

      setFieldErrors(errors);

      if (Object.keys(errors).length > 0) {
        return;
      }

      onSubmitForm?.(formValues, dataModel);
    }

    onAction?.(action, { data: dataModel, formValues });
  };

  const renderStack = layouts?.stack ?? ((props: UIStackProps) => <UIStack {...props} />);
  const renderGrid = layouts?.grid ?? ((props: UIGridProps) => <UIGrid {...props} />);
  const renderCard = layouts?.card ?? ((props: UICardProps) => <UICard {...props} />);
  const renderText = layouts?.text ?? ((props: UITextProps) => <UIText {...props} />);
  const renderMetric = layouts?.metric ?? ((props: UIMetricProps) => <UIMetric {...props} />);
  const renderBadge = layouts?.badge ?? ((props: UIBadgeProps) => <UIBadge {...props} />);
  const renderDivider = layouts?.divider ?? ((props: UIDividerProps) => <UIDivider {...props} />);
  const renderTabs = layouts?.tabs ?? ((props: UITabsProps) => <UITabs {...props} />);
  const renderButton = layouts?.button ?? ((props: UIButtonProps) => <UIButton {...props} />);
  const renderInput = layouts?.input ?? ((props: UIInputProps) => <UIInput {...props} />);
  const renderSelect = layouts?.select ?? ((props: UISelectProps) => <UISelect {...props} />);
  const renderCheckbox =
    layouts?.checkbox ?? ((props: UICheckboxProps) => <UICheckbox {...props} />);

  const renderNode = (
    nodeId: string,
    depth: number,
    trail: Set<string>,
    bindingContext: DataBindingContext,
    keyPrefix = "",
  ): ReactNode => {
    if (depth > maxDepth || trail.has(nodeId)) {
      return null;
    }

    const node = byId.get(nodeId);

    if (node === undefined) {
      return null;
    }

    const nextTrail = new Set(trail);
    nextTrail.add(nodeId);
    const key = keyPrefix ? `${keyPrefix}:${node.id}` : node.id;

    switch (node.kind) {
      case "stack": {
        const stackNode = node as Extract<ComposedRenderNode, { kind: "stack" }>;
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderStack({
              direction: stackNode.direction,
              gap: stackNode.gap,
              children: (stackNode.childIds ?? []).map((childId) =>
                renderNode(childId, depth + 1, nextTrail, bindingContext, keyPrefix),
              ),
            })}
          </div>
        );
      }
      case "grid": {
        const gridNode = node as Extract<ComposedRenderNode, { kind: "grid" }>;
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderGrid({
              columns: gridNode.columns,
              gap: gridNode.gap,
              children: (gridNode.childIds ?? []).map((childId) =>
                renderNode(childId, depth + 1, nextTrail, bindingContext, keyPrefix),
              ),
            })}
          </div>
        );
      }
      case "card": {
        const cardNode = node as Extract<ComposedRenderNode, { kind: "card" }>;
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderCard({
              title: resolveOptionalText(cardNode.title, bindingContext),
              subtitle: resolveOptionalText(cardNode.subtitle, bindingContext),
              children: (cardNode.childIds ?? []).map((childId) =>
                renderNode(childId, depth + 1, nextTrail, bindingContext, keyPrefix),
              ),
            })}
          </div>
        );
      }
      case "text": {
        const textNode = node as Extract<ComposedRenderNode, { kind: "text" }>;
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderText({
              text: resolveTextValue(textNode.text, bindingContext),
              variant: textNode.variant,
            })}
          </div>
        );
      }
      case "metric": {
        const metricNode = node as Extract<ComposedRenderNode, { kind: "metric" }>;
        const resolvedValue = resolveBoundValue(metricNode.value, bindingContext);
        const value =
          typeof resolvedValue === "number" || typeof resolvedValue === "string"
            ? resolvedValue
            : String(resolvedValue ?? "—");
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderMetric({
              label: resolveTextValue(metricNode.label, bindingContext),
              value,
              change: resolveOptionalText(metricNode.change, bindingContext),
              trend: metricNode.trend,
            })}
          </div>
        );
      }
      case "badge": {
        const badgeNode = node as Extract<ComposedRenderNode, { kind: "badge" }>;
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderBadge({
              text: resolveTextValue(badgeNode.text, bindingContext),
              tone: badgeNode.tone,
            })}
          </div>
        );
      }
      case "divider": {
        const dividerNode = node as Extract<ComposedRenderNode, { kind: "divider" }>;
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderDivider({ label: dividerNode.label })}
          </div>
        );
      }
      case "tabs": {
        const tabsNode = node as Extract<ComposedRenderNode, { kind: "tabs" }>;
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderTabs({
              defaultTabId: tabsNode.defaultTabId,
              tabs: (tabsNode.tabs ?? []).map((tab) => ({
                id: tab.id,
                label: tab.label,
                content: renderNode(tab.childId, depth + 1, nextTrail, bindingContext, keyPrefix),
              })),
            })}
          </div>
        );
      }
      case "list": {
        const listNode = node as Extract<ComposedRenderNode, { kind: "list" }>;
        const resolvedItems = resolveJsonPointer(bindingContext.data, listNode.itemsPath);
        const items = Array.isArray(resolvedItems) ? resolvedItems : [];

        if (items.length === 0) {
          return (
            <div data-ui-component="list-empty" key={key}>
              {listNode.emptyText ?? "No items"}
            </div>
          );
        }

        return (
          <div data-ui-component="list" key={key}>
            {renderStack({
              direction: "vertical",
              gap: listNode.gap ?? "sm",
              children: items.map((item, idx) =>
                renderNode(
                  listNode.itemTemplateId,
                  depth + 1,
                  nextTrail,
                  { ...bindingContext, item, index: idx },
                  `${key}[${idx}]`,
                ),
              ),
            })}
          </div>
        );
      }
      case "button": {
        const buttonNode = node as Extract<ComposedRenderNode, { kind: "button" }>;
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderButton({
              label: resolveTextValue(buttonNode.label, bindingContext),
              variant: buttonNode.variant,
              onClick: () => handleAction(buttonNode.action),
            })}
          </div>
        );
      }
      case "input": {
        const inputNode = node as Extract<ComposedRenderNode, { kind: "input" }>;
        const rawValue = inputNode.bindPath
          ? resolveJsonPointer(dataModel, inputNode.bindPath)
          : formValues[inputNode.name];
        const value =
          typeof rawValue === "string" || typeof rawValue === "number" ? String(rawValue) : "";
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderInput({
              name: inputNode.name,
              label: inputNode.label,
              inputType: inputNode.inputType,
              placeholder: inputNode.placeholder,
              value,
              error: fieldErrors[inputNode.name],
              onChange: (next) =>
                updateFieldValue(inputNode.name, inputNode.bindPath, next, inputNode.checks),
            })}
          </div>
        );
      }
      case "select": {
        const selectNode = node as Extract<ComposedRenderNode, { kind: "select" }>;
        const rawValue = selectNode.bindPath
          ? resolveJsonPointer(dataModel, selectNode.bindPath)
          : formValues[selectNode.name];
        const value =
          typeof rawValue === "string" ? rawValue : (selectNode.options[0]?.value ?? "");
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderSelect({
              name: selectNode.name,
              label: selectNode.label,
              options: selectNode.options,
              value,
              error: fieldErrors[selectNode.name],
              onChange: (next) =>
                updateFieldValue(selectNode.name, selectNode.bindPath, next, selectNode.checks),
            })}
          </div>
        );
      }
      case "checkbox": {
        const checkboxNode = node as Extract<ComposedRenderNode, { kind: "checkbox" }>;
        const rawValue = checkboxNode.bindPath
          ? resolveJsonPointer(dataModel, checkboxNode.bindPath)
          : formValues[checkboxNode.name];
        const checked = Boolean(rawValue);
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderCheckbox({
              name: checkboxNode.name,
              label: checkboxNode.label,
              checked,
              error: fieldErrors[checkboxNode.name],
              onChange: (next) =>
                updateFieldValue(
                  checkboxNode.name,
                  checkboxNode.bindPath,
                  next,
                  checkboxNode.checks,
                ),
            })}
          </div>
        );
      }
    }

    const renderComponent = Object.hasOwn(components, node.kind)
      ? components[node.kind]
      : undefined;

    if (typeof renderComponent !== "function") {
      return null;
    }

    const rawProps = (node as { props?: unknown }).props;
    const wasBound = isDynamicBinding(rawProps);
    const resolvedProps = resolveBoundProps(rawProps, bindingContext);
    const schema = componentSchemas?.get(node.kind);

    if (wasBound && schema !== undefined) {
      const parsed = schema.safeParse(resolvedProps);

      if (!parsed.success) {
        return (
          <div data-ui-component="compose-invalid" key={key} role="alert">
            {formatValidationError(parsed.error, "input", node.kind).message}
          </div>
        );
      }

      return (
        <div data-ui-component={node.kind} key={key}>
          {renderComponent(parsed.data)}
        </div>
      );
    }

    return (
      <div data-ui-component={node.kind} key={key}>
        {renderComponent(resolvedProps)}
      </div>
    );
  };

  return (
    <>
      {renderNode(tree.rootId, 1, new Set(), {
        data: dataModel,
        toolOutputs,
      })}
    </>
  );
}

export type CreateComposedUIRendererOptions = {
  loading?: (() => ReactNode) | undefined;
  error?: ((message: string) => ReactNode) | undefined;
  layouts?: ComposedLayoutOverrides | undefined;
  toolOutputs?: ReadonlyMap<string, JsonValue> | undefined;
  onAction?: ((action: ComposedUIAction, context: ComposedUIActionContext) => void) | undefined;
  onSubmitForm?: ((values: Record<string, JsonValue>, data: JsonObject) => void) | undefined;
  /** Enables progressive partial-JSON node rendering during `input-streaming` (default: `true`). */
  progressive?: boolean | undefined;
  /** Isolates rendered trees behind `ToolUIErrorBoundary` (default: `true`). */
  errorBoundary?: boolean | undefined;
  errorFallback?: ((error: Error, reset: () => void) => ReactNode) | undefined;
  maxDepth?: number | undefined;
};

/**
 * Builds a `MessagePrimitive.Tool` render function for a `compose_ui` tool declaration,
 * rendering flat ID-referenced layout, interactive, and component nodes through `ComposedUITree`.
 */
export function createComposedUIRenderer<const Components extends readonly UIToolDeclaration[]>(
  declaration: UIToolDeclaration<
    string,
    UIToolSchema<ComposedRenderTreeInput>,
    UIToolSchema | undefined
  >,
  components: Components,
  renderers: ComposedComponentRendererMap<Components>,
  options: CreateComposedUIRendererOptions = {},
): ToolUIRenderFn {
  const componentMap: Record<string, (props: unknown) => ReactNode> = {};
  const componentSchemas = new Map<string, UIToolSchema>();

  for (const component of components) {
    if (Object.hasOwn(componentMap, component.name)) {
      throw new TypeError(`Duplicate composed UI component "${component.name}".`);
    }

    const render = Object.hasOwn(renderers, component.name)
      ? (renderers as Record<string, unknown>)[component.name]
      : undefined;

    if (typeof render !== "function") {
      throw new TypeError(`Missing composed UI component renderer for "${component.name}".`);
    }

    componentMap[component.name] = render as (props: unknown) => ReactNode;
    componentSchemas.set(component.name, component.inputSchema);
  }

  const progressive = options.progressive !== false;
  const useBoundary = options.errorBoundary !== false;

  const renderTree = (
    tree: ComposedRenderTreeInput,
    part: UIToolMessagePart,
    streaming: boolean,
  ): ReactNode => {
    const content = (
      <ComposedUITree
        componentSchemas={componentSchemas}
        components={componentMap}
        layouts={options.layouts}
        maxDepth={options.maxDepth ?? (streaming ? DEFAULT_MAX_DEPTH : Number.POSITIVE_INFINITY)}
        onAction={options.onAction}
        onSubmitForm={options.onSubmitForm}
        toolOutputs={options.toolOutputs}
        tree={tree}
      />
    );

    if (!useBoundary) return content;

    return (
      <ToolUIErrorBoundary
        fallback={options.errorFallback}
        resetKey={`${part.toolCallId}:${part.state}`}
      >
        {content}
      </ToolUIErrorBoundary>
    );
  };

  return (part: UIToolMessagePart): ReactNode => {
    if (part.toolName !== declaration.name) {
      return null;
    }

    if (part.state === "input-streaming") {
      if (progressive) {
        const partial = parsePartialComposedUITree(part.input);

        if (partial !== undefined && partial.rootId !== undefined && partial.nodes.length > 0) {
          const validNodes = partial.nodes.filter(
            (node): node is ComposedRenderNode =>
              typeof node.id === "string" && typeof node.kind === "string",
          );

          if (validNodes.some((node) => node.id === partial.rootId)) {
            return (
              <div data-streaming="true" data-ui-component="compose-streaming">
                {renderTree(
                  {
                    rootId: partial.rootId,
                    data: partial.data,
                    nodes: validNodes,
                  },
                  part,
                  true,
                )}
              </div>
            );
          }
        }
      }

      return options.loading ? options.loading() : <div data-ui-component="compose-loading" />;
    }

    if (part.state === "error") {
      return options.error ? (
        options.error(part.error.message)
      ) : (
        <div data-ui-component="compose-error" role="alert">
          {part.error.message}
        </div>
      );
    }

    const parsed = declaration.inputSchema.safeParse(part.input);

    if (!parsed.success) {
      const uiError = formatValidationError(parsed.error, "input", declaration.name);
      return options.error ? (
        options.error(uiError.message)
      ) : (
        <div data-ui-component="compose-invalid" role="alert">
          {uiError.message}
        </div>
      );
    }

    return renderTree(parsed.data, part, false);
  };
}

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
  parsePartialComposedUITree,
  resolveBoundProps,
  resolveBoundValue,
  resolveJsonPointer,
  setJsonPointer,
} from "@anvia/core/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  type ComposedGap,
  type ComposedLayoutOverrides,
  UIBadge,
  type UIBadgeProps,
  UIButton,
  type UIButtonProps,
  UICard,
  type UICardProps,
  UICheckbox,
  type UICheckboxProps,
  UIDivider,
  type UIDividerProps,
  UIGrid,
  type UIGridProps,
  UIInput,
  type UIInputProps,
  UIMetric,
  type UIMetricProps,
  UISelect,
  type UISelectProps,
  UIStack,
  type UIStackProps,
  UITabs,
  type UITabsProps,
  UIText,
  type UITextProps,
} from "./composed-primitives";
import { ToolUIErrorBoundary } from "./error-boundary";
import {
  formatValidationError,
  type ToolUIRenderFn,
  type UIToolDeclaration,
  type UIToolSchema,
  type UIToolSchemaOutput,
} from "./tool-ui";

export type {
  ComposedGap,
  ComposedLayoutOverrides,
  UIBadgeProps,
  UIButtonProps,
  UICardProps,
  UICheckboxProps,
  UIDividerProps,
  UIGridProps,
  UIInputProps,
  UIMetricProps,
  UISelectProps,
  UIStackProps,
  UITabsProps,
  UITextProps,
};
export {
  UIBadge,
  UIButton,
  UICard,
  UICheckbox,
  UIDivider,
  UIGrid,
  UIInput,
  UIMetric,
  UISelect,
  UIStack,
  UITabs,
  UIText,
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
  streaming?: boolean | undefined;
  maxDepth?: number | undefined;
  maxRenderedNodes?: number | undefined;
};

const DEFAULT_MAX_DEPTH = 6;
const DEFAULT_MAX_RENDERED_NODES = 500;

type FormFieldNode = Extract<ComposedRenderNode, { kind: "input" | "select" | "checkbox" }>;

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

function resolveScopedBindPath(
  bindPath: string | undefined,
  itemBasePath: string | undefined,
): string | undefined {
  if (bindPath === undefined) return undefined;

  if (bindPath.startsWith("/")) return bindPath;

  if (itemBasePath !== undefined) {
    return `${itemBasePath}/${bindPath.replace(/^\/+/, "")}`;
  }

  return bindPath;
}

function resolveListItemBasePath(
  itemsPath: string,
  parentItemBasePath: string | undefined,
  index: number,
): string | undefined {
  if (itemsPath.startsWith("/")) {
    const trimmed = itemsPath === "/" ? "" : itemsPath.replace(/\/+$/, "");
    return `${trimmed}/${index}`;
  }

  if (parentItemBasePath !== undefined) {
    const trimmed = itemsPath.replace(/^\/+/, "").replace(/\/+$/, "");
    return trimmed.length > 0 ? `${parentItemBasePath}/${trimmed}/${index}` : undefined;
  }

  return undefined;
}

function resolveFieldKey(fieldName: string, keyPrefix: string): string {
  return keyPrefix === "" ? fieldName : `${keyPrefix}.${fieldName}`;
}

function resolveFieldValue(
  field: FormFieldNode,
  dataModel: JsonObject,
  formValues: Readonly<Record<string, JsonValue>>,
  fieldKey: string,
  effectiveBindPath: string | undefined,
  bindingContext: DataBindingContext,
): JsonValue {
  if (Object.hasOwn(formValues, fieldKey)) {
    const stored = formValues[fieldKey];

    if (
      stored !== undefined &&
      (effectiveBindPath === undefined || !effectiveBindPath.startsWith("/"))
    ) {
      return stored;
    }
  }

  if (effectiveBindPath !== undefined) {
    const bound = effectiveBindPath.startsWith("/")
      ? resolveJsonPointer(dataModel, effectiveBindPath)
      : resolveBoundValue({ $path: effectiveBindPath }, bindingContext);

    if (field.kind === "checkbox") {
      if (typeof bound === "boolean") return bound;
    } else if (typeof bound === "string" || typeof bound === "number") {
      return String(bound);
    }
  }

  if (Object.hasOwn(formValues, fieldKey)) {
    const stored = formValues[fieldKey];

    if (stored !== undefined) return stored;
  }

  if (field.kind === "checkbox") {
    return field.defaultChecked ?? false;
  }

  if (field.kind === "select") {
    const options = Array.isArray(field.options) ? field.options : [];
    return field.defaultValue ?? options[0]?.value ?? "";
  }

  return field.defaultValue ?? "";
}

type TabSelectionStep = Readonly<{
  tabsId: string;
  tabId: string;
}>;

type CollectedFormField = Readonly<{
  field: FormFieldNode;
  fieldKey: string;
  effectiveBindPath: string | undefined;
  bindingContext: DataBindingContext;
  tabPath: readonly TabSelectionStep[];
}>;

function collectReachableFormFields(
  byId: ReadonlyMap<string, ComposedRenderNode>,
  rootId: string,
  rootBindingContext: DataBindingContext,
  maxDepth: number,
  maxNodes: number,
): CollectedFormField[] {
  const fields: CollectedFormField[] = [];
  let visitedCount = 0;

  const walk = (
    nodeId: string,
    depth: number,
    trail: Set<string>,
    bindingContext: DataBindingContext,
    keyPrefix: string,
    itemBasePath: string | undefined,
    tabPath: readonly TabSelectionStep[],
  ): void => {
    if (depth > maxDepth || trail.has(nodeId) || visitedCount >= maxNodes) return;

    const node = byId.get(nodeId);

    if (node === undefined) return;

    visitedCount += 1;
    const nextTrail = new Set(trail);
    nextTrail.add(nodeId);
    const key = keyPrefix ? `${keyPrefix}:${node.id}` : node.id;

    if (node.kind === "input" || node.kind === "select" || node.kind === "checkbox") {
      const formField = node as FormFieldNode;
      fields.push({
        field: formField,
        fieldKey: resolveFieldKey(formField.name, keyPrefix),
        effectiveBindPath: resolveScopedBindPath(formField.bindPath, itemBasePath),
        bindingContext,
        tabPath,
      });
      return;
    }

    if (node.kind === "stack" || node.kind === "grid" || node.kind === "card") {
      const childIds = (node as { childIds?: unknown }).childIds;

      if (Array.isArray(childIds)) {
        for (const childId of childIds) {
          if (typeof childId === "string") {
            walk(childId, depth + 1, nextTrail, bindingContext, keyPrefix, itemBasePath, tabPath);
          }
        }
      }

      return;
    }

    if (node.kind === "tabs") {
      const tabs = (node as { tabs?: unknown }).tabs;

      if (Array.isArray(tabs)) {
        for (const tab of tabs) {
          if (
            typeof tab === "object" &&
            tab !== null &&
            typeof (tab as { id?: unknown }).id === "string" &&
            typeof (tab as { childId?: unknown }).childId === "string"
          ) {
            const tabEntry = tab as { id: string; childId: string };
            walk(tabEntry.childId, depth + 1, nextTrail, bindingContext, keyPrefix, itemBasePath, [
              ...tabPath,
              { tabsId: key, tabId: tabEntry.id },
            ]);
          }
        }
      }

      return;
    }

    if (node.kind === "list") {
      const listNode = node as Extract<ComposedRenderNode, { kind: "list" }>;
      const resolvedItems =
        typeof listNode.itemsPath === "string"
          ? resolveBoundValue({ $path: listNode.itemsPath }, bindingContext)
          : undefined;
      const items = Array.isArray(resolvedItems) ? resolvedItems : [];

      if (typeof listNode.itemTemplateId === "string") {
        for (let idx = 0; idx < items.length; idx += 1) {
          const nextItemBasePath = resolveListItemBasePath(listNode.itemsPath, itemBasePath, idx);
          walk(
            listNode.itemTemplateId,
            depth + 1,
            nextTrail,
            { ...bindingContext, item: items[idx], index: idx },
            `${key}[${idx}]`,
            nextItemBasePath,
            tabPath,
          );
        }
      }
    }
  };

  walk(rootId, 1, new Set(), rootBindingContext, "", undefined, []);
  return fields;
}

function mergeServerDataPreservingDirty(
  incoming: JsonObject | undefined,
  current: JsonObject,
  dirtyPaths: ReadonlySet<string>,
): JsonObject {
  let merged: JsonObject = incoming ? { ...incoming } : {};

  for (const dirtyPath of dirtyPaths) {
    const localVal = resolveJsonPointer(current, dirtyPath);

    if (localVal !== undefined) {
      try {
        merged = setJsonPointer(merged, dirtyPath, localVal as JsonValue);
      } catch {
        continue;
      }
    }
  }

  return merged;
}

export function ComposedUITree({
  tree,
  components,
  componentSchemas,
  layouts,
  toolOutputs,
  onAction,
  onSubmitForm,
  streaming = false,
  maxDepth = DEFAULT_MAX_DEPTH,
  maxRenderedNodes = DEFAULT_MAX_RENDERED_NODES,
}: ComposedUITreeProps) {
  const [dataModel, setDataModel] = useState<JsonObject>(() => (tree.data ? { ...tree.data } : {}));
  const [formValues, setFormValues] = useState<Record<string, JsonValue>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [activeTabIds, setActiveTabIds] = useState<Record<string, string>>({});
  const dirtyPathsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setDataModel((prev) => mergeServerDataPreservingDirty(tree.data, prev, dirtyPathsRef.current));
  }, [tree.data]);

  const byId = new Map<string, ComposedRenderNode>();
  for (const node of tree.nodes) {
    byId.set(node.id, node);
  }

  const rootBindingContext: DataBindingContext = { data: dataModel, toolOutputs };

  const updateFieldValue = (
    fieldKey: string,
    effectiveBindPath: string | undefined,
    value: JsonValue,
    checks?: readonly ComposedUIFieldCheck[],
  ): void => {
    setFormValues((prev) => ({ ...prev, [fieldKey]: value }));

    if (effectiveBindPath !== undefined && effectiveBindPath.startsWith("/")) {
      dirtyPathsRef.current.add(effectiveBindPath);
      setDataModel((prev) => {
        try {
          return setJsonPointer(prev, effectiveBindPath, value);
        } catch {
          return prev;
        }
      });
    }

    if (checks !== undefined) {
      const err = evaluateFieldChecks(value, checks);
      setFieldErrors((prev) => {
        const next = { ...prev };

        if (err === undefined) {
          delete next[fieldKey];
        } else {
          next[fieldKey] = err;
        }

        return next;
      });
    }
  };

  const buildCurrentFormSnapshot = (
    scopeNodeId?: string,
  ): {
    fields: CollectedFormField[];
    values: Record<string, JsonValue>;
  } => {
    const startNodeId =
      scopeNodeId !== undefined && byId.has(scopeNodeId) ? scopeNodeId : tree.rootId;
    const fields = collectReachableFormFields(
      byId,
      startNodeId,
      rootBindingContext,
      maxDepth,
      maxRenderedNodes,
    );
    const values: Record<string, JsonValue> = scopeNodeId !== undefined ? {} : { ...formValues };

    for (const collected of fields) {
      values[collected.fieldKey] = resolveFieldValue(
        collected.field,
        dataModel,
        formValues,
        collected.fieldKey,
        collected.effectiveBindPath,
        collected.bindingContext,
      );
    }

    return { fields, values };
  };

  const handleAction = (action: ComposedUIAction | undefined): void => {
    if (action === undefined || typeof action !== "object" || typeof action.type !== "string") {
      return;
    }

    const scopeNodeId = action.type === "submit_form" ? action.formId : undefined;
    const { fields, values } = buildCurrentFormSnapshot(scopeNodeId);

    if (action.type === "submit_form") {
      const errors: Record<string, string> = {};
      let firstFailingTabPath: readonly TabSelectionStep[] | undefined;

      for (const collected of fields) {
        const err = evaluateFieldChecks(values[collected.fieldKey], collected.field.checks);

        if (err !== undefined) {
          errors[collected.fieldKey] = err;

          if (firstFailingTabPath === undefined && collected.tabPath.length > 0) {
            firstFailingTabPath = collected.tabPath;
          }
        }
      }

      setFieldErrors(errors);

      if (Object.keys(errors).length > 0) {
        if (firstFailingTabPath !== undefined) {
          setActiveTabIds((prev) => {
            const next = { ...prev };
            for (const step of firstFailingTabPath) {
              next[step.tabsId] = step.tabId;
            }
            return next;
          });
        }

        return;
      }

      onSubmitForm?.(values, dataModel);
    }

    onAction?.(action, { data: dataModel, formValues: values });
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

  let renderedCount = 0;

  const renderNode = (
    nodeId: string,
    depth: number,
    trail: Set<string>,
    bindingContext: DataBindingContext,
    keyPrefix = "",
    itemBasePath?: string,
  ): ReactNode => {
    if (depth > maxDepth || trail.has(nodeId) || renderedCount >= maxRenderedNodes) {
      return null;
    }

    const node = byId.get(nodeId);

    if (node === undefined) {
      return null;
    }

    renderedCount += 1;
    const nextTrail = new Set(trail);
    nextTrail.add(nodeId);
    const key = keyPrefix ? `${keyPrefix}:${node.id}` : node.id;

    switch (node.kind) {
      case "stack": {
        const stackNode = node as Extract<ComposedRenderNode, { kind: "stack" }>;
        const childIds = Array.isArray(stackNode.childIds) ? stackNode.childIds : [];
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderStack({
              direction: stackNode.direction,
              gap: stackNode.gap,
              children: childIds.map((childId) =>
                typeof childId === "string"
                  ? renderNode(
                      childId,
                      depth + 1,
                      nextTrail,
                      bindingContext,
                      keyPrefix,
                      itemBasePath,
                    )
                  : null,
              ),
            })}
          </div>
        );
      }
      case "grid": {
        const gridNode = node as Extract<ComposedRenderNode, { kind: "grid" }>;
        const childIds = Array.isArray(gridNode.childIds) ? gridNode.childIds : [];
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderGrid({
              columns: gridNode.columns,
              gap: gridNode.gap,
              children: childIds.map((childId) =>
                typeof childId === "string"
                  ? renderNode(
                      childId,
                      depth + 1,
                      nextTrail,
                      bindingContext,
                      keyPrefix,
                      itemBasePath,
                    )
                  : null,
              ),
            })}
          </div>
        );
      }
      case "card": {
        const cardNode = node as Extract<ComposedRenderNode, { kind: "card" }>;
        const childIds = Array.isArray(cardNode.childIds) ? cardNode.childIds : [];
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderCard({
              title: resolveOptionalText(cardNode.title, bindingContext),
              subtitle: resolveOptionalText(cardNode.subtitle, bindingContext),
              children: childIds.map((childId) =>
                typeof childId === "string"
                  ? renderNode(
                      childId,
                      depth + 1,
                      nextTrail,
                      bindingContext,
                      keyPrefix,
                      itemBasePath,
                    )
                  : null,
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
        const tabs = Array.isArray(tabsNode.tabs) ? tabsNode.tabs : [];
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderTabs({
              defaultTabId: tabsNode.defaultTabId,
              activeTabId: activeTabIds[key],
              onTabChange: (tabId) => setActiveTabIds((prev) => ({ ...prev, [key]: tabId })),
              tabs: tabs.map((tab) => ({
                id: tab.id,
                label: tab.label,
                content:
                  typeof tab.childId === "string"
                    ? renderNode(
                        tab.childId,
                        depth + 1,
                        nextTrail,
                        bindingContext,
                        keyPrefix,
                        itemBasePath,
                      )
                    : null,
              })),
            })}
          </div>
        );
      }
      case "list": {
        const listNode = node as Extract<ComposedRenderNode, { kind: "list" }>;
        const resolvedItems =
          typeof listNode.itemsPath === "string"
            ? resolveBoundValue({ $path: listNode.itemsPath }, bindingContext)
            : undefined;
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
                typeof listNode.itemTemplateId === "string"
                  ? renderNode(
                      listNode.itemTemplateId,
                      depth + 1,
                      nextTrail,
                      { ...bindingContext, item, index: idx },
                      `${key}[${idx}]`,
                      resolveListItemBasePath(listNode.itemsPath, itemBasePath, idx),
                    )
                  : null,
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
        const fieldKey = resolveFieldKey(inputNode.name, keyPrefix);
        const effectiveBindPath = resolveScopedBindPath(inputNode.bindPath, itemBasePath);
        const value = String(
          resolveFieldValue(
            inputNode,
            dataModel,
            formValues,
            fieldKey,
            effectiveBindPath,
            bindingContext,
          ),
        );
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderInput({
              name: fieldKey,
              label: inputNode.label,
              inputType: inputNode.inputType,
              placeholder: inputNode.placeholder,
              value,
              error: fieldErrors[fieldKey],
              onChange: (next) =>
                updateFieldValue(fieldKey, effectiveBindPath, next, inputNode.checks),
            })}
          </div>
        );
      }
      case "select": {
        const selectNode = node as Extract<ComposedRenderNode, { kind: "select" }>;
        const options = Array.isArray(selectNode.options) ? selectNode.options : [];
        const fieldKey = resolveFieldKey(selectNode.name, keyPrefix);
        const effectiveBindPath = resolveScopedBindPath(selectNode.bindPath, itemBasePath);
        const value = String(
          resolveFieldValue(
            selectNode,
            dataModel,
            formValues,
            fieldKey,
            effectiveBindPath,
            bindingContext,
          ),
        );
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderSelect({
              name: fieldKey,
              label: selectNode.label,
              options,
              value,
              error: fieldErrors[fieldKey],
              onChange: (next) =>
                updateFieldValue(fieldKey, effectiveBindPath, next, selectNode.checks),
            })}
          </div>
        );
      }
      case "checkbox": {
        const checkboxNode = node as Extract<ComposedRenderNode, { kind: "checkbox" }>;
        const fieldKey = resolveFieldKey(checkboxNode.name, keyPrefix);
        const effectiveBindPath = resolveScopedBindPath(checkboxNode.bindPath, itemBasePath);
        const checked = Boolean(
          resolveFieldValue(
            checkboxNode,
            dataModel,
            formValues,
            fieldKey,
            effectiveBindPath,
            bindingContext,
          ),
        );
        return (
          <div data-ui-node={key} key={key} style={{ display: "contents" }}>
            {renderCheckbox({
              name: fieldKey,
              label: checkboxNode.label,
              checked,
              error: fieldErrors[fieldKey],
              onChange: (next) =>
                updateFieldValue(fieldKey, effectiveBindPath, next, checkboxNode.checks),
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
    const resolvedProps = resolveBoundProps(rawProps, bindingContext);
    const schema = componentSchemas?.get(node.kind);

    if (schema !== undefined) {
      const parsed = schema.safeParse(resolvedProps);

      if (!parsed.success) {
        if (streaming) return null;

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
  onAction?:
    | ((
        action: ComposedUIAction,
        context: ComposedUIActionContext,
        part: UIToolMessagePart,
      ) => void)
    | undefined;
  onSubmitForm?:
    | ((values: Record<string, JsonValue>, data: JsonObject, part: UIToolMessagePart) => void)
    | undefined;
  /** Enables progressive partial-JSON node rendering during `input-streaming` (default: `true`). */
  progressive?: boolean | undefined;
  /** Isolates rendered trees behind `ToolUIErrorBoundary` (default: `true`). */
  errorBoundary?: boolean | undefined;
  errorFallback?: ((error: Error, reset: () => void) => ReactNode) | undefined;
  onWidgetError?: ((error: Error) => void) | undefined;
  maxDepth?: number | undefined;
  maxRenderedNodes?: number | undefined;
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
        maxRenderedNodes={options.maxRenderedNodes}
        onAction={
          options.onAction
            ? (action, context) => options.onAction?.(action, context, part)
            : undefined
        }
        onSubmitForm={
          options.onSubmitForm
            ? (values, data) => options.onSubmitForm?.(values, data, part)
            : undefined
        }
        streaming={streaming}
        toolOutputs={options.toolOutputs}
        tree={tree}
      />
    );

    if (!useBoundary) return content;

    const resetKey =
      part.state === "input-streaming"
        ? `${part.toolCallId}:${part.state}:${part.input.length}`
        : `${part.toolCallId}:${part.state}`;

    return (
      <ToolUIErrorBoundary
        fallback={options.errorFallback}
        onError={options.onWidgetError}
        resetKey={resetKey}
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

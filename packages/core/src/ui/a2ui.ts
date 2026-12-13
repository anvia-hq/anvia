import type { JsonObject, JsonValue } from "../completion/types";
import type {
  ComposedButtonNode,
  ComposedCardNode,
  ComposedCheckboxNode,
  ComposedDividerNode,
  ComposedInputNode,
  ComposedListNode,
  ComposedSelectNode,
  ComposedStackNode,
  ComposedTabItem,
  ComposedTabsNode,
  ComposedTextNode,
  ComposedUIAction,
} from "./compose-ui";
import type { ComposedDynamicValue, ComposedUIFieldCheck } from "./data-binding";
import { isDataPathBinding } from "./data-binding";
import {
  applyUISurfaceEvents,
  type UISurfaceEvent,
  type UISurfaceNode,
  type UISurfaceState,
} from "./surface";

export type A2UIBinding = { "@path": string } | { "@call": string; args?: JsonObject | undefined };

export type A2UICheckRule = {
  call: string;
  args?: JsonObject | undefined;
  message?: string | undefined;
};

export type A2UIAction =
  | { event: { name: string; context?: JsonObject | undefined } }
  | { functionCall: { call: string; args?: JsonObject | undefined } }
  | { "@call": string; args?: JsonObject | undefined };

export type A2UIComponent = {
  id: string;
  component: string;
  [key: string]: unknown;
};

export type A2UICreateSurfaceMessage = {
  createSurface: {
    surfaceId: string;
    catalogId?: string | undefined;
    rootId?: string | undefined;
    components?: readonly A2UIComponent[] | undefined;
    dataModel?: JsonObject | undefined;
    sendDataModel?: boolean | undefined;
  };
};

export type A2UIUpdateComponentsMessage = {
  updateComponents: {
    surfaceId: string;
    rootId?: string | undefined;
    components: readonly A2UIComponent[];
  };
};

export type A2UIUpdateDataModelMessage = {
  updateDataModel: {
    surfaceId: string;
    path?: string | undefined;
    value: JsonValue;
  };
};

export type A2UIDeleteSurfaceMessage = {
  deleteSurface: {
    surfaceId: string;
  };
};

export type A2UIMessage =
  | A2UICreateSurfaceMessage
  | A2UIUpdateComponentsMessage
  | A2UIUpdateDataModelMessage
  | A2UIDeleteSurfaceMessage;

export function isA2UIMessage(value: unknown): value is A2UIMessage {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    isRecord(record.createSurface) ||
    isRecord(record.updateComponents) ||
    isRecord(record.updateDataModel) ||
    isRecord(record.deleteSurface)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fromA2UIValue<T>(value: unknown): ComposedDynamicValue<T> {
  if (isRecord(value)) {
    if (typeof value["@path"] === "string") {
      return { $path: value["@path"] };
    }

    if (typeof value.path === "string" && Object.keys(value).length === 1) {
      return { $path: value.path };
    }

    if (value["@call"] === "@index") {
      return { $path: "@index" };
    }
  }

  return value as T;
}

function toA2UIValue(value: unknown): unknown {
  if (isDataPathBinding(value)) {
    if (value.$path === "@index") {
      return { "@call": "@index" };
    }

    return { "@path": value.$path };
  }

  return value;
}

function readCheckCallName(entry: Record<string, unknown>): string | undefined {
  if (typeof entry.call === "string") return entry.call;

  if (typeof entry["@call"] === "string") return entry["@call"];

  return undefined;
}

function fromA2UIChecks(checks: unknown): ComposedUIFieldCheck[] | undefined {
  if (!Array.isArray(checks) || checks.length === 0) return undefined;

  const result: ComposedUIFieldCheck[] = [];

  for (const entry of checks) {
    if (!isRecord(entry)) continue;

    const call = readCheckCallName(entry);
    const args = isRecord(entry.args) ? entry.args : undefined;
    const message = typeof entry.message === "string" ? entry.message : undefined;

    switch (call) {
      case "required":
        result.push({ rule: "required", message });
        break;
      case "email":
        result.push({ rule: "email", message });
        break;
      case "regex":
      case "pattern": {
        const pattern = args?.pattern ?? args?.regex;

        if (typeof pattern === "string") {
          result.push({ rule: "pattern", value: pattern, message });
        }

        break;
      }
      case "length": {
        if (typeof args?.min === "number") {
          result.push({ rule: "minLength", value: args.min, message });
        }

        if (typeof args?.max === "number") {
          result.push({ rule: "maxLength", value: args.max, message });
        }

        break;
      }
      case "numeric": {
        if (typeof args?.min === "number") {
          result.push({ rule: "min", value: args.min, message });
        }

        if (typeof args?.max === "number") {
          result.push({ rule: "max", value: args.max, message });
        }

        break;
      }
    }
  }

  return result.length > 0 ? result : undefined;
}

function buildA2UICheckRule(
  call: string,
  args: JsonObject | undefined,
  message: string | undefined,
): A2UICheckRule {
  const rule: A2UICheckRule = { call };

  if (args !== undefined) rule.args = args;

  if (message !== undefined) rule.message = message;

  return rule;
}

function toA2UIChecks(
  checks: readonly ComposedUIFieldCheck[] | undefined,
): A2UICheckRule[] | undefined {
  if (checks === undefined || checks.length === 0) return undefined;

  return checks.map((check) => {
    switch (check.rule) {
      case "required":
        return buildA2UICheckRule("required", undefined, check.message);
      case "email":
        return buildA2UICheckRule("email", undefined, check.message);
      case "pattern":
        return buildA2UICheckRule("regex", { pattern: check.value }, check.message);
      case "minLength":
        return buildA2UICheckRule("length", { min: check.value }, check.message);
      case "maxLength":
        return buildA2UICheckRule("length", { max: check.value }, check.message);
      case "min":
        return buildA2UICheckRule("numeric", { min: check.value }, check.message);
      case "max":
        return buildA2UICheckRule("numeric", { max: check.value }, check.message);
    }
  });
}

function fromA2UIAction(action: unknown): ComposedUIAction {
  if (isRecord(action)) {
    if (isRecord(action.event) && typeof action.event.name === "string") {
      if (action.event.name === "submit") {
        return { type: "submit_form" };
      }

      if (isRecord(action.event.context) && typeof action.event.context.prompt === "string") {
        return { type: "send_message", prompt: action.event.context.prompt };
      }

      return {
        type: "client_action",
        name: action.event.name,
        payload: isRecord(action.event.context) ? (action.event.context as JsonObject) : undefined,
      };
    }

    if (isRecord(action.functionCall) && typeof action.functionCall.call === "string") {
      return {
        type: "client_action",
        name: action.functionCall.call,
        payload: isRecord(action.functionCall.args)
          ? (action.functionCall.args as JsonObject)
          : undefined,
      };
    }

    if (typeof action["@call"] === "string") {
      return {
        type: "client_action",
        name: action["@call"],
        payload: isRecord(action.args) ? (action.args as JsonObject) : undefined,
      };
    }
  }

  return { type: "client_action", name: "action" };
}

function toA2UIAction(action: ComposedUIAction): A2UIAction {
  switch (action.type) {
    case "send_message":
      return { event: { name: "send_message", context: { prompt: action.prompt } } };
    case "submit_form": {
      const event: { name: string; context?: JsonObject } = { name: "submit" };

      if (action.formId !== undefined) {
        event.context = { formId: action.formId };
      }

      return { event };
    }
    case "client_action": {
      const callAction: { "@call": string; args?: JsonObject } = { "@call": action.name };

      if (action.payload !== undefined) {
        callAction.args = action.payload;
      }

      return callAction;
    }
  }
}

function readChildrenArray(component: A2UIComponent): string[] {
  if (Array.isArray(component.children)) {
    return component.children.filter((id): id is string => typeof id === "string");
  }

  if (typeof component.child === "string") {
    return [component.child];
  }

  return [];
}

function readBindPath(value: unknown): string | undefined {
  if (isRecord(value)) {
    if (typeof value["@path"] === "string") return value["@path"];

    if (typeof value.path === "string") return value.path;
  }

  return undefined;
}

function readTextVariant(hint: unknown): "body" | "heading" | "muted" {
  if (hint === "h1" || hint === "h2" || hint === "h3" || hint === "heading") {
    return "heading";
  }

  if (hint === "caption" || hint === "muted") {
    return "muted";
  }

  return "body";
}

function readButtonVariant(
  variant: unknown,
  primary: unknown,
): "primary" | "secondary" | "ghost" | "danger" {
  if (
    variant === "primary" ||
    variant === "secondary" ||
    variant === "ghost" ||
    variant === "danger"
  ) {
    return variant;
  }

  return primary === true ? "primary" : "secondary";
}

function readInputType(variant: unknown): "text" | "email" | "number" | "textarea" {
  if (variant === "longText") return "textarea";

  if (variant === "number") return "number";

  if (variant === "email") return "email";

  return "text";
}

function readA2UITabs(component: A2UIComponent): ComposedTabItem[] {
  let rawTabs: unknown[] = [];

  if (Array.isArray(component.tabs)) {
    rawTabs = component.tabs;
  } else if (Array.isArray(component.tabItems)) {
    rawTabs = component.tabItems;
  }

  const tabs: ComposedTabItem[] = [];
  for (let idx = 0; idx < rawTabs.length; idx += 1) {
    const item = rawTabs[idx];

    if (!isRecord(item)) continue;

    let childId = "";

    if (typeof item.child === "string") {
      childId = item.child;
    } else if (typeof item.childId === "string") {
      childId = item.childId;
    }

    if (childId.length === 0) continue;

    let label = `Tab ${idx + 1}`;

    if (typeof item.title === "string") {
      label = item.title;
    } else if (typeof item.label === "string") {
      label = item.label;
    }

    tabs.push({
      id: typeof item.id === "string" ? item.id : `tab-${idx}`,
      label,
      childId,
    });
  }

  return tabs;
}

function readListTemplate(component: A2UIComponent): Record<string, unknown> | undefined {
  if (isRecord(component.children) && isRecord(component.children.template)) {
    return component.children.template;
  }

  if (isRecord(component.template)) {
    return component.template;
  }

  return undefined;
}

function readChoiceOptions(rawOptions: unknown): { label: string; value: string }[] {
  if (!Array.isArray(rawOptions)) return [];

  const options: { label: string; value: string }[] = [];
  for (const opt of rawOptions) {
    if (!isRecord(opt)) continue;

    options.push({
      label: typeof opt.label === "string" ? opt.label : String(opt.value ?? ""),
      value: typeof opt.value === "string" ? opt.value : String(opt.label ?? ""),
    });
  }

  return options;
}

/** Converts A2UI v1.0 component definitions into Anvia composed UI nodes. */
export function a2uiComponentsToComposedNodes(
  components: readonly A2UIComponent[],
): UISurfaceNode[] {
  return components.map((component): UISurfaceNode => {
    switch (component.component) {
      case "Column": {
        const node: ComposedStackNode = {
          id: component.id,
          kind: "stack",
          direction: "vertical",
          childIds: readChildrenArray(component),
        };
        return node;
      }
      case "Row": {
        const node: ComposedStackNode = {
          id: component.id,
          kind: "stack",
          direction: "horizontal",
          childIds: readChildrenArray(component),
        };
        return node;
      }
      case "Card": {
        const node: ComposedCardNode = {
          id: component.id,
          kind: "card",
          title: component.title !== undefined ? fromA2UIValue<string>(component.title) : undefined,
          subtitle:
            component.subtitle !== undefined
              ? fromA2UIValue<string>(component.subtitle)
              : undefined,
          childIds: readChildrenArray(component),
        };
        return node;
      }
      case "Text": {
        const node: ComposedTextNode = {
          id: component.id,
          kind: "text",
          text: fromA2UIValue<string>(component.text ?? ""),
          variant: readTextVariant(component.variant ?? component.usageHint),
        };
        return node;
      }
      case "Divider": {
        const node: ComposedDividerNode = {
          id: component.id,
          kind: "divider",
          label: typeof component.label === "string" ? component.label : undefined,
        };
        return node;
      }
      case "Tabs": {
        const node: ComposedTabsNode = {
          id: component.id,
          kind: "tabs",
          tabs: readA2UITabs(component),
        };
        return node;
      }
      case "List": {
        const template = readListTemplate(component);
        let itemsPath = "/items";

        if (template && typeof template.path === "string") {
          itemsPath = template.path;
        } else if (template && typeof template.dataBinding === "string") {
          itemsPath = template.dataBinding;
        } else if (typeof component.itemsPath === "string") {
          itemsPath = component.itemsPath;
        }

        let itemTemplateId = "";

        if (template && typeof template.componentId === "string") {
          itemTemplateId = template.componentId;
        } else if (typeof component.itemTemplateId === "string") {
          itemTemplateId = component.itemTemplateId;
        }

        const node: ComposedListNode = {
          id: component.id,
          kind: "list",
          itemsPath,
          itemTemplateId,
        };
        return node;
      }
      case "Button": {
        const node: ComposedButtonNode = {
          id: component.id,
          kind: "button",
          label: fromA2UIValue<string>(component.label ?? component.text ?? "Submit"),
          variant: readButtonVariant(component.variant, component.primary),
          action: fromA2UIAction(component.action),
        };
        return node;
      }
      case "TextField": {
        const bindPath = readBindPath(component.value) ?? readBindPath(component.text);
        const node: ComposedInputNode = {
          id: component.id,
          kind: "input",
          name: typeof component.name === "string" ? component.name : component.id,
          label: typeof component.label === "string" ? component.label : undefined,
          inputType: readInputType(component.variant),
          placeholder:
            typeof component.placeholder === "string" ? component.placeholder : undefined,
          defaultValue: typeof component.value === "string" ? component.value : undefined,
          bindPath,
          checks: fromA2UIChecks(component.checks),
        };
        return node;
      }
      case "ChoicePicker":
      case "Select": {
        const bindPath = readBindPath(component.value);
        const node: ComposedSelectNode = {
          id: component.id,
          kind: "select",
          name: typeof component.name === "string" ? component.name : component.id,
          label: typeof component.label === "string" ? component.label : undefined,
          options: readChoiceOptions(component.options),
          defaultValue: typeof component.value === "string" ? component.value : undefined,
          bindPath,
          checks: fromA2UIChecks(component.checks),
        };
        return node;
      }
      case "CheckBox": {
        const bindPath = readBindPath(component.value);
        const node: ComposedCheckboxNode = {
          id: component.id,
          kind: "checkbox",
          name: typeof component.name === "string" ? component.name : component.id,
          label: typeof component.label === "string" ? component.label : component.id,
          defaultChecked: typeof component.value === "boolean" ? component.value : undefined,
          bindPath,
          checks: fromA2UIChecks(component.checks),
        };
        return node;
      }
      default: {
        const { id, component: kind, ...rest } = component;
        const props: Record<string, unknown> = {};
        for (const [key, entry] of Object.entries(rest)) {
          props[key] = fromA2UIValue(entry);
        }
        return { id, kind, props };
      }
    }
  });
}

function toA2UITextVariant(variant: "body" | "heading" | "muted"): string {
  if (variant === "heading") return "h2";

  if (variant === "muted") return "caption";

  return "body";
}

function toA2UIInputVariant(
  inputType: "text" | "email" | "number" | "textarea",
): string | undefined {
  if (inputType === "textarea") return "longText";

  if (inputType === "number") return "number";

  if (inputType === "email") return "email";

  return undefined;
}

/** Converts Anvia composed UI nodes into A2UI v1.0 component definitions. */
export function composedNodesToA2UIComponents(nodes: readonly UISurfaceNode[]): A2UIComponent[] {
  return nodes.map((node): A2UIComponent => {
    switch (node.kind) {
      case "stack": {
        const stack = node as ComposedStackNode;
        return {
          id: stack.id,
          component: stack.direction === "horizontal" ? "Row" : "Column",
          children: [...stack.childIds],
        };
      }
      case "card": {
        const card = node as ComposedCardNode;
        const result: A2UIComponent = {
          id: card.id,
          component: "Card",
          children: [...card.childIds],
        };

        if (card.title !== undefined) result.title = toA2UIValue(card.title);

        if (card.subtitle !== undefined) result.subtitle = toA2UIValue(card.subtitle);

        return result;
      }
      case "text": {
        const text = node as ComposedTextNode;
        const result: A2UIComponent = {
          id: text.id,
          component: "Text",
          text: toA2UIValue(text.text),
        };

        if (text.variant !== undefined) {
          result.variant = toA2UITextVariant(text.variant);
        }

        return result;
      }
      case "divider": {
        const divider = node as ComposedDividerNode;
        const result: A2UIComponent = {
          id: divider.id,
          component: "Divider",
        };

        if (divider.label !== undefined) result.label = divider.label;

        return result;
      }
      case "tabs": {
        const tabs = node as ComposedTabsNode;
        return {
          id: tabs.id,
          component: "Tabs",
          tabs: tabs.tabs.map((tab) => ({ id: tab.id, title: tab.label, child: tab.childId })),
        };
      }
      case "list": {
        const list = node as ComposedListNode;
        return {
          id: list.id,
          component: "List",
          children: { template: { path: list.itemsPath, componentId: list.itemTemplateId } },
        };
      }
      case "button": {
        const button = node as ComposedButtonNode;
        const result: A2UIComponent = {
          id: button.id,
          component: "Button",
          label: toA2UIValue(button.label),
          action: toA2UIAction(button.action),
        };

        if (button.variant !== undefined) result.variant = button.variant;

        return result;
      }
      case "input": {
        const input = node as ComposedInputNode;
        const checks = toA2UIChecks(input.checks);
        const result: A2UIComponent = {
          id: input.id,
          component: "TextField",
          name: input.name,
        };

        if (input.label !== undefined) result.label = input.label;

        if (input.inputType !== undefined) {
          const variant = toA2UIInputVariant(input.inputType);

          if (variant !== undefined) result.variant = variant;
        }

        if (input.bindPath !== undefined) {
          result.value = { "@path": input.bindPath };
        } else if (input.defaultValue !== undefined) {
          result.value = input.defaultValue;
        }

        if (checks !== undefined) result.checks = checks;

        return result;
      }
      case "select": {
        const select = node as ComposedSelectNode;
        const checks = toA2UIChecks(select.checks);
        const result: A2UIComponent = {
          id: select.id,
          component: "ChoicePicker",
          name: select.name,
          options: select.options.map((opt) => ({ label: opt.label, value: opt.value })),
        };

        if (select.label !== undefined) result.label = select.label;

        if (select.bindPath !== undefined) {
          result.value = { "@path": select.bindPath };
        } else if (select.defaultValue !== undefined) {
          result.value = select.defaultValue;
        }

        if (checks !== undefined) result.checks = checks;

        return result;
      }
      case "checkbox": {
        const checkbox = node as ComposedCheckboxNode;
        const checks = toA2UIChecks(checkbox.checks);
        const result: A2UIComponent = {
          id: checkbox.id,
          component: "CheckBox",
          name: checkbox.name,
          label: checkbox.label,
        };

        if (checkbox.bindPath !== undefined) {
          result.value = { "@path": checkbox.bindPath };
        } else if (checkbox.defaultChecked !== undefined) {
          result.value = checkbox.defaultChecked;
        }

        if (checks !== undefined) result.checks = checks;

        return result;
      }
      default: {
        const record = node as { id: string; kind: string; props?: unknown; [k: string]: unknown };
        const props = isRecord(record.props) ? record.props : {};
        const converted: Record<string, unknown> = {};
        for (const [key, entry] of Object.entries(props)) {
          converted[key] = toA2UIValue(entry);
        }
        return {
          id: record.id,
          component: record.kind,
          ...converted,
        };
      }
    }
  });
}

/** Converts A2UI v1.0 wire messages into Anvia surface lifecycle events. */
export function a2uiToAnviaSurfaceEvents(messages: readonly A2UIMessage[]): UISurfaceEvent[] {
  const events: UISurfaceEvent[] = [];

  for (const message of messages) {
    if ("createSurface" in message) {
      const { surfaceId, catalogId, rootId, components, dataModel } = message.createSurface;
      const nodes = components ? a2uiComponentsToComposedNodes(components) : [];
      events.push({
        op: "create",
        surfaceId,
        rootId: rootId ?? nodes[0]?.id ?? "root",
        nodes,
        data: dataModel,
        catalogId,
      });
      continue;
    }

    if ("updateComponents" in message) {
      const { surfaceId, rootId, components } = message.updateComponents;
      events.push({
        op: "update_components",
        surfaceId,
        rootId,
        nodes: a2uiComponentsToComposedNodes(components),
      });
      continue;
    }

    if ("updateDataModel" in message) {
      const { surfaceId, path, value } = message.updateDataModel;
      events.push({
        op: "update_data",
        surfaceId,
        path,
        value,
      });
      continue;
    }

    if ("deleteSurface" in message) {
      events.push({
        op: "delete",
        surfaceId: message.deleteSurface.surfaceId,
      });
    }
  }

  return events;
}

/** Converts an Anvia surface snapshot into A2UI v1.0 wire messages. */
export function anviaSurfaceToA2UIMessages(surface: UISurfaceState): A2UIMessage[] {
  const createSurface: A2UICreateSurfaceMessage["createSurface"] = {
    surfaceId: surface.surfaceId,
    rootId: surface.rootId,
    components: composedNodesToA2UIComponents(surface.nodes),
  };

  if (surface.catalogId !== undefined) {
    createSurface.catalogId = surface.catalogId;
  }

  if (Object.keys(surface.data).length > 0) {
    createSurface.dataModel = surface.data;
  }

  return [{ createSurface }];
}

/** Applies a sequence of A2UI v1.0 messages directly to an Anvia surface state map. */
export function applyA2UIMessages(
  surfaces: ReadonlyMap<string, UISurfaceState>,
  messages: readonly A2UIMessage[],
): Map<string, UISurfaceState> {
  return applyUISurfaceEvents(surfaces, a2uiToAnviaSurfaceEvents(messages));
}

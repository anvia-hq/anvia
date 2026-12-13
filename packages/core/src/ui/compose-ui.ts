import { z } from "zod";
import type { JsonObject, JsonValue } from "../completion/types";
import type { ZodSchema } from "../schema/zod-schema";
import type { ToolExample } from "../tool/create-tool";
import type { Tool } from "../tool/tool";
import {
  createUITool,
  type CreateDataUIToolOptions,
  type CreateDisplayUIToolOptions,
} from "./create-ui-tool";
import type { ComposedDynamicValue, ComposedUIFieldCheck } from "./data-binding";
import { defineUITool, type UIToolDefinition } from "./define-ui-tool";

export const DEFAULT_COMPOSE_UI_MAX_DEPTH = 6;
export const DEFAULT_COMPOSE_UI_MAX_NODES = 40;

const RESERVED_LAYOUT_KINDS = new Set([
  "stack",
  "grid",
  "card",
  "text",
  "metric",
  "badge",
  "divider",
  "tabs",
  "list",
  "button",
  "input",
  "select",
  "checkbox",
]);

export type ComposedLayoutGap = "sm" | "md" | "lg";

export type ComposedUIAction =
  | { type: "send_message"; prompt: string }
  | { type: "client_action"; name: string; payload?: JsonObject | undefined }
  | { type: "submit_form"; formId?: string | undefined };

export type ComposedStackNode = {
  id: string;
  kind: "stack";
  direction?: "vertical" | "horizontal" | undefined;
  gap?: ComposedLayoutGap | undefined;
  childIds: string[];
};

export type ComposedGridNode = {
  id: string;
  kind: "grid";
  columns?: 1 | 2 | 3 | 4 | undefined;
  gap?: ComposedLayoutGap | undefined;
  childIds: string[];
};

export type ComposedCardNode = {
  id: string;
  kind: "card";
  title?: ComposedDynamicValue<string> | undefined;
  subtitle?: ComposedDynamicValue<string> | undefined;
  childIds: string[];
};

export type ComposedTextNode = {
  id: string;
  kind: "text";
  text: ComposedDynamicValue<string>;
  variant?: "body" | "heading" | "muted" | undefined;
};

export type ComposedMetricNode = {
  id: string;
  kind: "metric";
  label: ComposedDynamicValue<string>;
  value: ComposedDynamicValue<string | number>;
  change?: ComposedDynamicValue<string> | undefined;
  trend?: "up" | "down" | "neutral" | undefined;
};

export type ComposedBadgeNode = {
  id: string;
  kind: "badge";
  text: ComposedDynamicValue<string>;
  tone?: "neutral" | "info" | "success" | "warning" | "danger" | undefined;
};

export type ComposedDividerNode = {
  id: string;
  kind: "divider";
  label?: string | undefined;
};

export type ComposedTabItem = {
  id: string;
  label: string;
  childId: string;
};

export type ComposedTabsNode = {
  id: string;
  kind: "tabs";
  defaultTabId?: string | undefined;
  tabs: ComposedTabItem[];
};

export type ComposedListNode = {
  id: string;
  kind: "list";
  itemsPath: string;
  itemTemplateId: string;
  emptyText?: string | undefined;
  gap?: ComposedLayoutGap | undefined;
};

export type ComposedButtonNode = {
  id: string;
  kind: "button";
  label: ComposedDynamicValue<string>;
  variant?: "primary" | "secondary" | "ghost" | "danger" | undefined;
  action: ComposedUIAction;
};

export type ComposedInputNode = {
  id: string;
  kind: "input";
  name: string;
  label?: string | undefined;
  inputType?: "text" | "email" | "number" | "textarea" | "password" | undefined;
  placeholder?: string | undefined;
  defaultValue?: string | undefined;
  bindPath?: string | undefined;
  checks?: ComposedUIFieldCheck[] | undefined;
};

export type ComposedSelectOption = {
  label: string;
  value: string;
};

export type ComposedSelectNode = {
  id: string;
  kind: "select";
  name: string;
  label?: string | undefined;
  options: ComposedSelectOption[];
  defaultValue?: string | undefined;
  bindPath?: string | undefined;
  checks?: ComposedUIFieldCheck[] | undefined;
};

export type ComposedCheckboxNode = {
  id: string;
  kind: "checkbox";
  name: string;
  label: string;
  defaultChecked?: boolean | undefined;
  bindPath?: string | undefined;
  checks?: ComposedUIFieldCheck[] | undefined;
};

export type ComposedLayoutNode =
  | ComposedStackNode
  | ComposedGridNode
  | ComposedCardNode
  | ComposedTextNode
  | ComposedMetricNode
  | ComposedBadgeNode
  | ComposedDividerNode
  | ComposedTabsNode
  | ComposedListNode
  | ComposedButtonNode
  | ComposedInputNode
  | ComposedSelectNode
  | ComposedCheckboxNode;

export type ComposedComponentNode<Name extends string = string, Props = unknown> = {
  id: string;
  kind: Name;
  props: ComposedDynamicValue<Props>;
};

export type ComposedUIToolComponent<
  Name extends string = string,
  InputSchema extends ZodSchema = ZodSchema,
> = Readonly<{
  name: Name;
  inputSchema: InputSchema;
}>;

export type ComposedUINode<
  Components extends readonly ComposedUIToolComponent[] = readonly ComposedUIToolComponent[],
> =
  | ComposedLayoutNode
  | {
      [Index in keyof Components]: Components[Index] extends ComposedUIToolComponent<
        infer Name,
        infer InputSchema
      >
        ? ComposedComponentNode<Name, z.output<InputSchema>>
        : never;
    }[number];

export type ComposedUIInput<
  Components extends readonly ComposedUIToolComponent[] = readonly ComposedUIToolComponent[],
> = {
  rootId: string;
  data?: JsonObject | undefined;
  nodes: ComposedUINode<Components>[];
};

export type ValidateComposedUIOptions = {
  maxDepth?: number | undefined;
  maxNodes?: number | undefined;
};

export type DefineComposeUIToolOptions<
  Name extends string = "compose_ui",
  Components extends readonly ComposedUIToolComponent[] = readonly ComposedUIToolComponent[],
  OutputSchema extends ZodSchema | undefined = undefined,
> = {
  name?: Name | undefined;
  description?: string | undefined;
  components?: Components | undefined;
  outputSchema?: OutputSchema;
  /** Worked examples shown with the tool definition. Set `false` to omit the built-in example. */
  examples?: readonly ToolExample<z.ZodType<ComposedUIInput<Components>>>[] | false | undefined;
  maxDepth?: number | undefined;
  maxNodes?: number | undefined;
};

type ValidatableTreeNode = {
  id: string;
  childIds?: readonly string[] | undefined;
  defaultTabId?: string | undefined;
  tabs?: readonly { id?: string | undefined; childId: string }[] | undefined;
  itemTemplateId?: string | undefined;
};

function getNodeChildIds(node: ValidatableTreeNode): readonly string[] {
  if (node.childIds !== undefined) return node.childIds;

  if (node.tabs !== undefined) return node.tabs.map((tab) => tab.childId);

  if (node.itemTemplateId !== undefined) return [node.itemTemplateId];

  return [];
}

/**
 * Validates a flat ID-referenced composed UI tree for duplicate IDs, missing targets,
 * cycles, node-count cap, and depth cap. Returns an error message or `undefined` when valid.
 */
export function validateComposedUITree(
  input: {
    rootId: string;
    nodes: readonly ValidatableTreeNode[];
  },
  options: ValidateComposedUIOptions = {},
): string | undefined {
  const maxDepth = options.maxDepth ?? DEFAULT_COMPOSE_UI_MAX_DEPTH;
  const maxNodes = options.maxNodes ?? DEFAULT_COMPOSE_UI_MAX_NODES;

  if (input.nodes.length === 0) {
    return "Composed UI tree must contain at least one node.";
  }

  if (input.nodes.length > maxNodes) {
    return `Composed UI tree exceeds maximum node count (${input.nodes.length} > ${maxNodes}).`;
  }

  const byId = new Map<string, ValidatableTreeNode>();
  for (const node of input.nodes) {
    if (byId.has(node.id)) {
      return `Duplicate composed UI node id "${node.id}".`;
    }

    byId.set(node.id, node);
  }

  if (!byId.has(input.rootId)) {
    return `Composed UI rootId "${input.rootId}" does not match any node.`;
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();

  const walk = (nodeId: string, depth: number): string | undefined => {
    if (depth > maxDepth) {
      return `Composed UI tree exceeds maximum depth (${depth} > ${maxDepth}).`;
    }

    if (visiting.has(nodeId)) {
      return `Composed UI tree contains a cycle at node "${nodeId}".`;
    }

    const node = byId.get(nodeId);

    if (node === undefined) {
      return `Composed UI node "${nodeId}" does not exist.`;
    }

    if (visited.has(nodeId)) {
      return `Composed UI node "${nodeId}" is referenced multiple times.`;
    }

    if (node.tabs !== undefined) {
      const tabIds = new Set<string>();
      for (const tab of node.tabs) {
        if (tab.id !== undefined) {
          if (tabIds.has(tab.id)) {
            return `Duplicate tab id "${tab.id}" in tabs node "${nodeId}".`;
          }

          tabIds.add(tab.id);
        }
      }

      if (node.defaultTabId !== undefined && !tabIds.has(node.defaultTabId)) {
        return `Tabs node "${nodeId}" defaultTabId "${node.defaultTabId}" does not match any tab.`;
      }
    }

    visiting.add(nodeId);
    for (const childId of getNodeChildIds(node)) {
      const error = walk(childId, depth + 1);

      if (error !== undefined) return error;
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
    return undefined;
  };

  return walk(input.rootId, 1);
}

function createBuiltInNodeSchemas() {
  const dataPathBindingSchema = z.object({ $path: z.string().min(1) });
  const toolRefBindingSchema = z.object({
    $refToolCallId: z.string().min(1),
    path: z.string().optional(),
  });
  const dynamicBindingSchema = z.union([dataPathBindingSchema, toolRefBindingSchema]);
  const dynamicStringSchema = z.union([z.string(), dynamicBindingSchema]);
  const dynamicStringOrNumberSchema = z.union([z.string(), z.number(), dynamicBindingSchema]);
  const gapSchema = z.enum(["sm", "md", "lg"]);

  const fieldCheckSchema = z.discriminatedUnion("rule", [
    z.object({ rule: z.literal("required"), message: z.string().optional() }),
    z.object({
      rule: z.literal("minLength"),
      value: z.number().int().min(0),
      message: z.string().optional(),
    }),
    z.object({
      rule: z.literal("maxLength"),
      value: z.number().int().min(0),
      message: z.string().optional(),
    }),
    z.object({ rule: z.literal("min"), value: z.number(), message: z.string().optional() }),
    z.object({ rule: z.literal("max"), value: z.number(), message: z.string().optional() }),
    z.object({
      rule: z.literal("pattern"),
      value: z.string().min(1),
      message: z.string().optional(),
    }),
    z.object({ rule: z.literal("email"), message: z.string().optional() }),
  ]);

  const actionSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("send_message"), prompt: z.string().min(1) }),
    z.object({
      type: z.literal("client_action"),
      name: z.string().min(1),
      payload: z.record(z.string(), z.unknown()).optional(),
    }),
    z.object({ type: z.literal("submit_form"), formId: z.string().optional() }),
  ]);

  const stackNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("stack"),
    direction: z.enum(["vertical", "horizontal"]).optional(),
    gap: gapSchema.optional(),
    childIds: z.array(z.string().min(1)),
  });

  const gridNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("grid"),
    columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
    gap: gapSchema.optional(),
    childIds: z.array(z.string().min(1)),
  });

  const cardNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("card"),
    title: dynamicStringSchema.optional(),
    subtitle: dynamicStringSchema.optional(),
    childIds: z.array(z.string().min(1)),
  });

  const textNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("text"),
    text: dynamicStringSchema,
    variant: z.enum(["body", "heading", "muted"]).optional(),
  });

  const metricNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("metric"),
    label: dynamicStringSchema,
    value: dynamicStringOrNumberSchema,
    change: dynamicStringSchema.optional(),
    trend: z.enum(["up", "down", "neutral"]).optional(),
  });

  const badgeNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("badge"),
    text: dynamicStringSchema,
    tone: z.enum(["neutral", "info", "success", "warning", "danger"]).optional(),
  });

  const dividerNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("divider"),
    label: z.string().min(1).optional(),
  });

  const tabsNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("tabs"),
    defaultTabId: z.string().min(1).optional(),
    tabs: z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          childId: z.string().min(1),
        }),
      )
      .min(1),
  });

  const listNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("list"),
    itemsPath: z.string().min(1),
    itemTemplateId: z.string().min(1),
    emptyText: z.string().optional(),
    gap: gapSchema.optional(),
  });

  const buttonNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("button"),
    label: dynamicStringSchema,
    variant: z.enum(["primary", "secondary", "ghost", "danger"]).optional(),
    action: actionSchema,
  });

  const inputNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("input"),
    name: z.string().min(1),
    label: z.string().optional(),
    inputType: z.enum(["text", "email", "number", "textarea", "password"]).optional(),
    placeholder: z.string().optional(),
    defaultValue: z.string().optional(),
    bindPath: z.string().optional(),
    checks: z.array(fieldCheckSchema).optional(),
  });

  const selectNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("select"),
    name: z.string().min(1),
    label: z.string().optional(),
    options: z.array(z.object({ label: z.string().min(1), value: z.string() })).min(1),
    defaultValue: z.string().optional(),
    bindPath: z.string().optional(),
    checks: z.array(fieldCheckSchema).optional(),
  });

  const checkboxNodeSchema = z.object({
    id: z.string().min(1),
    kind: z.literal("checkbox"),
    name: z.string().min(1),
    label: z.string().min(1),
    defaultChecked: z.boolean().optional(),
    bindPath: z.string().optional(),
    checks: z.array(fieldCheckSchema).optional(),
  });

  return {
    dynamicBindingSchema,
    builtInSchemas: [
      stackNodeSchema,
      gridNodeSchema,
      cardNodeSchema,
      textNodeSchema,
      metricNodeSchema,
      badgeNodeSchema,
      dividerNodeSchema,
      tabsNodeSchema,
      listNodeSchema,
      buttonNodeSchema,
      inputNodeSchema,
      selectNodeSchema,
      checkboxNodeSchema,
    ] as const,
  };
}

/**
 * Declares a `compose_ui` tool using flat ID-referenced layout, interactive, data-bound,
 * and component nodes with cycle, depth, and node-count validation.
 */
export function defineComposeUITool<
  const Name extends string = "compose_ui",
  const Components extends readonly ComposedUIToolComponent[] = readonly [],
  OutputSchema extends ZodSchema | undefined = undefined,
>(
  options: DefineComposeUIToolOptions<Name, Components, OutputSchema> = {},
): UIToolDefinition<Name, z.ZodType<ComposedUIInput<Components>>, OutputSchema> {
  const name = (options.name ?? "compose_ui") as Name;
  const maxDepth = options.maxDepth ?? DEFAULT_COMPOSE_UI_MAX_DEPTH;
  const maxNodes = options.maxNodes ?? DEFAULT_COMPOSE_UI_MAX_NODES;
  const components = options.components ?? ([] as unknown as Components);
  const { dynamicBindingSchema, builtInSchemas } = createBuiltInNodeSchemas();

  const seenNames = new Set<string>();
  const componentSchemas = components.map((component) => {
    if (RESERVED_LAYOUT_KINDS.has(component.name)) {
      throw new TypeError(
        `Composed UI component name "${component.name}" conflicts with a layout primitive.`,
      );
    }

    if (seenNames.has(component.name)) {
      throw new TypeError(`Duplicate composed UI component "${component.name}".`);
    }

    seenNames.add(component.name);
    return z.object({
      id: z.string().min(1),
      kind: z.literal(component.name),
      props: z.union([component.inputSchema, dynamicBindingSchema]),
    });
  });

  const nodeSchema = z.discriminatedUnion("kind", [...builtInSchemas, ...componentSchemas]);

  const inputSchema = z
    .object({
      rootId: z.string().min(1),
      data: z.record(z.string(), z.unknown()).optional(),
      nodes: z.array(nodeSchema).min(1).max(maxNodes),
    })
    .superRefine((value, ctx) => {
      const error = validateComposedUITree(
        value as { rootId: string; nodes: ValidatableTreeNode[] },
        {
          maxDepth,
          maxNodes,
        },
      );

      if (error !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: error,
        });
      }
    }) as unknown as z.ZodType<ComposedUIInput<Components>>;

  const description =
    options.description ??
    `Compose a multi-widget UI layout from flat ID-referenced nodes (maxDepth=${maxDepth}, maxNodes=${maxNodes}). Use { "$path": "/key" } to bind fields from data and { "$refToolCallId": "<id>", "path": "/..." } to reference prior tool outputs without repeating rows.`;

  let examples: readonly ToolExample<z.ZodType<ComposedUIInput<Components>>>[] | undefined;

  if (options.examples === false) {
    examples = undefined;
  } else if (options.examples !== undefined) {
    examples = options.examples;
  } else if (maxDepth >= 2 && maxNodes >= 4) {
    examples = [
      {
        input: {
          rootId: "root",
          data: { revenue: "$1.2M" },
          nodes: [
            { id: "root", kind: "card", title: "Summary", childIds: ["m1", "b1", "btn1"] },
            {
              id: "m1",
              kind: "metric",
              label: "Revenue",
              value: { $path: "/revenue" },
              trend: "up",
            },
            { id: "b1", kind: "badge", text: "On track", tone: "success" },
            {
              id: "btn1",
              kind: "button",
              label: "Compare Q2",
              variant: "secondary",
              action: { type: "send_message", prompt: "Compare with Q2" },
            },
          ],
        },
        note: "Flat ID-referenced layout with data binding and follow-up action.",
      },
    ];
  }

  if (options.outputSchema === undefined) {
    return defineUITool({
      name,
      description,
      inputSchema,
      examples,
    }) as UIToolDefinition<Name, z.ZodType<ComposedUIInput<Components>>, OutputSchema>;
  }

  return defineUITool({
    name,
    description,
    inputSchema,
    outputSchema: options.outputSchema,
    examples,
  }) as UIToolDefinition<Name, z.ZodType<ComposedUIInput<Components>>, OutputSchema>;
}

/** Builds a runtime `Tool` from a `defineComposeUITool` declaration. */
export function createComposeUITool<
  Name extends string,
  Components extends readonly ComposedUIToolComponent[],
>(
  definition: UIToolDefinition<Name, z.ZodType<ComposedUIInput<Components>>, undefined>,
  options?: CreateDisplayUIToolOptions<z.ZodType<ComposedUIInput<Components>>>,
): Tool<ComposedUIInput<Components>, string>;

export function createComposeUITool<
  Name extends string,
  Components extends readonly ComposedUIToolComponent[],
  OutputSchema extends ZodSchema,
>(
  definition: UIToolDefinition<Name, z.ZodType<ComposedUIInput<Components>>, OutputSchema>,
  options: CreateDataUIToolOptions<z.ZodType<ComposedUIInput<Components>>, OutputSchema>,
): Tool<ComposedUIInput<Components>, z.output<OutputSchema>>;

export function createComposeUITool<
  Name extends string,
  Components extends readonly ComposedUIToolComponent[],
  OutputSchema extends ZodSchema | undefined = undefined,
>(
  definition: UIToolDefinition<Name, z.ZodType<ComposedUIInput<Components>>, OutputSchema>,
  options?:
    | CreateDisplayUIToolOptions<z.ZodType<ComposedUIInput<Components>>>
    | CreateDataUIToolOptions<z.ZodType<ComposedUIInput<Components>>, NonNullable<OutputSchema>>,
): Tool<
  ComposedUIInput<Components>,
  OutputSchema extends ZodSchema ? z.output<OutputSchema> : string
> {
  if (definition.outputSchema === undefined) {
    return createUITool(
      definition as UIToolDefinition<Name, z.ZodType<ComposedUIInput<Components>>, undefined>,
      options as CreateDisplayUIToolOptions<z.ZodType<ComposedUIInput<Components>>> | undefined,
    ) as Tool<
      ComposedUIInput<Components>,
      OutputSchema extends ZodSchema ? z.output<OutputSchema> : string
    >;
  }

  return createUITool(
    definition as UIToolDefinition<
      Name,
      z.ZodType<ComposedUIInput<Components>>,
      NonNullable<OutputSchema>
    >,
    options as CreateDataUIToolOptions<
      z.ZodType<ComposedUIInput<Components>>,
      NonNullable<OutputSchema>
    >,
  ) as Tool<
    ComposedUIInput<Components>,
    OutputSchema extends ZodSchema ? z.output<OutputSchema> : string
  >;
}

export type ComposedFormOutput = Record<string, JsonValue>;

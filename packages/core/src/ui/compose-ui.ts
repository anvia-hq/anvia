import { z } from "zod";
import type { ZodSchema } from "../schema/zod-schema";
import { createUITool, type CreateDisplayUIToolOptions } from "./create-ui-tool";
import { defineUITool, type UIToolDefinition } from "./define-ui-tool";
import type { Tool } from "../tool/tool";

export const DEFAULT_COMPOSE_UI_MAX_DEPTH = 6;
export const DEFAULT_COMPOSE_UI_MAX_NODES = 40;

const RESERVED_LAYOUT_KINDS = new Set(["stack", "grid", "card", "text"]);

export type ComposedLayoutGap = "sm" | "md" | "lg";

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
  title?: string | undefined;
  subtitle?: string | undefined;
  childIds: string[];
};

export type ComposedTextNode = {
  id: string;
  kind: "text";
  text: string;
  variant?: "body" | "heading" | "muted" | undefined;
};

export type ComposedLayoutNode =
  | ComposedStackNode
  | ComposedGridNode
  | ComposedCardNode
  | ComposedTextNode;

export type ComposedComponentNode<Name extends string = string, Props = unknown> = {
  id: string;
  kind: Name;
  props: Props;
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
  nodes: ComposedUINode<Components>[];
};

export type ValidateComposedUIOptions = {
  maxDepth?: number | undefined;
  maxNodes?: number | undefined;
};

export type DefineComposeUIToolOptions<
  Name extends string = "compose_ui",
  Components extends readonly ComposedUIToolComponent[] = readonly ComposedUIToolComponent[],
> = {
  name?: Name | undefined;
  description?: string | undefined;
  components?: Components | undefined;
  maxDepth?: number | undefined;
  maxNodes?: number | undefined;
};

const stackNodeSchema = z.object({
  id: z.string().min(1),
  kind: z.literal("stack"),
  direction: z.enum(["vertical", "horizontal"]).optional(),
  gap: z.enum(["sm", "md", "lg"]).optional(),
  childIds: z.array(z.string().min(1)),
});

const gridNodeSchema = z.object({
  id: z.string().min(1),
  kind: z.literal("grid"),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  gap: z.enum(["sm", "md", "lg"]).optional(),
  childIds: z.array(z.string().min(1)),
});

const cardNodeSchema = z.object({
  id: z.string().min(1),
  kind: z.literal("card"),
  title: z.string().min(1).optional(),
  subtitle: z.string().min(1).optional(),
  childIds: z.array(z.string().min(1)),
});

const textNodeSchema = z.object({
  id: z.string().min(1),
  kind: z.literal("text"),
  text: z.string(),
  variant: z.enum(["body", "heading", "muted"]).optional(),
});

/**
 * Validates a flat ID-referenced composed UI tree for duplicate IDs, missing targets,
 * cycles, node-count cap, and depth cap. Returns an error message or `undefined` when valid.
 */
export function validateComposedUITree(
  input: {
    rootId: string;
    nodes: readonly { id: string; childIds?: readonly string[] | undefined }[];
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

  const byId = new Map<string, { id: string; childIds?: readonly string[] | undefined }>();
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

    visiting.add(nodeId);
    for (const childId of node.childIds ?? []) {
      const error = walk(childId, depth + 1);

      if (error !== undefined) return error;
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
    return undefined;
  };

  return walk(input.rootId, 1);
}

/**
 * Declares a `compose_ui` tool using flat ID-referenced layout and component nodes
 * with cycle, depth, and node-count validation.
 */
export function defineComposeUITool<
  const Name extends string = "compose_ui",
  const Components extends readonly ComposedUIToolComponent[] = readonly [],
>(
  options: DefineComposeUIToolOptions<Name, Components> = {},
): UIToolDefinition<Name, z.ZodType<ComposedUIInput<Components>>, undefined> {
  const name = (options.name ?? "compose_ui") as Name;
  const maxDepth = options.maxDepth ?? DEFAULT_COMPOSE_UI_MAX_DEPTH;
  const maxNodes = options.maxNodes ?? DEFAULT_COMPOSE_UI_MAX_NODES;
  const components = options.components ?? ([] as unknown as Components);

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
      props: component.inputSchema,
    });
  });

  const nodeSchema = z.discriminatedUnion("kind", [
    stackNodeSchema,
    gridNodeSchema,
    cardNodeSchema,
    textNodeSchema,
    ...componentSchemas,
  ]);

  const inputSchema = z
    .object({
      rootId: z.string().min(1),
      nodes: z.array(nodeSchema).min(1).max(maxNodes),
    })
    .superRefine((value, ctx) => {
      const error = validateComposedUITree(value, { maxDepth, maxNodes });

      if (error !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: error,
        });
      }
    }) as unknown as z.ZodType<ComposedUIInput<Components>>;

  const description =
    options.description ??
    `Compose a multi-widget UI layout from flat ID-referenced nodes (maxDepth=${maxDepth}, maxNodes=${maxNodes}).`;

  return defineUITool({
    name,
    description,
    inputSchema,
  });
}

/** Builds a runtime `Tool` from a `defineComposeUITool` declaration. */
export function createComposeUITool<
  Name extends string,
  Components extends readonly ComposedUIToolComponent[],
>(
  definition: UIToolDefinition<Name, z.ZodType<ComposedUIInput<Components>>, undefined>,
  options?: CreateDisplayUIToolOptions<z.ZodType<ComposedUIInput<Components>>>,
): Tool<ComposedUIInput<Components>, string> {
  return createUITool(definition, options);
}

import type { UIToolMessagePart } from "@anvia/client";
import type { CSSProperties, ReactNode } from "react";
import type {
  ToolUIRenderFn,
  UIToolDeclaration,
  UIToolSchema,
  UIToolSchemaOutput,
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
      title?: string | undefined;
      subtitle?: string | undefined;
      childIds: readonly string[];
    }
  | {
      id: string;
      kind: "text";
      text: string;
      variant?: "body" | "heading" | "muted" | undefined;
    }
  | {
      id: string;
      kind: string;
      props: unknown;
    };

export type ComposedRenderTreeInput = {
  rootId: string;
  nodes: readonly ComposedRenderNode[];
};

export type ComposedComponentRendererMap<Components extends readonly UIToolDeclaration[]> = {
  [Name in Components[number]["name"]]: (
    props: UIToolSchemaOutput<Extract<Components[number], { name: Name }>["inputSchema"]>,
  ) => ReactNode;
};

export type ComposedUITreeProps = {
  tree: ComposedRenderTreeInput;
  components: Record<string, (props: unknown) => ReactNode>;
  maxDepth?: number | undefined;
};

const DEFAULT_MAX_DEPTH = 6;

export function ComposedUITree({
  tree,
  components,
  maxDepth = DEFAULT_MAX_DEPTH,
}: ComposedUITreeProps) {
  const byId = new Map<string, ComposedRenderNode>();
  for (const node of tree.nodes) {
    byId.set(node.id, node);
  }

  const renderNode = (nodeId: string, depth: number, trail: Set<string>): ReactNode => {
    if (depth > maxDepth || trail.has(nodeId)) {
      return null;
    }

    const node = byId.get(nodeId);

    if (node === undefined) {
      return null;
    }

    const nextTrail = new Set(trail);
    nextTrail.add(nodeId);

    if (!("props" in node)) {
      if (node.kind === "stack") {
        return (
          <UIStack direction={node.direction} gap={node.gap} key={node.id}>
            {node.childIds.map((childId) => renderNode(childId, depth + 1, nextTrail))}
          </UIStack>
        );
      }

      if (node.kind === "grid") {
        return (
          <UIGrid columns={node.columns} gap={node.gap} key={node.id}>
            {node.childIds.map((childId) => renderNode(childId, depth + 1, nextTrail))}
          </UIGrid>
        );
      }

      if (node.kind === "card") {
        return (
          <UICard key={node.id} subtitle={node.subtitle} title={node.title}>
            {node.childIds.map((childId) => renderNode(childId, depth + 1, nextTrail))}
          </UICard>
        );
      }

      if (node.kind === "text") {
        return <UIText key={node.id} text={node.text} variant={node.variant} />;
      }
    }

    const renderComponent = Object.hasOwn(components, node.kind)
      ? components[node.kind]
      : undefined;

    if (typeof renderComponent !== "function") {
      return null;
    }

    return (
      <div data-ui-component={node.kind} key={node.id}>
        {renderComponent((node as { props: unknown }).props)}
      </div>
    );
  };

  return <>{renderNode(tree.rootId, 1, new Set())}</>;
}

export type CreateComposedUIRendererOptions = {
  loading?: (() => ReactNode) | undefined;
  error?: ((message: string) => ReactNode) | undefined;
  maxDepth?: number | undefined;
};

/**
 * Builds a `MessagePrimitive.Tool` render function for a `compose_ui` tool declaration,
 * rendering flat ID-referenced layout and component nodes through `ComposedUITree`.
 */
export function createComposedUIRenderer<const Components extends readonly UIToolDeclaration[]>(
  declaration: UIToolDeclaration<string, UIToolSchema<ComposedRenderTreeInput>, undefined>,
  components: Components,
  renderers: ComposedComponentRendererMap<Components>,
  options: CreateComposedUIRendererOptions = {},
): ToolUIRenderFn {
  const componentMap: Record<string, (props: unknown) => ReactNode> = {};

  for (const component of components) {
    const render = Object.hasOwn(renderers, component.name)
      ? (renderers as Record<string, unknown>)[component.name]
      : undefined;

    if (typeof render !== "function") {
      throw new TypeError(`Missing composed UI component renderer for "${component.name}".`);
    }

    componentMap[component.name] = render as (props: unknown) => ReactNode;
  }

  return (part: UIToolMessagePart): ReactNode => {
    if (part.toolName !== declaration.name) {
      return null;
    }

    if (part.state === "input-streaming") {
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
      const message =
        parsed.error instanceof Error && parsed.error.message.trim().length > 0
          ? parsed.error.message
          : `Invalid composed UI payload for "${declaration.name}".`;
      return options.error ? (
        options.error(message)
      ) : (
        <div data-ui-component="compose-invalid" role="alert">
          {message}
        </div>
      );
    }

    return (
      <ComposedUITree components={componentMap} maxDepth={options.maxDepth} tree={parsed.data} />
    );
  };
}

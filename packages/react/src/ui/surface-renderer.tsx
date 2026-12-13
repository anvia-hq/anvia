import {
  type A2UIMessage,
  applyA2UIMessages,
  type ClientDataMap,
  type ClientMetadata,
  extractToolOutputsFromMessages,
  extractUISurfacesFromMessages,
  type UIMessage,
  type UISurfaceState,
} from "@anvia/client";
import type { JsonObject, JsonValue } from "@anvia/core/completion";
import type { ComposedUIAction } from "@anvia/core/ui";
import { type ReactNode, useMemo, useRef } from "react";
import {
  type ComposedLayoutOverrides,
  type ComposedRenderNode,
  type ComposedUIActionContext,
  ComposedUITree,
} from "./composed-ui";
import { ToolUIErrorBoundary } from "./error-boundary";
import type { UIToolSchema } from "./tool-ui";

/** Extracts the active map of mutable UI surfaces (`anvia.ui.surface` and `a2ui`) from messages. */
export function useUISurfaces<
  Metadata extends ClientMetadata = ClientMetadata,
  Data extends ClientDataMap = ClientDataMap,
>(messages: readonly UIMessage<Metadata, Data>[]): ReadonlyMap<string, UISurfaceState> {
  return useMemo(() => extractUISurfacesFromMessages(messages), [messages]);
}

/** Extracts completed tool outputs keyed by `toolCallId` for `$refToolCallId` bindings. */
export function useToolOutputs<
  Metadata extends ClientMetadata = ClientMetadata,
  Data extends ClientDataMap = ClientDataMap,
>(messages: readonly UIMessage<Metadata, Data>[]): ReadonlyMap<string, JsonValue> {
  return useMemo(() => extractToolOutputsFromMessages(messages), [messages]);
}

export type UISurfaceRendererProps = {
  surface: UISurfaceState;
  components?: Record<string, (props: unknown) => ReactNode> | undefined;
  componentSchemas?: ReadonlyMap<string, UIToolSchema> | undefined;
  layouts?: ComposedLayoutOverrides | undefined;
  toolOutputs?: ReadonlyMap<string, JsonValue> | undefined;
  onAction?: ((action: ComposedUIAction, context: ComposedUIActionContext) => void) | undefined;
  onSubmitForm?: ((values: Record<string, JsonValue>, data: JsonObject) => void) | undefined;
  errorFallback?: ((error: Error, reset: () => void) => ReactNode) | undefined;
  onWidgetError?: ((error: Error) => void) | undefined;
  maxDepth?: number | undefined;
};

/** Renders a live mutable Anvia UI surface inside an error-boundary-isolated `ComposedUITree`. */
export function UISurfaceRenderer({
  surface,
  components = {},
  componentSchemas,
  layouts,
  toolOutputs,
  onAction,
  onSubmitForm,
  errorFallback,
  onWidgetError,
  maxDepth,
}: UISurfaceRendererProps) {
  const revisionRef = useRef<{ surface: UISurfaceState; rev: number }>({ surface, rev: 0 });

  if (revisionRef.current.surface !== surface) {
    revisionRef.current = { surface, rev: revisionRef.current.rev + 1 };
  }

  return (
    <div data-surface-id={surface.surfaceId} data-ui-component="surface">
      <ToolUIErrorBoundary
        fallback={errorFallback}
        onError={onWidgetError}
        resetKey={`${surface.surfaceId}:${revisionRef.current.rev}`}
      >
        <ComposedUITree
          componentSchemas={componentSchemas}
          components={components}
          key={surface.surfaceId}
          layouts={layouts}
          maxDepth={maxDepth}
          onAction={onAction}
          onSubmitForm={onSubmitForm}
          toolOutputs={toolOutputs}
          tree={{
            rootId: surface.rootId,
            data: surface.data,
            nodes: surface.nodes as readonly ComposedRenderNode[],
          }}
        />
      </ToolUIErrorBoundary>
    </div>
  );
}

export type A2UISurfaceRendererProps = {
  messages: readonly A2UIMessage[];
  surfaceId?: string | undefined;
  components?: Record<string, (props: unknown) => ReactNode> | undefined;
  componentSchemas?: ReadonlyMap<string, UIToolSchema> | undefined;
  layouts?: ComposedLayoutOverrides | undefined;
  onAction?: ((action: ComposedUIAction, context: ComposedUIActionContext) => void) | undefined;
  onSubmitForm?: ((values: Record<string, JsonValue>, data: JsonObject) => void) | undefined;
  errorFallback?: ((error: Error, reset: () => void) => ReactNode) | undefined;
  onWidgetError?: ((error: Error) => void) | undefined;
  maxDepth?: number | undefined;
};

/**
 * Renders A2UI v1.0 wire messages (`createSurface`, `updateComponents`, `updateDataModel`,
 * `deleteSurface`) natively through Anvia's `UISurfaceRenderer` and host design-system overrides.
 */
export function A2UISurfaceRenderer({
  messages,
  surfaceId,
  components,
  componentSchemas,
  layouts,
  onAction,
  onSubmitForm,
  errorFallback,
  onWidgetError,
  maxDepth,
}: A2UISurfaceRendererProps) {
  const surfaces = useMemo(() => applyA2UIMessages(new Map(), messages), [messages]);

  if (surfaceId !== undefined) {
    const target = surfaces.get(surfaceId);

    if (target === undefined) return null;

    return (
      <UISurfaceRenderer
        componentSchemas={componentSchemas}
        components={components}
        errorFallback={errorFallback}
        key={target.surfaceId}
        layouts={layouts}
        maxDepth={maxDepth}
        onAction={onAction}
        onSubmitForm={onSubmitForm}
        onWidgetError={onWidgetError}
        surface={target}
      />
    );
  }

  return (
    <>
      {[...surfaces.values()].map((surface) => (
        <UISurfaceRenderer
          componentSchemas={componentSchemas}
          components={components}
          errorFallback={errorFallback}
          key={surface.surfaceId}
          layouts={layouts}
          maxDepth={maxDepth}
          onAction={onAction}
          onSubmitForm={onSubmitForm}
          onWidgetError={onWidgetError}
          surface={surface}
        />
      ))}
    </>
  );
}

import { extractLiveUISurfaces, type UISurfaceState, type UIToolMessagePart } from "@anvia/client";
import type { JsonObject, JsonValue } from "@anvia/core/completion";
import type { ComposedUIAction } from "@anvia/core/ui";
import { useCallback, useMemo, useRef } from "react";
import { useChatContext, useHumanInput } from "../contexts";
import {
  type ComposedComponentRendererMap,
  type ComposedLayoutOverrides,
  type ComposedRenderTreeInput,
  type ComposedUIActionContext,
  type CreateComposedUIRendererOptions,
  createComposedUIRenderer,
} from "./composed-ui";
import { useToolOutputs } from "./surface-renderer";
import {
  composeToolUIRenderers,
  type CreateToolUIRendererOptions,
  createToolUIRenderer,
  formatValidationError,
  type ToolUIRendererMap,
  type ToolUIRenderFn,
  type UIToolDeclaration,
  type UIToolSchema,
} from "./tool-ui";

/**
 * Returns the live map of mutable UI surfaces for the active `ChatProvider`, combining persisted
 * `anvia.ui.surface` / `a2ui` data parts from `chat.messages` with transient live updates from
 * `chat.events` in exact chronological order.
 */
export function useChatUISurfaces(): ReadonlyMap<string, UISurfaceState> {
  const chat = useChatContext();
  return useMemo(
    () => extractLiveUISurfaces(chat.messages, chat.events),
    [chat.messages, chat.events],
  );
}

export type UseComposedUIRendererOptions = Omit<CreateComposedUIRendererOptions, "toolOutputs"> & {
  /** Additional tool outputs merged with `useToolOutputs(chat.messages)`. */
  toolOutputs?: ReadonlyMap<string, JsonValue> | undefined;
  /** Automatically dispatch `{ type: "send_message" }` actions via `chat.sendMessage` (default: `true`). */
  autoSendMessage?: boolean | undefined;
  /** Automatically submit `{ type: "submit_form" }` actions to matching pending `tool-response` interactions (default: `true`). */
  autoSubmitToolResponse?: boolean | undefined;
  /** Invoked when `outputSchema` validation or `respondToInteraction` fails during form submit. */
  onSubmitError?: ((error: Error, part: UIToolMessagePart) => void) | undefined;
  /** Invoked when an automatic `send_message` action rejects. */
  onActionError?: ((error: Error) => void) | undefined;
};

const EMPTY_COMPOSED_OPTIONS: UseComposedUIRendererOptions = {};
const EMPTY_GENERATIVE_OPTIONS: UseGenerativeUIOptions = {};
const EMPTY_DECLARATIONS: readonly UIToolDeclaration[] = [];

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function invokeAsyncSafely(
  fn: () => unknown,
  onError?: (error: Error) => void,
  onFinally?: () => void,
): void {
  try {
    void Promise.resolve(fn())
      .catch((err: unknown) => {
        onError?.(toError(err));
      })
      .finally(() => {
        onFinally?.();
      });
  } catch (err: unknown) {
    try {
      onError?.(toError(err));
    } finally {
      onFinally?.();
    }
  }
}

function useComposedUIRendererInternal<const Components extends readonly UIToolDeclaration[]>(
  declaration: UIToolDeclaration<
    string,
    UIToolSchema<ComposedRenderTreeInput>,
    UIToolSchema | undefined
  >,
  components: Components,
  renderers: ComposedComponentRendererMap<Components>,
  options: UseComposedUIRendererOptions,
  baseToolOutputs: ReadonlyMap<string, JsonValue>,
): ToolUIRenderFn {
  const chat = useChatContext();
  const { responses } = useHumanInput();
  const submittingIdsRef = useRef<Set<string>>(new Set());

  const {
    loading,
    error,
    layouts,
    progressive,
    errorBoundary,
    errorFallback,
    onWidgetError,
    maxDepth,
    maxRenderedNodes,
    toolOutputs: extraToolOutputs,
  } = options;

  const mergedToolOutputs = useMemo(() => {
    if (extraToolOutputs === undefined || extraToolOutputs.size === 0) {
      return baseToolOutputs;
    }

    const merged = new Map(baseToolOutputs);
    for (const [key, value] of extraToolOutputs) {
      merged.set(key, value);
    }
    return merged;
  }, [baseToolOutputs, extraToolOutputs]);

  const latestRef = useRef({ chat, responses, options, declaration });
  latestRef.current = { chat, responses, options, declaration };

  const handleAction = useCallback(
    (action: ComposedUIAction, context: ComposedUIActionContext, part: UIToolMessagePart) => {
      const current = latestRef.current;

      if (action.type === "send_message" && current.options.autoSendMessage !== false) {
        invokeAsyncSafely(
          () => current.chat.sendMessage({ text: action.prompt }),
          (err) => latestRef.current.options.onActionError?.(err),
        );
      }

      current.options.onAction?.(action, context, part);
    },
    [],
  );

  const handleSubmitForm = useCallback(
    (values: Record<string, JsonValue>, data: JsonObject, part: UIToolMessagePart) => {
      const current = latestRef.current;

      if (current.options.autoSubmitToolResponse !== false) {
        const pending = current.responses.pending.find(
          (item) => item.request.toolCallId === part.toolCallId,
        );

        if (pending !== undefined) {
          if (
            submittingIdsRef.current.has(pending.request.id) ||
            current.chat.respondingInteractions?.has(pending.request.id) === true
          ) {
            return;
          }

          let payload: JsonValue = values;

          if (current.declaration.outputSchema !== undefined) {
            const parsed = current.declaration.outputSchema.safeParse(values);

            if (!parsed.success) {
              const validationError = formatValidationError(
                parsed.error,
                "output",
                current.declaration.name,
              );
              current.options.onSubmitError?.(new Error(validationError.message), part);
              return;
            }

            payload = parsed.data as JsonValue;
          }

          submittingIdsRef.current.add(pending.request.id);
          invokeAsyncSafely(
            () =>
              current.chat.respondToInteraction({
                interactionId: pending.request.id,
                response: { type: "tool-response", output: payload },
              }),
            (err) => latestRef.current.options.onSubmitError?.(err, part),
            () => {
              submittingIdsRef.current.delete(pending.request.id);
            },
          );
        }
      }

      current.options.onSubmitForm?.(values, data, part);
    },
    [],
  );

  return useMemo(
    () =>
      createComposedUIRenderer(declaration, components, renderers, {
        loading,
        error,
        layouts,
        progressive,
        errorBoundary,
        errorFallback,
        onWidgetError,
        maxDepth,
        maxRenderedNodes,
        toolOutputs: mergedToolOutputs,
        onAction: handleAction,
        onSubmitForm: handleSubmitForm,
      }),
    [
      declaration,
      components,
      renderers,
      loading,
      error,
      layouts,
      progressive,
      errorBoundary,
      errorFallback,
      onWidgetError,
      maxDepth,
      maxRenderedNodes,
      mergedToolOutputs,
      handleAction,
      handleSubmitForm,
    ],
  );
}

/**
 * Chat-aware wrapper around `createComposedUIRenderer` that automatically wires:
 * - `toolOutputs` from `chat.messages` for `$refToolCallId` bindings
 * - `{ type: "send_message" }` button actions to `chat.sendMessage`
 * - `{ type: "submit_form" }` actions to matching pending `tool-response` interactions
 */
export function useComposedUIRenderer<const Components extends readonly UIToolDeclaration[]>(
  declaration: UIToolDeclaration<
    string,
    UIToolSchema<ComposedRenderTreeInput>,
    UIToolSchema | undefined
  >,
  components: Components,
  renderers: ComposedComponentRendererMap<Components>,
  options: UseComposedUIRendererOptions = EMPTY_COMPOSED_OPTIONS,
): ToolUIRenderFn {
  const chat = useChatContext();
  const chatToolOutputs = useToolOutputs(chat.messages);
  return useComposedUIRendererInternal(
    declaration,
    components,
    renderers,
    options,
    chatToolOutputs,
  );
}

export type UseGenerativeUIComposeConfig<
  Components extends readonly UIToolDeclaration[] = readonly UIToolDeclaration[],
> = {
  declaration: UIToolDeclaration<
    string,
    UIToolSchema<ComposedRenderTreeInput>,
    UIToolSchema | undefined
  >;
  components: Components;
  renderers: ComposedComponentRendererMap<Components>;
  options?: Omit<UseComposedUIRendererOptions, "layouts"> | undefined;
};

export type UseGenerativeUIOptions<
  Declarations extends readonly UIToolDeclaration[] = readonly [],
  ComposedComponents extends readonly UIToolDeclaration[] = readonly [],
> = {
  tools?: Declarations | undefined;
  renderers?: ToolUIRendererMap<Declarations> | undefined;
  toolOptions?: CreateToolUIRendererOptions | undefined;
  compose?: UseGenerativeUIComposeConfig<ComposedComponents> | undefined;
  layouts?: ComposedLayoutOverrides | undefined;
  /** Automatically dispatch surface `{ type: "send_message" }` actions via `chat.sendMessage` (default: `true`). */
  autoSendMessage?: boolean | undefined;
  onSurfaceAction?:
    | ((action: ComposedUIAction, context: ComposedUIActionContext) => void)
    | undefined;
  onActionError?: ((error: Error) => void) | undefined;
};

export type UseGenerativeUIResult = {
  renderToolUI: ToolUIRenderFn;
  surfaces: ReadonlyMap<string, UISurfaceState>;
  toolOutputs: ReadonlyMap<string, JsonValue>;
  handleSurfaceAction: (action: ComposedUIAction, context: ComposedUIActionContext) => void;
};

/**
 * All-in-one chat-wired hook for Level 1 tool UI, Level 2 `compose_ui`, live mutable surfaces,
 * `$refToolCallId` tool outputs, and `send_message` / `submit_form` interaction wiring.
 */
export function useGenerativeUI<
  const Declarations extends readonly UIToolDeclaration[] = readonly [],
  const ComposedComponents extends readonly UIToolDeclaration[] = readonly [],
>(
  options: UseGenerativeUIOptions<
    Declarations,
    ComposedComponents
  > = EMPTY_GENERATIVE_OPTIONS as UseGenerativeUIOptions<Declarations, ComposedComponents>,
): UseGenerativeUIResult {
  const chat = useChatContext();
  const surfaces = useChatUISurfaces();
  const toolOutputs = useToolOutputs(chat.messages);

  const toolErrorBoundary = options.toolOptions?.errorBoundary;
  const toolErrorFallback = options.toolOptions?.errorFallback;
  const toolOnWidgetError = options.toolOptions?.onWidgetError;

  const toolRenderer = useMemo(() => {
    const declarations = options.tools ?? (EMPTY_DECLARATIONS as unknown as Declarations);

    if (declarations.length === 0 || options.renderers === undefined) {
      return undefined;
    }

    return createToolUIRenderer(declarations, options.renderers, {
      errorBoundary: toolErrorBoundary ?? true,
      errorFallback: toolErrorFallback,
      onWidgetError: toolOnWidgetError,
    });
  }, [options.tools, options.renderers, toolErrorBoundary, toolErrorFallback, toolOnWidgetError]);

  const compose = options.compose;
  const composeDecl = compose?.declaration;
  const composeComponents = compose?.components;
  const composeRenderers = compose?.renderers;
  const composeOpts = compose?.options;

  const composedOptions = useMemo<UseComposedUIRendererOptions>(
    () => ({
      loading: composeOpts?.loading,
      error: composeOpts?.error,
      progressive: composeOpts?.progressive,
      errorBoundary: composeOpts?.errorBoundary,
      errorFallback: composeOpts?.errorFallback,
      onWidgetError: composeOpts?.onWidgetError,
      maxDepth: composeOpts?.maxDepth,
      maxRenderedNodes: composeOpts?.maxRenderedNodes,
      toolOutputs: composeOpts?.toolOutputs,
      autoSendMessage: composeOpts?.autoSendMessage ?? options.autoSendMessage,
      autoSubmitToolResponse: composeOpts?.autoSubmitToolResponse,
      onAction: composeOpts?.onAction,
      onSubmitForm: composeOpts?.onSubmitForm,
      onSubmitError: composeOpts?.onSubmitError,
      onActionError: composeOpts?.onActionError ?? options.onActionError,
      layouts: options.layouts,
    }),
    [
      composeOpts?.loading,
      composeOpts?.error,
      composeOpts?.progressive,
      composeOpts?.errorBoundary,
      composeOpts?.errorFallback,
      composeOpts?.onWidgetError,
      composeOpts?.maxDepth,
      composeOpts?.maxRenderedNodes,
      composeOpts?.toolOutputs,
      composeOpts?.autoSendMessage,
      composeOpts?.autoSubmitToolResponse,
      composeOpts?.onAction,
      composeOpts?.onSubmitForm,
      composeOpts?.onSubmitError,
      composeOpts?.onActionError,
      options.autoSendMessage,
      options.onActionError,
      options.layouts,
    ],
  );

  const composedRenderer = useOptionalComposedUIRenderer(
    composeDecl,
    composeComponents,
    composeRenderers,
    composedOptions,
    toolOutputs,
  );

  const renderToolUI = useMemo<ToolUIRenderFn>(() => {
    const active: ToolUIRenderFn[] = [];

    if (toolRenderer !== undefined) active.push(toolRenderer);

    if (composedRenderer !== undefined) active.push(composedRenderer);

    if (active.length === 0) return () => null;

    if (active.length === 1) return active[0]!;

    return composeToolUIRenderers(...active);
  }, [toolRenderer, composedRenderer]);

  const surfaceCallbackRef = useRef({
    chat,
    autoSendMessage: options.autoSendMessage,
    onSurfaceAction: options.onSurfaceAction,
    onActionError: options.onActionError,
  });
  surfaceCallbackRef.current = {
    chat,
    autoSendMessage: options.autoSendMessage,
    onSurfaceAction: options.onSurfaceAction,
    onActionError: options.onActionError,
  };

  const handleSurfaceAction = useCallback(
    (action: ComposedUIAction, context: ComposedUIActionContext) => {
      const current = surfaceCallbackRef.current;

      if (action.type === "send_message" && current.autoSendMessage !== false) {
        invokeAsyncSafely(
          () => current.chat.sendMessage({ text: action.prompt }),
          (err) => surfaceCallbackRef.current.onActionError?.(err),
        );
      }

      current.onSurfaceAction?.(action, context);
    },
    [],
  );

  return {
    renderToolUI,
    surfaces,
    toolOutputs,
    handleSurfaceAction,
  };
}

function useOptionalComposedUIRenderer<const Components extends readonly UIToolDeclaration[]>(
  declaration:
    | UIToolDeclaration<string, UIToolSchema<ComposedRenderTreeInput>, UIToolSchema | undefined>
    | undefined,
  components: Components | undefined,
  renderers: ComposedComponentRendererMap<Components> | undefined,
  options: UseComposedUIRendererOptions,
  baseToolOutputs: ReadonlyMap<string, JsonValue>,
): ToolUIRenderFn | undefined {
  const placeholderDecl = useMemo<
    UIToolDeclaration<string, UIToolSchema<ComposedRenderTreeInput>, undefined>
  >(
    () => ({
      name: "__anvia_unused_compose_ui__",
      inputSchema: {
        safeParse: () => ({ success: false }),
      },
    }),
    [],
  );
  const emptyComponents = useMemo(() => [] as unknown as Components, []);
  const emptyRenderers = useMemo(() => ({}) as ComposedComponentRendererMap<Components>, []);

  const renderer = useComposedUIRendererInternal(
    declaration ?? placeholderDecl,
    components ?? emptyComponents,
    renderers ?? emptyRenderers,
    options,
    baseToolOutputs,
  );

  return declaration !== undefined ? renderer : undefined;
}

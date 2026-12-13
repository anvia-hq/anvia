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
  type ToolUIRendererMap,
  type ToolUIRenderFn,
  type UIToolDeclaration,
  type UIToolSchema,
} from "./tool-ui";

/**
 * Returns the live map of mutable UI surfaces for the active `ChatProvider`, combining persisted
 * `anvia.ui.surface` / `a2ui` data parts from `chat.messages` with transient live updates from
 * `chat.events`.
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
};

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
  options: UseComposedUIRendererOptions = {},
): ToolUIRenderFn {
  const chat = useChatContext();
  const { responses } = useHumanInput();
  const chatToolOutputs = useToolOutputs(chat.messages);
  const submittingIdsRef = useRef<Set<string>>(new Set());

  const mergedToolOutputs = useMemo(() => {
    if (options.toolOutputs === undefined || options.toolOutputs.size === 0) {
      return chatToolOutputs;
    }

    const merged = new Map(chatToolOutputs);
    for (const [key, value] of options.toolOutputs) {
      merged.set(key, value);
    }
    return merged;
  }, [chatToolOutputs, options.toolOutputs]);

  const latestRef = useRef({
    chat,
    responses,
    options,
    declaration,
    renderers,
    components,
  });
  latestRef.current = { chat, responses, options, declaration, renderers, components };

  const handleAction = useCallback(
    (action: ComposedUIAction, context: ComposedUIActionContext, part: UIToolMessagePart) => {
      const current = latestRef.current;

      if (action.type === "send_message" && current.options.autoSendMessage !== false) {
        void current.chat.sendMessage({ text: action.prompt });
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

        if (
          pending !== undefined &&
          !submittingIdsRef.current.has(pending.request.id) &&
          current.chat.respondingInteractions?.has(pending.request.id) !== true
        ) {
          let payload: JsonValue = values;

          if (current.declaration.outputSchema !== undefined) {
            const parsed = current.declaration.outputSchema.safeParse(values);

            if (!parsed.success) {
              current.options.onSubmitForm?.(values, data, part);
              return;
            }

            payload = parsed.data as JsonValue;
          }

          submittingIdsRef.current.add(pending.request.id);
          void current.chat
            .respondToInteraction({
              interactionId: pending.request.id,
              response: { type: "tool-response", output: payload },
            })
            .finally(() => {
              submittingIdsRef.current.delete(pending.request.id);
            });
        }
      }

      current.options.onSubmitForm?.(values, data, part);
    },
    [],
  );

  return useMemo(
    () =>
      createComposedUIRenderer(declaration, components, renderers, {
        ...options,
        toolOutputs: mergedToolOutputs,
        onAction: handleAction,
        onSubmitForm: handleSubmitForm,
      }),
    [
      declaration,
      components,
      renderers,
      options,
      mergedToolOutputs,
      handleAction,
      handleSubmitForm,
    ],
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
  onSurfaceAction?:
    | ((action: ComposedUIAction, context: ComposedUIActionContext) => void)
    | undefined;
};

export type UseGenerativeUIResult = {
  renderToolUI: ToolUIRenderFn;
  surfaces: ReadonlyMap<string, UISurfaceState>;
  toolOutputs: ReadonlyMap<string, JsonValue>;
  handleSurfaceAction: (action: ComposedUIAction, context: ComposedUIActionContext) => void;
};

const EMPTY_DECLARATIONS: readonly UIToolDeclaration[] = [];

/**
 * All-in-one chat-wired hook for Level 1 tool UI, Level 2 `compose_ui`, live mutable surfaces,
 * `$refToolCallId` tool outputs, and `send_message` / `submit_form` interaction wiring.
 */
export function useGenerativeUI<
  const Declarations extends readonly UIToolDeclaration[] = readonly [],
  const ComposedComponents extends readonly UIToolDeclaration[] = readonly [],
>(options: UseGenerativeUIOptions<Declarations, ComposedComponents> = {}): UseGenerativeUIResult {
  const chat = useChatContext();
  const surfaces = useChatUISurfaces();
  const toolOutputs = useToolOutputs(chat.messages);

  const toolRenderer = useMemo(() => {
    const declarations = options.tools ?? (EMPTY_DECLARATIONS as unknown as Declarations);

    if (declarations.length === 0 || options.renderers === undefined) {
      return undefined;
    }

    return createToolUIRenderer(declarations, options.renderers, {
      errorBoundary: true,
      ...options.toolOptions,
    });
  }, [options.tools, options.renderers, options.toolOptions]);

  const compose = options.compose;
  const composeDecl = compose?.declaration;
  const composeComponents = compose?.components;
  const composeRenderers = compose?.renderers;
  const composeOptions = useMemo<UseComposedUIRendererOptions>(
    () => ({
      ...compose?.options,
      layouts: options.layouts,
    }),
    [compose?.options, options.layouts],
  );

  const composedRenderer = useOptionalComposedUIRenderer(
    composeDecl,
    composeComponents,
    composeRenderers,
    composeOptions,
  );

  const renderToolUI = useMemo<ToolUIRenderFn>(() => {
    const active: ToolUIRenderFn[] = [];

    if (toolRenderer !== undefined) active.push(toolRenderer);

    if (composedRenderer !== undefined) active.push(composedRenderer);

    if (active.length === 0) return () => null;

    if (active.length === 1) return active[0]!;

    return composeToolUIRenderers(...active);
  }, [toolRenderer, composedRenderer]);

  const surfaceCallbackRef = useRef({ chat, onSurfaceAction: options.onSurfaceAction });
  surfaceCallbackRef.current = { chat, onSurfaceAction: options.onSurfaceAction };

  const handleSurfaceAction = useCallback(
    (action: ComposedUIAction, context: ComposedUIActionContext) => {
      if (action.type === "send_message") {
        void surfaceCallbackRef.current.chat.sendMessage({ text: action.prompt });
      }

      surfaceCallbackRef.current.onSurfaceAction?.(action, context);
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

  const renderer = useComposedUIRenderer(
    declaration ?? placeholderDecl,
    components ?? emptyComponents,
    renderers ?? emptyRenderers,
    options,
  );

  return declaration !== undefined ? renderer : undefined;
}

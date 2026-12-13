import { ANVIA_UI_SURFACE_EVENT, type UIMessage, type UIToolMessagePart } from "@anvia/client";
import { defineComposeUITool, showTable } from "@anvia/core/ui";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ChatController,
  ChatProvider,
  UISurfaceRenderer,
  UITable,
  type UIToolDeclaration,
  type UIToolSchema,
  useChatUISurfaces,
  useComposedUIRenderer,
  useGenerativeUI,
} from "../src/index";

afterEach(() => {
  cleanup();
});

describe("chat-wired generative UI hooks (@anvia/react)", () => {
  const composeUI = defineComposeUITool({ components: [showTable] });

  it("useComposedUIRenderer auto-wires toolOutputs, send_message, and submit_form tool-response", async () => {
    const sendMessage = vi.fn(async () => {});
    const respondToInteraction = vi.fn(async () => {});

    const messages: UIMessage[] = [
      {
        id: "m1",
        role: "assistant",
        parts: [
          {
            id: "p1",
            type: "tool",
            toolName: "get_metrics",
            toolCallId: "call_metrics",
            state: "output-available",
            input: {},
            output: { arr: "$2.4M" },
          },
        ],
      },
    ];

    const pendingResponse = {
      status: "pending" as const,
      request: {
        type: "tool-response" as const,
        id: "int-compose-1",
        toolName: "compose_ui",
        toolCallId: "call-compose-1",
        internalCallId: "internal-1",
        input: {},
      },
    };

    const controller = {
      messages,
      events: [],
      interactions: {
        all: [pendingResponse],
        pending: [pendingResponse],
      },
      respondingInteractions: new Set<string>(),
      sendMessage,
      respondToInteraction,
    } as unknown as ChatController;

    const part: UIToolMessagePart = {
      id: "part-compose",
      type: "tool",
      toolName: "compose_ui",
      toolCallId: "call-compose-1",
      state: "input-available",
      input: {
        rootId: "root",
        nodes: [
          { id: "root", kind: "stack", childIds: ["kpi", "email", "followup", "submit"] },
          {
            id: "kpi",
            kind: "metric",
            label: "ARR",
            value: { $refToolCallId: "call_metrics", path: "/arr" },
          },
          {
            id: "email",
            kind: "input",
            name: "email",
            label: "Email",
            defaultValue: "ada@example.com",
            checks: [{ rule: "required" }],
          },
          {
            id: "followup",
            kind: "button",
            label: "Ask Follow-Up",
            action: { type: "send_message", prompt: "Break down by region" },
          },
          {
            id: "submit",
            kind: "button",
            label: "Submit Form",
            action: { type: "submit_form" },
          },
        ],
      },
    };

    function Demo() {
      const renderComposed = useComposedUIRenderer(composeUI, [showTable], {
        show_table: (props) => <UITable {...props} />,
      });
      return <>{renderComposed(part)}</>;
    }

    render(
      <ChatProvider controller={controller}>
        <Demo />
      </ChatProvider>,
    );

    expect(screen.getByText("$2.4M")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Ask Follow-Up" }));
    expect(sendMessage).toHaveBeenCalledWith({ text: "Break down by region" });

    fireEvent.click(screen.getByRole("button", { name: "Submit Form" }));
    expect(respondToInteraction).toHaveBeenCalledWith({
      interactionId: "int-compose-1",
      response: {
        type: "tool-response",
        output: { email: "ada@example.com" },
      },
    });
  });

  it("useChatUISurfaces and useGenerativeUI unify Level 1, Level 2, and transient live surfaces", () => {
    const sendMessage = vi.fn(async () => {});

    const statusTool: UIToolDeclaration<"show_status", UIToolSchema<{ text: string }>> = {
      name: "show_status",
      inputSchema: {
        safeParse: (value) =>
          typeof value === "object" &&
          value !== null &&
          typeof (value as { text?: unknown }).text === "string"
            ? { success: true, data: value as { text: string } }
            : { success: false },
      },
    };

    const controller = {
      messages: [
        {
          id: "m1",
          role: "assistant" as const,
          parts: [
            {
              id: "d1",
              type: "data" as const,
              name: ANVIA_UI_SURFACE_EVENT,
              data: {
                op: "create",
                surfaceId: "sync-1",
                rootId: "root",
                nodes: [
                  { id: "root", kind: "stack", childIds: ["t1", "btn"] },
                  { id: "t1", kind: "text", text: { $path: "/progress" } },
                  {
                    id: "btn",
                    kind: "button",
                    label: "Refresh",
                    action: { type: "send_message", prompt: "Refresh status" },
                  },
                ],
                data: { progress: "10%" },
              },
            },
          ],
        },
      ],
      events: [
        {
          type: "data" as const,
          runId: "run-1",
          name: ANVIA_UI_SURFACE_EVENT,
          transient: true,
          data: {
            op: "update_data",
            surfaceId: "sync-1",
            path: "/progress",
            value: "95%",
          },
        },
      ],
      interactions: { all: [], pending: [] },
      respondingInteractions: new Set<string>(),
      sendMessage,
      respondToInteraction: vi.fn(async () => {}),
    } as unknown as ChatController;

    const statusPart: UIToolMessagePart = {
      id: "part-status",
      type: "tool",
      toolName: "show_status",
      toolCallId: "call-status",
      state: "input-available",
      input: { text: "All systems operational" },
    };

    function UnifiedView() {
      const directSurfaces = useChatUISurfaces();
      const { renderToolUI, surfaces, handleSurfaceAction } = useGenerativeUI({
        tools: [statusTool],
        renderers: {
          show_status: (state) =>
            state.status === "ready" || state.status === "complete" ? (
              <div>{state.input.text}</div>
            ) : null,
        },
        compose: {
          declaration: composeUI,
          components: [showTable],
          renderers: { show_table: (props) => <UITable {...props} /> },
        },
      });
      const liveSurface = surfaces.get("sync-1");
      return (
        <div>
          <span data-testid="surface-count">{directSurfaces.size}</span>
          {renderToolUI(statusPart)}
          {liveSurface ? (
            <UISurfaceRenderer onAction={handleSurfaceAction} surface={liveSurface} />
          ) : null}
        </div>
      );
    }

    render(
      <ChatProvider controller={controller}>
        <UnifiedView />
      </ChatProvider>,
    );

    expect(screen.getByTestId("surface-count").textContent).toBe("1");
    expect(screen.getByText("All systems operational")).toBeTruthy();
    expect(screen.getByText("95%")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(sendMessage).toHaveBeenCalledWith({ text: "Refresh status" });
  });

  it("keeps useComposedUIRenderer memoized across renders, reports outputSchema/transport errors, and blocks duplicate submits", async () => {
    const renderedFns: unknown[] = [];
    const onSubmitForm = vi.fn();
    const onSubmitError = vi.fn();
    let rejectSubmit!: (err: Error) => void;
    const respondToInteraction = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSubmit = reject;
        }),
    );

    const validatedCompose: UIToolDeclaration<
      "compose_form",
      typeof composeUI.inputSchema,
      UIToolSchema<{ code: string }>
    > = {
      name: "compose_form",
      inputSchema: composeUI.inputSchema,
      outputSchema: {
        safeParse: (value) =>
          typeof value === "object" &&
          value !== null &&
          typeof (value as { code?: unknown }).code === "string" &&
          (value as { code: string }).code.startsWith("OK-")
            ? { success: true, data: value as { code: string } }
            : { success: false, error: { issues: [{ message: "Code must start with OK-" }] } },
      },
    };

    const pendingResponse = {
      status: "pending" as const,
      request: {
        type: "tool-response" as const,
        id: "int-form-1",
        toolName: "compose_form",
        toolCallId: "call-form-1",
        internalCallId: "internal-form-1",
        input: {},
      },
    };

    const controller = {
      messages: [],
      events: [],
      interactions: { all: [pendingResponse], pending: [pendingResponse] },
      respondingInteractions: new Set<string>(),
      sendMessage: vi.fn(async () => {}),
      respondToInteraction,
    } as unknown as ChatController;

    const components = [showTable] as const;
    const renderers = {
      show_table: (props: Parameters<typeof UITable>[0]) => <UITable {...props} />,
    };
    const part: UIToolMessagePart = {
      id: "part-form",
      type: "tool",
      toolName: "compose_form",
      toolCallId: "call-form-1",
      state: "input-available",
      input: {
        rootId: "root",
        nodes: [
          { id: "root", kind: "stack", childIds: ["code", "submit"] },
          { id: "code", kind: "input", name: "code", label: "Code", defaultValue: "BAD" },
          { id: "submit", kind: "button", label: "Send", action: { type: "submit_form" } },
        ],
      },
    };

    function FormHost({ tick }: { tick: number }) {
      const renderFn = useComposedUIRenderer(validatedCompose, components, renderers, {
        onSubmitForm,
        onSubmitError,
      });
      renderedFns.push(renderFn);
      return <div data-tick={tick}>{renderFn(part)}</div>;
    }

    const { rerender } = render(
      <ChatProvider controller={controller}>
        <FormHost tick={1} />
      </ChatProvider>,
    );
    rerender(
      <ChatProvider controller={controller}>
        <FormHost tick={2} />
      </ChatProvider>,
    );

    expect(renderedFns[0]).toBe(renderedFns[1]);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSubmitError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Code must start with OK-" }),
      part,
    );
    expect(onSubmitForm).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "OK-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(respondToInteraction).toHaveBeenCalledTimes(1);
    expect(onSubmitForm).toHaveBeenCalledTimes(1);

    rejectSubmit(new Error("Transport failed"));
    await vi.waitFor(() => {
      expect(onSubmitError).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Transport failed" }),
        part,
      );
    });
  });
});

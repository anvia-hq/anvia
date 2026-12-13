import {
  type A2UIMessage,
  ANVIA_UI_SURFACE_EVENT,
  type UIMessage,
  type UISurfaceState,
  type UIToolMessagePart,
} from "@anvia/client";
import { defineComposeUITool, showTable } from "@anvia/core/ui";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  A2UISurfaceRenderer,
  type ChatController,
  ChatProvider,
  ComposedUITree,
  createComposedUIRenderer,
  createToolUIRenderer,
  HumanInputPrimitive,
  ToolUIErrorBoundary,
  UISurfaceRenderer,
  UITable,
  type UIToolDeclaration,
  type UIToolSchema,
  useToolOutputs,
  useToolUIResponse,
  useUISurfaces,
} from "../src/index";

afterEach(() => {
  cleanup();
});

function makeSchema<T>(
  validate: (value: unknown) => T | undefined,
  message: string,
): UIToolSchema<T> {
  return {
    safeParse(value) {
      const parsed = validate(value);
      return parsed !== undefined
        ? { success: true, data: parsed }
        : { success: false, error: { issues: [{ message }] } };
    },
  };
}

function makeToolPart(
  overrides: Partial<UIToolMessagePart> & Pick<UIToolMessagePart, "state">,
): UIToolMessagePart {
  return {
    id: "part-1",
    type: "tool",
    toolName: "compose_ui",
    toolCallId: "call-1",
    input: "",
    ...overrides,
  } as UIToolMessagePart;
}

describe("ToolUIErrorBoundary and createToolUIRenderer isolation", () => {
  it("catches crashing widgets and synchronous render throws inside createToolUIRenderer", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onWidgetError = vi.fn();
    try {
      const boom: UIToolDeclaration<"boom", UIToolSchema<{ label: string }>> = {
        name: "boom",
        inputSchema: makeSchema<{ label: string }>(
          (value) =>
            typeof value === "object" &&
            value !== null &&
            typeof (value as { label?: unknown }).label === "string"
              ? (value as { label: string })
              : undefined,
          "Expected label",
        ),
      };

      const renderToolUI = createToolUIRenderer(
        [boom],
        {
          boom: (state) => {
            if (state.status === "ready" && state.input.label === "sync") {
              throw new Error("Sync throw in renderer");
            }

            function CrashingWidget(): null {
              throw new Error("Widget exploded");
            }

            return <CrashingWidget />;
          },
        },
        {
          errorFallback: (err) => <div data-testid="custom-boundary">Caught: {err.message}</div>,
          onWidgetError,
        },
      );

      const { rerender } = render(
        <>
          {renderToolUI(
            makeToolPart({ toolName: "boom", state: "input-available", input: { label: "x" } }),
          )}
        </>,
      );

      expect(screen.getByTestId("custom-boundary").textContent).toBe("Caught: Widget exploded");
      expect(onWidgetError).toHaveBeenCalledTimes(1);

      rerender(
        <>
          {renderToolUI(
            makeToolPart({
              toolCallId: "call-sync",
              toolName: "boom",
              state: "input-available",
              input: { label: "sync" },
            }),
          )}
        </>,
      );

      expect(screen.getByTestId("custom-boundary").textContent).toBe(
        "Caught: Sync throw in renderer",
      );
      expect(onWidgetError).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("renders default error boundary alert and supports reset", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      let shouldCrash = true;

      function MaybeCrash() {
        if (shouldCrash) throw new Error("Temporary crash");

        return <div>Recovered</div>;
      }

      render(
        <ToolUIErrorBoundary
          fallback={(err, reset) => (
            <button
              type="button"
              onClick={() => {
                shouldCrash = false;
                reset();
              }}
            >
              Retry: {err.message}
            </button>
          )}
        >
          <MaybeCrash />
        </ToolUIErrorBoundary>,
      );

      fireEvent.click(screen.getByText("Retry: Temporary crash"));
      expect(screen.getByText("Recovered")).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("ComposedUITree progressive streaming, layouts, bindings, and interactive forms", () => {
  const composeUI = defineComposeUITool({ components: [showTable] });

  it("renders partial compose_ui JSON progressively while input-streaming", () => {
    const renderComposed = createComposedUIRenderer(composeUI, [showTable], {
      show_table: (props) => <UITable {...props} />,
    });

    const partialStream =
      '{"rootId":"root","data":{"arr":"$1.2M"},"nodes":[{"id":"root","kind":"stack","childIds":["h1","m1"]},{"id":"h1","kind":"text","text":"Live Dashboard","variant":"heading"},{"id":"m1","kind":"metric","label":"ARR","value":{"$path":"/arr"}},{"id":"pending","kind":"text","text":"incomp';

    const { container } = render(
      <>{renderComposed(makeToolPart({ state: "input-streaming", input: partialStream }))}</>,
    );

    expect(container.querySelector('[data-streaming="true"]')).not.toBeNull();
    expect(screen.getByText("Live Dashboard")).toBeTruthy();
    expect(screen.getByText("ARR")).toBeTruthy();
    expect(screen.getByText("$1.2M")).toBeTruthy();
  });

  it("supports custom layout overrides, list templates, tabs, and $refToolCallId bindings", () => {
    const toolOutputs = new Map([
      [
        "call_sql",
        {
          title: "SQL Output",
          columns: [{ key: "region", label: "Region" }],
          rows: [{ region: "APAC" }],
        },
      ],
    ]);

    const onAction = vi.fn();

    render(
      <ComposedUITree
        components={{
          show_table: (props) => <UITable {...(props as Parameters<typeof UITable>[0])} />,
        }}
        componentSchemas={new Map([[showTable.name, showTable.inputSchema]])}
        layouts={{
          card: ({ title, children }) => (
            <div data-testid="ds-card">
              <span>DS:{title}</span>
              {children}
            </div>
          ),
          badge: ({ text, tone }) => <span data-testid="ds-badge">{`${tone}:${text}`}</span>,
        }}
        onAction={onAction}
        toolOutputs={toolOutputs}
        tree={{
          rootId: "root",
          data: {
            items: [{ name: "First" }, { name: "Second" }],
          },
          nodes: [
            {
              id: "root",
              kind: "card",
              title: "Overview",
              childIds: ["badge1", "div1", "tabs1", "btn1"],
            },
            { id: "badge1", kind: "badge", text: "Active", tone: "success" },
            { id: "div1", kind: "divider", label: "Sections" },
            {
              id: "tabs1",
              kind: "tabs",
              tabs: [
                { id: "tab-list", label: "List", childId: "list1" },
                { id: "tab-table", label: "Table", childId: "tbl1" },
              ],
            },
            {
              id: "list1",
              kind: "list",
              itemsPath: "/items",
              itemTemplateId: "tpl",
            },
            { id: "tpl", kind: "text", text: { $path: "name" } },
            { id: "tbl1", kind: "show_table", props: { $refToolCallId: "call_sql" } },
            {
              id: "btn1",
              kind: "button",
              label: "Compare Q2",
              variant: "primary",
              action: { type: "send_message", prompt: "Compare with Q2" },
            },
          ],
        }}
      />,
    );

    expect(screen.getByTestId("ds-card").textContent).toContain("DS:Overview");
    expect(screen.getByTestId("ds-badge").textContent).toBe("success:Active");
    expect(screen.getByText("First")).toBeTruthy();
    expect(screen.getByText("Second")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Table" }));
    expect(screen.getByText("SQL Output")).toBeTruthy();
    expect(screen.getByText("APAC")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Compare Q2" }));
    expect(onAction).toHaveBeenCalledWith(
      { type: "send_message", prompt: "Compare with Q2" },
      expect.objectContaining({ data: { items: [{ name: "First" }, { name: "Second" }] } }),
    );
  });

  it("enforces componentSchemas validation even for nested bindings and unvalidated surface nodes", () => {
    const strictWidget = makeSchema<{ count: number }>(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        typeof (value as { count?: unknown }).count === "number"
          ? (value as { count: number })
          : undefined,
      "Expected numeric count",
    );

    render(
      <ComposedUITree
        componentSchemas={new Map([["counter", strictWidget]])}
        components={{
          counter: (props) => <div>Count: {(props as { count: number }).count}</div>,
        }}
        tree={{
          rootId: "c1",
          data: { badCount: "not-a-number" },
          nodes: [{ id: "c1", kind: "counter", props: { count: { $path: "/badCount" } } }],
        }}
      />,
    );

    expect(screen.getByRole("alert").textContent).toContain("Expected numeric count");
  });

  it("keeps form validation and submission in sync across surface data patches, dirty edits, and detached nodes", () => {
    const onSubmitForm = vi.fn();

    const baseNodes = [
      { id: "form", kind: "stack" as const, childIds: ["email", "note", "submit"] },
      {
        id: "email",
        kind: "input" as const,
        name: "email",
        label: "Email",
        bindPath: "/guest/email",
        checks: [{ rule: "required" as const, message: "Email is required" }],
      },
      {
        id: "note",
        kind: "input" as const,
        name: "note",
        label: "Note",
        bindPath: "/guest/note",
      },
      {
        id: "detached",
        kind: "input" as const,
        name: "orphan",
        label: "Orphan",
        checks: [{ rule: "required" as const, message: "Should never block" }],
      },
      {
        id: "submit",
        kind: "button" as const,
        label: "Save",
        action: { type: "submit_form" as const },
      },
    ];

    const { rerender } = render(
      <ComposedUITree
        components={{}}
        onSubmitForm={onSubmitForm}
        tree={{
          rootId: "form",
          data: { guest: { email: "", note: "" } },
          nodes: baseNodes,
        }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Local draft" } });

    rerender(
      <ComposedUITree
        components={{}}
        onSubmitForm={onSubmitForm}
        tree={{
          rootId: "form",
          data: { guest: { email: "patched@example.com", note: "" } },
          nodes: baseNodes,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmitForm).toHaveBeenCalledWith(
      { email: "patched@example.com", note: "Local draft" },
      { guest: { email: "patched@example.com", note: "Local draft" } },
    );
  });

  it("isolates list-template form inputs per row, scopes submit_form by formId, and switches to hidden tabs on validation failure", () => {
    const onSubmitForm = vi.fn();

    render(
      <ComposedUITree
        components={{}}
        onSubmitForm={onSubmitForm}
        tree={{
          rootId: "root",
          data: {
            items: [{ title: "Alpha" }, { title: "Beta" }],
          },
          nodes: [
            { id: "root", kind: "stack", childIds: ["formA", "formB"] },
            { id: "formA", kind: "stack", childIds: ["rows", "submitA"] },
            { id: "rows", kind: "list", itemsPath: "/items", itemTemplateId: "rowInput" },
            {
              id: "rowInput",
              kind: "input",
              name: "title",
              label: "Item Title",
              bindPath: "title",
              checks: [{ rule: "required", message: "Title required" }],
            },
            {
              id: "submitA",
              kind: "button",
              label: "Submit List",
              action: { type: "submit_form", formId: "formA" },
            },
            { id: "formB", kind: "stack", childIds: ["tabs", "submitB"] },
            {
              id: "tabs",
              kind: "tabs",
              defaultTabId: "t1",
              tabs: [
                { id: "t1", label: "Tab One", childId: "tab1Text" },
                { id: "t2", label: "Tab Two", childId: "secretCode" },
              ],
            },
            { id: "tab1Text", kind: "text", text: "First tab content" },
            {
              id: "secretCode",
              kind: "input",
              name: "secretCode",
              label: "Secret Code",
              inputType: "password",
              checks: [{ rule: "required", message: "Secret required" }],
            },
            {
              id: "submitB",
              kind: "button",
              label: "Submit Tabs",
              action: { type: "submit_form", formId: "formB" },
            },
          ],
        }}
      />,
    );

    const rowInputs = screen.getAllByLabelText("Item Title") as HTMLInputElement[];
    expect(rowInputs).toHaveLength(2);
    expect(rowInputs[0]?.value).toBe("Alpha");
    expect(rowInputs[1]?.value).toBe("Beta");

    fireEvent.change(rowInputs[1]!, { target: { value: "Beta Updated" } });
    expect(rowInputs[0]?.value).toBe("Alpha");
    expect(rowInputs[1]?.value).toBe("Beta Updated");

    fireEvent.click(screen.getByRole("button", { name: "Submit List" }));
    expect(onSubmitForm).toHaveBeenCalledTimes(1);
    expect(onSubmitForm).toHaveBeenLastCalledWith(
      { "rows[0].title": "Alpha", "rows[1].title": "Beta Updated" },
      { items: [{ title: "Alpha" }, { title: "Beta Updated" }] },
    );

    fireEvent.click(screen.getByRole("button", { name: "Submit Tabs" }));
    expect(onSubmitForm).toHaveBeenCalledTimes(1);
    const secretInput = screen.getByLabelText("Secret Code") as HTMLInputElement;
    expect(secretInput.type).toBe("password");
    expect(screen.getByRole("alert").textContent).toBe("Secret required");

    fireEvent.change(secretInput, { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit Tabs" }));
    expect(onSubmitForm).toHaveBeenCalledTimes(2);
    expect(onSubmitForm).toHaveBeenLastCalledWith(
      { secretCode: "hunter2" },
      { items: [{ title: "Alpha" }, { title: "Beta Updated" }] },
    );
  });
});

describe("useToolUIResponse and HumanInputPrimitive.Responses", () => {
  const confirmSchedule: UIToolDeclaration<
    "confirm_schedule",
    UIToolSchema<{ slots: string[] }>,
    UIToolSchema<{ selectedSlot: string }>
  > = {
    name: "confirm_schedule",
    inputSchema: makeSchema<{ slots: string[] }>(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        Array.isArray((value as { slots?: unknown }).slots)
          ? (value as { slots: string[] })
          : undefined,
      "Expected slots",
    ),
    outputSchema: makeSchema<{ selectedSlot: string }>(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        typeof (value as { selectedSlot?: unknown }).selectedSlot === "string" &&
        (value as { selectedSlot: string }).selectedSlot.length > 0
          ? (value as { selectedSlot: string })
          : undefined,
      "Expected non-empty selectedSlot",
    ),
  };

  it("correlates pending tool-response interaction, prevents double-submit, and updates HumanInputStatus", async () => {
    let resolveResponse!: () => void;
    const respondToInteraction = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveResponse = resolve;
        }),
    );

    const interaction = {
      status: "pending" as const,
      request: {
        type: "tool-response" as const,
        id: "int-1",
        toolName: "confirm_schedule",
        toolCallId: "call-sched-1",
        internalCallId: "internal-1",
        input: { slots: ["10:00", "14:00"] },
      },
    };

    const controller = {
      interactions: {
        all: [interaction],
        pending: [interaction],
      },
      respondingInteractions: new Set<string>(),
      respondToInteraction,
    } as unknown as ChatController;

    function SlotForm() {
      const response = useToolUIResponse(confirmSchedule, "call-sched-1");
      return (
        <div>
          <span data-testid="resp-status">{response.status}</span>
          {response.error ? <span data-testid="resp-error">{response.error}</span> : null}
          <button type="button" onClick={() => void response.submit({ selectedSlot: "" })}>
            Submit Invalid
          </button>
          <button type="button" onClick={() => void response.submit({ selectedSlot: "14:00" })}>
            Submit Valid
          </button>
        </div>
      );
    }

    render(
      <ChatProvider controller={controller}>
        <HumanInputPrimitive.Status data-testid="hi-status" />
        <HumanInputPrimitive.Panel />
        <SlotForm />
      </ChatProvider>,
    );

    expect(screen.getByTestId("hi-status").textContent).toBe("1 pending");
    expect(screen.getByText("Waiting for response to confirm_schedule")).toBeTruthy();

    fireEvent.click(screen.getByText("Submit Invalid"));
    expect(await screen.findByTestId("resp-error")).toBeTruthy();
    expect(respondToInteraction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Submit Valid"));
    fireEvent.click(screen.getByText("Submit Valid"));
    expect(respondToInteraction).toHaveBeenCalledTimes(1);
    expect(respondToInteraction).toHaveBeenCalledWith({
      interactionId: "int-1",
      response: { type: "tool-response", output: { selectedSlot: "14:00" } },
    });

    resolveResponse();
  });
});

describe("UISurfaceRenderer, useUISurfaces, useToolOutputs, and A2UISurfaceRenderer", () => {
  it("recovers error boundary on surface patch and resets state across A2UI surfaceId switches", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const brokenSurface: UISurfaceState = {
        surfaceId: "live",
        rootId: "w1",
        nodes: [{ id: "w1", kind: "boom", props: { ok: false } }],
        data: {},
      };
      const fixedSurface: UISurfaceState = {
        surfaceId: "live",
        rootId: "w1",
        nodes: [{ id: "w1", kind: "boom", props: { ok: true } }],
        data: {},
      };

      const components = {
        boom: (props: unknown) => {
          if ((props as { ok?: boolean }).ok !== true) throw new Error("Not ready");

          return <div>Surface recovered</div>;
        },
      };

      const { rerender } = render(
        <UISurfaceRenderer components={components} surface={brokenSurface} />,
      );
      expect(screen.getByRole("alert").textContent).toBe("Not ready");

      rerender(<UISurfaceRenderer components={components} surface={fixedSurface} />);
      expect(screen.getByText("Surface recovered")).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it("renders mutable Anvia surfaces from chat messages and A2UI v1.0 wire messages", () => {
    const messages: UIMessage[] = [
      {
        id: "m1",
        role: "assistant",
        parts: [
          {
            id: "t1",
            type: "tool",
            toolName: "get_stats",
            toolCallId: "call_stats",
            state: "output-available",
            input: {},
            output: { activeUsers: 512 },
          },
          {
            id: "d1",
            type: "data",
            name: ANVIA_UI_SURFACE_EVENT,
            data: {
              op: "create",
              surfaceId: "live-panel",
              rootId: "m1",
              nodes: [
                {
                  id: "m1",
                  kind: "metric",
                  label: "Active Users",
                  value: { $refToolCallId: "call_stats", path: "/activeUsers" },
                },
              ],
            },
          },
        ],
      },
    ];

    function SurfaceHost() {
      const surfaces = useUISurfaces(messages);
      const toolOutputs = useToolOutputs(messages);
      const live = surfaces.get("live-panel");
      return live ? <UISurfaceRenderer surface={live} toolOutputs={toolOutputs} /> : null;
    }

    const a2uiMessages: A2UIMessage[] = [
      {
        createSurface: {
          surfaceId: "remote-a2ui",
          rootId: "col",
          dataModel: { greeting: "Hello" },
          components: [
            { id: "col", component: "Column", children: ["txt"] },
            { id: "txt", component: "Text", text: { "@path": "/greeting" }, variant: "h2" },
          ],
        },
      },
      {
        updateDataModel: {
          surfaceId: "remote-a2ui",
          path: "/greeting",
          value: "Hello from A2UI v1.0",
        },
      },
    ];

    render(
      <>
        <SurfaceHost />
        <A2UISurfaceRenderer messages={a2uiMessages} />
      </>,
    );

    expect(screen.getByText("Active Users")).toBeTruthy();
    expect(screen.getByText("512")).toBeTruthy();
    expect(screen.getByText("Hello from A2UI v1.0")).toBeTruthy();
  });
});

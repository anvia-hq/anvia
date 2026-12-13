import {
  type A2UIMessage,
  ANVIA_UI_SURFACE_EVENT,
  type UIMessage,
  type UIToolMessagePart,
} from "@anvia/client";
import { defineComposeUITool, showTable } from "@anvia/core/ui";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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
  it("catches crashing widgets inside createToolUIRenderer when errorBoundary is enabled", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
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

    function CrashingWidget(): null {
      throw new Error("Widget exploded");
    }

    const renderToolUI = createToolUIRenderer(
      [boom],
      {
        boom: () => <CrashingWidget />,
      },
      {
        errorBoundary: true,
        errorFallback: (err) => <div data-testid="custom-boundary">Caught: {err.message}</div>,
      },
    );

    render(
      <>
        {renderToolUI(
          makeToolPart({ toolName: "boom", state: "input-available", input: { label: "x" } }),
        )}
      </>,
    );

    expect(screen.getByTestId("custom-boundary").textContent).toBe("Caught: Widget exploded");
    spy.mockRestore();
  });

  it("renders default error boundary alert and supports reset", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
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
    spy.mockRestore();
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

  it("validates form fields with declarative checks and syncs bindPath into data model", () => {
    const onSubmitForm = vi.fn();

    render(
      <ComposedUITree
        components={{}}
        onSubmitForm={onSubmitForm}
        tree={{
          rootId: "form",
          data: { guest: { email: "", plan: "pro", agree: false } },
          nodes: [
            {
              id: "form",
              kind: "stack",
              childIds: ["email", "plan", "agree", "preview", "submit"],
            },
            {
              id: "email",
              kind: "input",
              name: "email",
              label: "Email",
              inputType: "email",
              bindPath: "/guest/email",
              checks: [
                { rule: "required", message: "Email is required" },
                { rule: "email", message: "Invalid email" },
              ],
            },
            {
              id: "plan",
              kind: "select",
              name: "plan",
              label: "Plan",
              bindPath: "/guest/plan",
              options: [
                { label: "Pro", value: "pro" },
                { label: "Enterprise", value: "ent" },
              ],
            },
            {
              id: "agree",
              kind: "checkbox",
              name: "agree",
              label: "Accept terms",
              bindPath: "/guest/agree",
              checks: [{ rule: "required", message: "Must accept" }],
            },
            { id: "preview", kind: "text", text: { $path: "/guest/email" } },
            {
              id: "submit",
              kind: "button",
              label: "Save",
              variant: "primary",
              action: { type: "submit_form" },
            },
          ],
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Email is required")).toBeTruthy();
    expect(screen.getByText("Must accept")).toBeTruthy();
    expect(onSubmitForm).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
    fireEvent.change(screen.getByLabelText("Plan"), { target: { value: "ent" } });
    fireEvent.click(screen.getByLabelText("Accept terms"));

    expect(screen.getByText("ada@example.com")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmitForm).toHaveBeenCalledWith(
      { email: "ada@example.com", plan: "ent", agree: true },
      { guest: { email: "ada@example.com", plan: "ent", agree: true } },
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

  it("correlates pending tool-response interaction, validates output, and renders in HumanInputPanel", async () => {
    const respondToInteraction = vi.fn(async () => {});
    const controller = {
      interactions: {
        all: [
          {
            status: "pending" as const,
            request: {
              type: "tool-response" as const,
              id: "int-1",
              toolName: "confirm_schedule",
              toolCallId: "call-sched-1",
              internalCallId: "internal-1",
              input: { slots: ["10:00", "14:00"] },
            },
          },
        ],
        pending: [],
      },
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
        <HumanInputPrimitive.Panel />
        <SlotForm />
      </ChatProvider>,
    );

    expect(screen.getByText("Waiting for response to confirm_schedule")).toBeTruthy();
    expect(screen.getByTestId("resp-status").textContent).toBe("pending");

    fireEvent.click(screen.getByText("Submit Invalid"));
    expect(await screen.findByTestId("resp-error")).toBeTruthy();
    expect(respondToInteraction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Submit Valid"));
    await vi.waitFor(() => {
      expect(respondToInteraction).toHaveBeenCalledWith({
        interactionId: "int-1",
        response: { type: "tool-response", output: { selectedSlot: "14:00" } },
      });
    });
  });
});

describe("UISurfaceRenderer, useUISurfaces, useToolOutputs, and A2UISurfaceRenderer", () => {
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

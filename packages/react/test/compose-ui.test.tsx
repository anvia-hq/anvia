import type { UIToolMessagePart } from "@anvia/client";
import { defineComposeUITool, showChart, showTable } from "@anvia/core/ui";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createComposedUIRenderer, UIChart, UITable } from "../src/index";

const composeUI = defineComposeUITool({
  components: [showChart, showTable],
  maxDepth: 4,
  maxNodes: 10,
});

function makeComposePart(
  overrides: Partial<UIToolMessagePart> & Pick<UIToolMessagePart, "state">,
): UIToolMessagePart {
  return {
    id: "compose-1",
    type: "tool",
    toolName: "compose_ui",
    toolCallId: "call-compose-1",
    input: "",
    ...overrides,
  } as UIToolMessagePart;
}

describe("Level 2 createComposedUIRenderer (@anvia/react)", () => {
  const renderComposed = createComposedUIRenderer(composeUI, [showChart, showTable], {
    show_chart: (props) => <UIChart {...props} />,
    show_table: (props) => <UITable {...props} />,
  });

  it("renders a flat ID-referenced tree with stack, grid, card, text, chart, and table", () => {
    const { container } = render(
      <>
        {renderComposed(
          makeComposePart({
            state: "input-available",
            input: {
              rootId: "root",
              nodes: [
                { id: "root", kind: "stack", direction: "vertical", childIds: ["hdr", "grid"] },
                { id: "hdr", kind: "text", text: "Executive Dashboard", variant: "heading" },
                { id: "grid", kind: "grid", columns: 2, childIds: ["card1", "table1"] },
                { id: "card1", kind: "card", title: "Growth", childIds: ["chart1"] },
                {
                  id: "chart1",
                  kind: "show_chart",
                  props: {
                    kind: "line",
                    title: "MRR",
                    series: [{ label: "MRR", values: [100, 150] }],
                  },
                },
                {
                  id: "table1",
                  kind: "show_table",
                  props: {
                    title: "Regions",
                    columns: [{ key: "name", label: "Name" }],
                    rows: [{ name: "APAC" }],
                  },
                },
              ],
            },
          }),
        )}
      </>,
    );

    expect(screen.getByText("Executive Dashboard")).toBeTruthy();
    expect(screen.getByText("Growth")).toBeTruthy();
    expect(screen.getByRole("img", { name: "MRR" })).toBeTruthy();
    expect(screen.getByText("APAC")).toBeTruthy();
    expect(container.querySelector('[data-ui-component="stack"]')).not.toBeNull();
    expect(container.querySelector('[data-ui-component="grid"]')).not.toBeNull();
    expect(container.querySelector('[data-ui-component="card"]')).not.toBeNull();
  });

  it("handles streaming, error, invalid payloads, and non-matching tools", () => {
    const { container } = render(
      <>
        {renderComposed(makeComposePart({ state: "input-streaming", input: "{}" }))}
        {renderComposed(
          makeComposePart({ state: "error", input: {}, error: { message: "Compose failed" } }),
        )}
        {renderComposed(
          makeComposePart({
            state: "input-available",
            input: { rootId: "missing", nodes: [{ id: "n1", kind: "text", text: "hi" }] },
          }),
        )}
      </>,
    );

    expect(container.querySelector('[data-ui-component="compose-loading"]')).not.toBeNull();
    expect(screen.getByText("Compose failed")).toBeTruthy();
    expect(container.querySelector('[data-ui-component="compose-invalid"]')).not.toBeNull();
    expect(
      renderComposed(makeComposePart({ toolName: "other", state: "input-available", input: {} })),
    ).toBeNull();
  });
});

import type { UIToolMessagePart } from "@anvia/client";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  composeToolUIRenderers,
  createToolUIRenderer,
  UIChart,
  UITable,
  type UIToolDeclaration,
  type UIToolSchema,
} from "../src/index";

function schema<T>(validate: (value: unknown) => T | undefined, message: string): UIToolSchema<T> {
  return {
    safeParse(value) {
      const parsed = validate(value);
      return parsed !== undefined
        ? { success: true, data: parsed }
        : { success: false, error: { issues: [{ message }] } };
    },
  };
}

const showChart = {
  name: "show_chart",
  inputSchema: schema<{ title: string; values: number[] }>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      typeof (value as { title?: unknown }).title === "string" &&
      Array.isArray((value as { values?: unknown }).values) &&
      (value as { values: unknown[] }).values.every((entry) => typeof entry === "number")
        ? (value as { title: string; values: number[] })
        : undefined,
    "Expected chart input",
  ),
} as const;

const getWeather = {
  name: "get_weather",
  inputSchema: schema<{ city: string }>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      typeof (value as { city?: unknown }).city === "string"
        ? (value as { city: string })
        : undefined,
    "Expected city string",
  ),
  outputSchema: schema<{ city: string; tempC: number }>(
    (value) =>
      typeof value === "object" &&
      value !== null &&
      typeof (value as { city?: unknown }).city === "string" &&
      typeof (value as { tempC?: unknown }).tempC === "number"
        ? (value as { city: string; tempC: number })
        : undefined,
    "Expected weather output",
  ),
} as const;

function makePart(
  overrides: Partial<UIToolMessagePart> & Pick<UIToolMessagePart, "state">,
): UIToolMessagePart {
  return {
    id: "part-1",
    type: "tool",
    toolName: "show_chart",
    toolCallId: "call-1",
    input: "",
    ...overrides,
  } as UIToolMessagePart;
}

describe("createToolUIRenderer", () => {
  const renderToolUI = createToolUIRenderer([showChart, getWeather], {
    show_chart: (state) => {
      switch (state.status) {
        case "streaming":
          return <div data-testid="chart-streaming">{state.input}</div>;
        case "invalid":
          return <div data-testid={`chart-invalid-${state.phase}`}>{state.error.message}</div>;
        case "error":
          return <div data-testid="chart-error">{state.error.message}</div>;
        case "ready":
          return <div data-testid="chart-ready">{state.input.title}</div>;
        case "complete":
          return (
            <div data-testid="chart-complete">
              {state.input.title}:{String(state.output)}
            </div>
          );
      }
    },
    get_weather: (state) => {
      if (state.status === "streaming" || state.status === "ready") {
        return <div data-testid="weather-loading">{state.status}</div>;
      }

      if (state.status === "invalid") {
        return <div data-testid={`weather-invalid-${state.phase}`}>{state.error.message}</div>;
      }

      if (state.status === "error") {
        return <div data-testid="weather-error">{state.error.message}</div>;
      }

      return (
        <div data-testid="weather-complete">
          {state.output.city}:{state.output.tempC}
        </div>
      );
    },
  });

  it("renders streaming, ready, complete, and error states for display-only tools", () => {
    render(
      <>
        {renderToolUI(makePart({ state: "input-streaming", input: '{"title":"Sal' }))}
        {renderToolUI(
          makePart({ state: "input-available", input: { title: "Sales", values: [1, 2] } }),
        )}
        {renderToolUI(
          makePart({
            state: "output-available",
            input: { title: "Sales", values: [1, 2] },
            output: "Shown",
          }),
        )}
        {renderToolUI(
          makePart({
            state: "error",
            input: { title: "Sales", values: [1] },
            error: { message: "Tool failed" },
          }),
        )}
      </>,
    );

    expect(screen.getByTestId("chart-streaming").textContent).toBe('{"title":"Sal');
    expect(screen.getByTestId("chart-ready").textContent).toBe("Sales");
    expect(screen.getByTestId("chart-complete").textContent).toBe("Sales:Shown");
    expect(screen.getByTestId("chart-error").textContent).toBe("Tool failed");
  });

  it("preserves rawInput and sets input to undefined on error with invalid input", () => {
    let captured: unknown;
    const renderer = createToolUIRenderer([showChart], {
      show_chart: (state) => {
        captured = state;
        return null;
      },
    });

    renderer(
      makePart({
        state: "error",
        input: { title: 42 },
        error: { message: "Bad input" },
      }),
    );

    expect(captured).toMatchObject({
      status: "error",
      input: undefined,
      rawInput: { title: 42 },
      error: { message: "Bad input" },
    });
  });

  it("validates input and output payloads for data-backed tools", () => {
    render(
      <>
        {renderToolUI(
          makePart({
            toolName: "get_weather",
            state: "input-available",
            input: { city: "Tokyo" },
          }),
        )}
        {renderToolUI(
          makePart({
            toolName: "get_weather",
            state: "output-available",
            input: { city: "Tokyo" },
            output: { city: "Tokyo", tempC: 19 },
          }),
        )}
        {renderToolUI(
          makePart({
            toolName: "get_weather",
            state: "input-available",
            input: { city: 123 },
          }),
        )}
        {renderToolUI(
          makePart({
            toolName: "get_weather",
            state: "output-available",
            input: { city: "Tokyo" },
            output: { city: "Tokyo", tempC: "warm" },
          }),
        )}
      </>,
    );

    expect(screen.getByTestId("weather-loading").textContent).toBe("ready");
    expect(screen.getByTestId("weather-complete").textContent).toBe("Tokyo:19");
    expect(screen.getByTestId("weather-invalid-input").textContent).toBeTruthy();
    expect(screen.getByTestId("weather-invalid-output").textContent).toBeTruthy();
  });

  it("returns null for unregistered tools", () => {
    expect(
      renderToolUI(makePart({ toolName: "unknown_tool", state: "input-available", input: {} })),
    ).toBeNull();
  });

  it("composes multiple renderers with composeToolUIRenderers", () => {
    const first = createToolUIRenderer([showChart], {
      show_chart: () => <div data-testid="from-first">chart</div>,
    });
    const second = createToolUIRenderer([getWeather], {
      get_weather: () => <div data-testid="from-second">weather</div>,
    });

    const composed = composeToolUIRenderers(first, second);

    render(
      <>
        {composed(makePart({ toolName: "show_chart", state: "input-streaming", input: "" }))}
        {composed(makePart({ toolName: "get_weather", state: "input-streaming", input: "" }))}
      </>,
    );

    expect(screen.getByTestId("from-first").textContent).toBe("chart");
    expect(screen.getByTestId("from-second").textContent).toBe("weather");
    expect(
      composed(makePart({ toolName: "other", state: "input-streaming", input: "" })),
    ).toBeNull();
  });

  it("validates declarations and renderers at creation time and compile time", () => {
    if (Date.now() === Number.NEGATIVE_INFINITY) {
      // @ts-expect-error Missing renderer for get_weather must fail to compile.
      createToolUIRenderer([showChart, getWeather], {
        show_chart: () => null,
      });
    }

    const customDecl: UIToolDeclaration<
      "custom",
      { safeParse(v: unknown): { success: true; data: { ok: boolean } } | { success: false } }
    > = {
      name: "custom",
      inputSchema: {
        safeParse: (v) =>
          typeof v === "object" && v !== null && "ok" in v
            ? { success: true, data: { ok: Boolean((v as { ok: unknown }).ok) } }
            : { success: false },
      },
    };

    expect(() =>
      createToolUIRenderer([customDecl, customDecl], {
        custom: () => null,
      }),
    ).toThrow('Duplicate UI tool declaration "custom".');

    expect(() =>
      // @ts-expect-error Testing runtime guard when types are bypassed.
      createToolUIRenderer([customDecl], {}),
    ).toThrow('Missing UI tool renderer for "custom".');
  });
});

describe("starter UI components", () => {
  it("renders bar and line UIChart variants with SVG geometry", () => {
    const { container } = render(
      <>
        <UIChart
          kind="bar"
          labels={["Jan", "Feb"]}
          series={[{ label: "Signups", values: [10, 25] }]}
          title="Monthly Signups"
        />
        <UIChart
          kind="line"
          labels={["Q1", "Q2"]}
          series={[{ label: "Revenue", values: [100, 140] }]}
          title="Quarterly Revenue"
        />
      </>,
    );

    expect(screen.getByRole("img", { name: "Monthly Signups" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Quarterly Revenue" })).toBeTruthy();
    expect(container.querySelectorAll("rect")).toHaveLength(2);
    expect(container.querySelectorAll("polyline")).toHaveLength(1);
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });

  it("renders UITable with columns, rows, and empty state", () => {
    render(
      <>
        <UITable
          columns={[
            { key: "region", label: "Region" },
            { key: "revenue", label: "Revenue" },
          ]}
          rows={[{ region: "APAC", revenue: 42000 }, { region: "EMEA" }]}
          title="Regional Revenue"
        />
        <UITable columns={[{ key: "name", label: "Name" }]} rows={[]} title="Empty Table" />
      </>,
    );

    expect(screen.getByText("Regional Revenue")).toBeTruthy();
    expect(screen.getByText("APAC")).toBeTruthy();
    expect(screen.getByText("42000")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText("No rows")).toBeTruthy();
  });
});

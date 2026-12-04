# 0004: Generative UI as typed, tool-bound components

Status: Proposed.

## Context

Agents increasingly need to show more than text: charts, tables, forms, approvals, and live data
cards.

Existing declarative-UI protocols, where an agent streams a component tree and the client renders
it from an allowlisted catalog, are one way to do this. We chose not to adopt one as a wire
protocol:

- Such specs are still evolving, and tracking one would be ongoing maintenance against
  `anvia.client.v3`, which is stable.
- Nothing in Anvia asks for agent-composed layouts. Typical needs are a handful of well-designed
  widgets, where schema-validated props are more reliable than a model-invented component tree.
- A generic catalog (Text, Button, Card) cannot express Anvia's own components (sandbox desktop,
  graph explorer).

Anvia already has the plumbing. A tool call reaches the client as a `tool` part whose input streams
as it is produced, and tools already support approval and suspend/resume through interactions.

"Generative UI" spans three levels:

1. **Tool-to-component:** the model picks a component and fills its props, or calls a data-backed
   tool whose output renders a component.
2. **Composed:** the model arranges layout primitives into a tree.
3. **Open-ended:** the model writes code that runs in a sandboxed iframe.

## Decision

Build level 1 now, shaped so level 2 is an additive follow-up, and leave level 3 as a separate
feature. Do not adopt an external UI wire protocol now.

1. **UI is a view of a tool call, not a new stream part.** The client renders the existing `tool`
   part (`UIToolMessagePart`). No change to `anvia.client.v3`, the reducer, persistence, replay, or
   memory.
2. **One tool per component for level 1.** Each component is its own tool with a small input schema,
   which models call more reliably and which needs no recursive union.
3. **Same vocabulary as `createTool`.** Options keep `createTool`'s names and meaning: `name`
   (inferred as a string literal), `description`, `inputSchema`, `outputSchema`, `examples`,
   `handler`, `requiresApproval`.
4. **Declaration and implementation are separate.** `defineUITool` is a pure, typed declaration
   (following the repository's `define*` convention, as in `defineMetric` and
   `defineGuardrailPolicy`): no handler, no React, and no `createTool` runtime imports, so client
   bundles tree-shake cleanly. `createUITool` builds a runtime `Tool` from it (following the
   `create*` convention, as in `createTool` and `createQuestionTool`).
5. **Both display-only and data-backed UI tools are first-class.**
   - **Display-only UI tools** omit `outputSchema` (defaulting to `z.string()`). Display data lives
     in the tool `input`, and `createUITool` supplies a default handler that returns a steering
     acknowledgement (`"Rendered to the user. Do not repeat the full data in text; summarize only
key takeaways if needed."`) so the model does not narrate the entire chart or table verbatim.
   - **Data-backed UI tools** declare an explicit `outputSchema` (for example `get_weather` or
     `run_sql`). `createUITool` requires a `handler` at the type level, and the client renders from
     validated `output` once `output-available` arrives—avoiding a second model turn to re-emit
     fetched data as input.
6. **Client-side runtime validation is mandatory.** In the client reducer, `tool_call_end` places
   raw `JsonValue` into `part.input` when `state` becomes `"input-available"`, before server-side
   validation succeeds (and `state: "error"` may also hold invalid input). `createToolUIRenderer`
   validates `part.input` with `inputSchema.safeParse` (and `part.output` with `outputSchema.safeParse`
   when present) before passing typed data to a renderer. Invalid payloads transition to a typed
   `"invalid"` state instead of crashing React.
7. **Rendering follows the existing render-function pattern.** `MessagePrimitive.Tool` already takes
   a `(part) => ReactNode` child. `createToolUIRenderer` returns such a function, checked against
   the declarations so a missing renderer fails to compile. Renderers receive a discriminated state
   union (`streaming`, `ready`, `complete`, `error`, `invalid`) with validated `input`/`output` plus
   the underlying `part`. A tool without a matching declaration returns `null`, so the caller falls
   back to the default tool display. Renderers can be composed across feature modules via
   `composeToolUIRenderers`.
8. **Streaming input is a raw string.** While `state` is `"input-streaming"`, the client reducer holds
   `input` as the concatenated JSON text, and no partial-JSON parsing exists. Renderers show a
   loading state until `"ready"` (`input-available`) or `"complete"` (`output-available`).
   Progressive rendering of partial input is a non-goal.
9. **Channel-aware registration.** Because UI tools are regular `Tool` instances, servers only
   attach them to `agent.tools` for UI-capable clients and omit them on headless, CLI, or chat-only
   channels so the model responds in text.
10. **Error boundary isolation.** Rendered widgets should be isolated behind a React error boundary
    (provided as a lightweight option or documented wrapper) so a buggy custom widget degrades to
    raw tool content rather than crashing the transcript.
11. **Agent-resuming interactive components are phase 2.** See below.

### Proposed API

```ts
// ui.ts: imported by server and client. Pure declaration; no handler, no React.
import { defineUITool } from "@anvia/core/ui";
import { z } from "zod";

// Display-only UI tool (outputSchema omitted -> defaults to z.string())
export const showChart = defineUITool({
  name: "show_chart",
  description: "Show a line or bar chart to the user.",
  inputSchema: z.object({
    kind: z.enum(["line", "bar"]),
    title: z.string(),
    series: z.array(z.object({ label: z.string(), values: z.array(z.number()) })),
  }),
  examples: [{ input: { kind: "bar", title: "Signups", series: [] } }],
});

// Data-backed UI tool (explicit outputSchema -> handler required on server)
export const getWeather = defineUITool({
  name: "get_weather",
  description: "Fetch and display current weather for a city.",
  inputSchema: z.object({ city: z.string() }),
  outputSchema: z.object({
    city: z.string(),
    tempC: z.number(),
    condition: z.string(),
  }),
});
```

```ts
// server.ts: returns normal Tool instances
import { createUITool } from "@anvia/core/ui";
import { getWeather, showChart } from "./ui";

const chartTool = createUITool(showChart); // default steering acknowledgement handler
const savedChart = createUITool(showChart, {
  handler: (args) => saveAndAcknowledge(args),
  requiresApproval: false,
});

const weatherTool = createUITool(getWeather, {
  handler: ({ city }) => fetchWeather(city),
});

createAgent({ model, tools: [chartTool, weatherTool] });
createToolkit({ name: "ui", tools: [chartTool, weatherTool] });
```

```tsx
// client.tsx
import { createToolUIRenderer, MessagePrimitive } from "@anvia/react";
import { getWeather, showChart } from "./ui";

const renderToolUI = createToolUIRenderer([showChart, getWeather], {
  show_chart: (state) => {
    switch (state.status) {
      case "streaming":
        return <ChartSkeleton />;
      case "invalid":
      case "error":
        return <ChartError message={state.error.message} />;
      case "ready":
      case "complete":
        return <Chart {...state.input} />;
    }
  },
  get_weather: (state) => {
    if (state.status === "streaming" || state.status === "ready") {
      return <WeatherSkeleton city={state.status === "ready" ? state.input.city : undefined} />;
    }
    if (state.status === "invalid" || state.status === "error") {
      return <WeatherError message={state.error.message} />;
    }
    return <WeatherCard {...state.output} />;
  },
});

<MessagePrimitive.Tool>
  {(part) => renderToolUI(part) ?? <DefaultToolContent />}
</MessagePrimitive.Tool>;
```

`createUITool` delegates to `createTool`, so approvals, toolkits, timeouts, hooks, and observers
work unchanged.

### Interactivity tiers (phase 1 vs phase 2)

Interactivity falls into three tiers; only the third requires core runtime changes:

1. **Local UI state (phase 1):** sorting/filtering a table, toggling chart series, copying values.
   Handled entirely in React state inside the widget.
2. **Conversational actions (phase 1):** buttons inside a widget that send a follow-up user turn
   (for example `"Compare with Q2"`) via `useChatContext().sendMessage(...)`.
3. **Agent-resuming forms (phase 2):** suspending an in-flight tool call to collect structured input
   and resume the same turn. Today the interaction union is closed (`tool-approval` and
   `tool-question`), and the runtime hardcodes `isQuestionTool` in its resume path.
   `createQuestionTool` (`ask_user`) already covers choices and free text. A generic form that
   returns arbitrary values would need:
   - a new interaction kind following the existing naming (for example `tool-response`);
   - a `requires*` option in the style of `requiresApproval` (for example `requiresResponse`), with
     the submitted value validated against `outputSchema`;
   - a resume path in the runtime beside the question one.

Before starting phase 2, verify that `ask_user` plus tiers 1 and 2 do not already cover the real
cases.

### Package placement

| Piece                                               | Package                                                                                                                                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `defineUITool`, `createUITool`                      | `@anvia/core`, new subpath `@anvia/core/ui` (build entry and `exports` updated). `defineUITool` stays pure with no `createTool` runtime import so client bundles tree-shake cleanly. |
| `createToolUIRenderer`, `composeToolUIRenderers`    | `@anvia/react`. Validates via a structural `safeParse` interface (matching `ClientDataSchema` in `@anvia/client`) so `@anvia/react` adds no `zod` runtime dependency.                |
| Starter components (chart, table)                   | `@anvia/react` optional subpath or `anvia ui` CLI components, so users own and restyle them                                                                                          |
| Ready-made toolkit                                  | `@anvia/extensions/tools/ui`, shaped like `tools/datetime`: a factory returning `Toolkit` through `createToolkit`, with `ToolkitOptions<ToolName>` and default instructions          |
| Transcript rendering and raw-input/output inspector | `@anvia/studio` (with a toggle between rendered UI and raw tool payload)                                                                                                             |

`@anvia/client` has no `zod` dependency, so it is not the home for definitions. `@anvia/extensions`
is server-oriented, so shared declarations do not live there. No new published package until the
pieces outgrow these homes.

### Dependencies

No new runtime dependencies in core, client, or react. Starter chart components draw SVG rather than
adding a charting library; users supply their own renderer through `createToolUIRenderer`.

### Sandbox

Not required. UI tools return validated data rendered by our own components; no agent-written code
runs. A sandbox only matters for level 3 (agent writes an app, previewed in a sandboxed iframe or an
`@anvia/sandbox` port) and for registry components that display a sandbox (desktop, terminal).

### Level 2 compatibility

Two constraints are applied now so level 2 is additive:

- **Keep UI components pure and presentational.** Components accept domain props only (no
  `UIToolMessagePart`, no `toolCallId`, and no assumption that they are top-level chat bubbles).
  `createToolUIRenderer` is a thin adapter, so a future level 2 tree renderer can mount the exact
  same components.
- **Design container props to accept child nodes later** without breaking existing level 1 schemas.

Level 2 then adds layout primitives (`stack`, `grid`, `card`, `text`), a single `compose_ui` tool
alongside the per-component tools, a depth and node-count cap, and a tree renderer. Prefer a **flat
node list with ID references** (`{ rootId, nodes: [...] }`) over recursive `$ref` schemas so level 2
works reliably across OpenAI strict mode, Anthropic, and Gemini while keeping the door open for
progressive tree rendering.

## Open questions

- **Model token budget for data-backed UI tools.** Today a tool's `output` goes to both the model
  and the client. If large UI payloads bloat context windows, evaluate a split between
  model-visible summary and client-visible UI payload later.
- **UI not tied to a tool call.** This design has no proactive surface. If one is needed, add a `ui`
  data part later; the `data` part type already exists.
- **Interactive components.** Whether `ask_user` plus local state and `sendMessage` actions are
  enough, or phase 2 needs a `tool-response` interaction kind.
- **Interop with external UI protocols.** Revisit if users need to render UI from third-party
  agents. It can be added as a renderer or an adapter without changing this design.

## Consequences

- Type-safe and runtime-validated from model to pixel, with no new protocol surface to version.
- Supports both model-authored display widgets and server-fetched tool-result UI without forcing
  redundant model turns.
- Persistence, replay, and approval work immediately because UI rides on tool parts.
- Agents cannot invent layouts until level 2, which is deliberate for reliability and design
  quality.
- The public `@anvia/core/ui` API shape needs care; ship it as experimental under a minor changeset.

## First slice

1. `@anvia/core/ui`: `defineUITool`, `createUITool`, tests (including browser tree-shaking check).
2. `@anvia/react`: `createToolUIRenderer`, `composeToolUIRenderers`, tests (covering streaming,
   ready, complete, error, and invalid-payload states).
3. Studio transcript rendering for UI tool parts with rendered/raw toggle.
4. Two display components (chart, table) and one cookbook example.
5. Docs and changesets.

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Agent } from "../src/agent/agent";
import {
  type CompletionModel,
  type CompletionModelStreamEvent,
  type CompletionRequest,
  type CompletionResponse,
  type StreamingCompletionModel,
  Usage,
} from "../src/completion";
import { createTool, createToolkit } from "../src/tool";
import {
  a2uiComponentsToComposedNodes,
  a2uiToAnviaSurfaceEvents,
  ANVIA_UI_CATALOG_METADATA_KEY,
  ANVIA_UI_SURFACE_EVENT,
  anviaSurfaceToA2UIMessages,
  applyA2UIMessages,
  applyUISurfaceEvent,
  composedNodesToA2UIComponents,
  createComposeUITool,
  createUICatalogMetadata,
  createUISurfaceDataEvent,
  createUITool,
  defineComposeUITool,
  defineUITool,
  emitUISurface,
  evaluateFieldChecks,
  filterToolsForUICatalog,
  isA2UIMessage,
  isUISurfaceEvent,
  parsePartialComposedUITree,
  readUICatalogFromMetadata,
  resolveBoundProps,
  resolveBoundValue,
  resolveJsonPointer,
  setJsonPointer,
  showTable,
  type UISurfaceState,
  validateComposedUITree,
} from "../src/ui/index";

describe("formatModelOutput (model-vs-UI payload split)", () => {
  it("sends full output on tool_result stream event while giving model compact summary", async () => {
    const runSql = defineUITool({
      name: "run_sql",
      description: "Run a read-only analytics query.",
      inputSchema: z.object({ query: z.string() }),
      outputSchema: z.object({
        rows: z.array(z.object({ region: z.string(), revenue: z.number() })),
      }),
    });

    const requests: CompletionRequest[] = [];
    let calls = 0;

    const model: CompletionModel & StreamingCompletionModel = {
      provider: "test",
      modelId: "mock-split",
      capabilities: {
        streaming: true,
        tools: true,
        toolChoice: true,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request: CompletionRequest): Promise<CompletionResponse> {
        requests.push(request);
        calls += 1;

        if (calls === 1) {
          return {
            choice: [
              {
                type: "tool-call",
                toolCallId: "call_sql_1",
                toolName: "run_sql",
                input: { query: "SELECT region, revenue FROM sales" },
              },
            ],
            usage: Usage.empty(),
            rawResponse: {},
          };
        }

        return {
          choice: [{ type: "text", text: "Top region is APAC." }],
          usage: Usage.empty(),
          rawResponse: {},
        };
      },
      async *streamCompletion(
        request: CompletionRequest,
      ): AsyncIterable<CompletionModelStreamEvent> {
        const response = await this.completion(request);
        yield { type: "final", response };
      },
    };

    const sqlTool = createUITool(runSql, {
      handler: () => ({
        rows: [
          { region: "APAC", revenue: 42_000 },
          { region: "EMEA", revenue: 31_000 },
          { region: "AMER", revenue: 28_000 },
        ],
      }),
      formatModelOutput: (output) =>
        `Returned ${output.rows.length} rows; top region ${output.rows[0]?.region}.`,
    });

    const toolkit = createToolkit({ name: "analytics", tools: [sqlTool] }, { timeoutMs: 5_000 });
    const agent = new Agent({ id: "analytics-agent", model, tools: [toolkit] });

    const streamEvents: unknown[] = [];
    for await (const event of agent.stream({ prompt: "Show sales by region" })) {
      streamEvents.push(event);
    }

    const toolResultEvent = streamEvents.find(
      (event): event is { type: "tool_result"; output: { type: string; value: unknown } } =>
        typeof event === "object" &&
        event !== null &&
        (event as { type?: unknown }).type === "tool_result",
    );

    expect(toolResultEvent?.output).toEqual({
      type: "json",
      value: {
        rows: [
          { region: "APAC", revenue: 42_000 },
          { region: "EMEA", revenue: 31_000 },
          { region: "AMER", revenue: 28_000 },
        ],
      },
    });

    const secondRequest = requests[1];
    const lastToolMessage = JSON.stringify(secondRequest?.chatHistory?.at(-1));
    expect(lastToolMessage).toContain("Returned 3 rows; top region APAC.");
    expect(lastToolMessage).not.toContain("31000");
  });

  it("does not run formatModelOutput when a tool approval is rejected", async () => {
    const guarded = defineUITool({
      name: "guarded_sql",
      description: "Guarded query.",
      inputSchema: z.object({ query: z.string() }),
      outputSchema: z.object({ rows: z.array(z.string()) }),
      requiresApproval: true,
    });

    let formatterCalls = 0;
    const tool = createUITool(guarded, {
      handler: () => ({ rows: ["a"] }),
      formatModelOutput: (output) => {
        formatterCalls += 1;
        return `rows=${output.rows.length}`;
      },
    });

    let calls = 0;
    const model: CompletionModel = {
      provider: "test",
      modelId: "mock-deny",
      capabilities: {
        streaming: false,
        tools: true,
        toolChoice: true,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(): Promise<CompletionResponse> {
        calls += 1;

        if (calls === 1) {
          return {
            choice: [
              {
                type: "tool-call",
                toolCallId: "call_deny",
                toolName: "guarded_sql",
                input: { query: "DROP TABLE x" },
              },
            ],
            usage: Usage.empty(),
            rawResponse: {},
          };
        }

        return {
          choice: [{ type: "text", text: "Denied." }],
          usage: Usage.empty(),
          rawResponse: {},
        };
      },
    };

    const agent = new Agent({ id: "deny-agent", model, tools: [tool] });
    const first = await agent.generate({ prompt: "Run query" });
    expect(first.type).toBe("interaction");

    if (first.type !== "interaction") return;

    const resumed = await agent.generate({
      continuation: first.continuation,
      response: { type: "tool-approval", approved: false, reason: "Not permitted" },
    });
    expect(resumed.type).toBe("response");
    expect(formatterCalls).toBe(0);
  });
});

describe("data binding and declarative validation", () => {
  it("resolves and immutably sets RFC 6901 JSON pointers, array append '-', and blocks DoS/pollution", () => {
    const data = {
      metrics: { revenue: 125_000, "a/b~c": "escaped" },
      items: [{ name: "Alpha" }, { name: "Beta" }],
    };

    expect(resolveJsonPointer(data, "/metrics/revenue")).toBe(125_000);
    expect(resolveJsonPointer(data, "/metrics/a~1b~0c")).toBe("escaped");
    expect(resolveJsonPointer(data, "/items/1/name")).toBe("Beta");
    expect(resolveJsonPointer(data, "/items/")).toBeUndefined();
    expect(resolveJsonPointer(data, "/items/01")).toBeUndefined();
    expect(resolveJsonPointer(data, "/__proto__/polluted")).toBeUndefined();

    const updated = setJsonPointer(data, "/metrics/revenue", 150_000);
    expect(updated.metrics).toEqual({ revenue: 150_000, "a/b~c": "escaped" });
    expect(data.metrics.revenue).toBe(125_000);

    const appended = setJsonPointer(data, "/items/-", { name: "Gamma" });
    expect(appended.items).toEqual([{ name: "Alpha" }, { name: "Beta" }, { name: "Gamma" }]);

    expect(() => setJsonPointer(data, "/items/999999999", { name: "Boom" })).toThrow(RangeError);
    expect(() => setJsonPointer(data, "/__proto__/polluted", true)).toThrow(
      "Forbidden JSON pointer",
    );
  });

  it("rejects extra keys on tool refs, strips __proto__ keys, and guards min/max/ReDoS checks", () => {
    const parsedWithProto = JSON.parse('{"__proto__":{"polluted":true},"ok":"yes"}') as Record<
      string,
      unknown
    >;
    const resolved = resolveBoundProps(parsedWithProto, { data: {} }) as Record<string, unknown>;
    expect(resolved.ok).toBe("yes");
    expect(resolved.polluted).toBeUndefined();

    expect(
      resolveBoundValue(
        { $refToolCallId: "call_sql", extra: 1 },
        { toolOutputs: new Map([["call_sql", "x"]]) },
      ),
    ).toEqual({ $refToolCallId: "call_sql", extra: 1 });

    expect(evaluateFieldChecks(null, [{ rule: "min", value: 5 }])).toBeUndefined();
    expect(evaluateFieldChecks("   ", [{ rule: "min", value: 5 }])).toBeUndefined();
    expect(evaluateFieldChecks("abc", [{ rule: "min", value: 5 }])).toContain("at least 5");
    expect(evaluateFieldChecks(false, [{ rule: "max", value: 5 }])).toContain("at most 5");
    expect(evaluateFieldChecks("a@b..c", [{ rule: "email" }])).toContain("valid email");
    expect(
      evaluateFieldChecks("aaaaaaaaaaaaaaaaaaaa!", [{ rule: "pattern", value: "(a+)+$" }]),
    ).toBe("Invalid validation pattern.");
  });

  it("resolves $path, @index, scoped item paths, and $refToolCallId bindings", () => {
    const toolOutputs = new Map([
      [
        "call_sql",
        {
          columns: [{ key: "region", label: "Region" }],
          rows: [{ region: "APAC" }],
        },
      ],
    ]);

    const context = {
      data: { title: "Sales" },
      item: { label: "Row A" },
      index: 2,
      toolOutputs,
    };

    expect(resolveBoundValue({ $path: "/title" }, context)).toBe("Sales");
    expect(resolveBoundValue({ $path: "label" }, context)).toBe("Row A");
    expect(resolveBoundValue({ $path: "@index" }, context)).toBe(2);
    expect(resolveBoundValue({ $refToolCallId: "call_sql", path: "/rows/0/region" }, context)).toBe(
      "APAC",
    );
    expect(
      resolveBoundProps({ title: { $path: "/title" }, nested: [{ $path: "label" }] }, context),
    ).toEqual({
      title: "Sales",
      nested: ["Row A"],
    });
  });

  it("evaluates declarative field checks", () => {
    expect(evaluateFieldChecks("", [{ rule: "required" }])).toBe("This field is required.");
    expect(evaluateFieldChecks("bad-email", [{ rule: "email" }])).toBe(
      "Enter a valid email address.",
    );
    expect(evaluateFieldChecks("ok@example.com", [{ rule: "email" }])).toBeUndefined();
    expect(evaluateFieldChecks("ab", [{ rule: "minLength", value: 3 }])).toContain("at least 3");
    expect(evaluateFieldChecks("abcd", [{ rule: "maxLength", value: 3 }])).toContain("at most 3");
    expect(evaluateFieldChecks(5, [{ rule: "min", value: 10 }])).toContain("at least 10");
    expect(evaluateFieldChecks(20, [{ rule: "max", value: 10 }])).toContain("at most 10");
    expect(evaluateFieldChecks("abc", [{ rule: "pattern", value: "^[0-9]+$" }])).toContain(
      "required format",
    );
  });
});

describe("partial JSON streaming parser for compose_ui", () => {
  it("extracts rootId, data, and completed nodes from an incomplete JSON stream", () => {
    const chunk =
      '{"rootId":"root","data":{"total":42},"nodes":[{"id":"root","kind":"stack","childIds":["n1","n2"]},{"id":"n1","kind":"text","text":"Hello \\"world\\""},{"id":"n2","kind":"metric","label":"Rev';

    const parsed = parsePartialComposedUITree(chunk);
    expect(parsed).toBeDefined();
    expect(parsed?.complete).toBe(false);
    expect(parsed?.rootId).toBe("root");
    expect(parsed?.data).toEqual({ total: 42 });
    expect(parsed?.nodes).toHaveLength(2);
    expect(parsed?.nodes[1]).toEqual({ id: "n1", kind: "text", text: 'Hello "world"' });
  });

  it("marks complete JSON payloads as complete=true", () => {
    const full = JSON.stringify({
      rootId: "n1",
      nodes: [{ id: "n1", kind: "text", text: "Done" }],
    });
    const parsed = parsePartialComposedUITree(full);
    expect(parsed?.complete).toBe(true);
    expect(parsed?.nodes).toHaveLength(1);
  });
});

describe("expanded compose_ui primitives and interactive compose_ui", () => {
  it("validates metric, badge, divider, tabs, list, actions, form inputs, and data bindings", () => {
    const compose = defineComposeUITool({
      components: [showTable],
      outputSchema: z.object({ email: z.string().email(), approved: z.boolean() }),
    });

    const tree = {
      rootId: "root",
      data: {
        revenue: "$1.2M",
        items: [{ name: "APAC" }, { name: "EMEA" }],
      },
      nodes: [
        {
          id: "root",
          kind: "stack" as const,
          childIds: ["m1", "b1", "d1", "tabs1", "email1", "chk1", "btn1"],
        },
        {
          id: "m1",
          kind: "metric" as const,
          label: "ARR",
          value: { $path: "/revenue" },
          trend: "up" as const,
        },
        { id: "b1", kind: "badge" as const, text: "Live", tone: "success" as const },
        { id: "d1", kind: "divider" as const, label: "Details" },
        {
          id: "tabs1",
          kind: "tabs" as const,
          tabs: [
            { id: "t-list", label: "Regions", childId: "list1" },
            { id: "t-table", label: "Raw", childId: "tbl1" },
          ],
        },
        {
          id: "list1",
          kind: "list" as const,
          itemsPath: "/items",
          itemTemplateId: "item-text",
        },
        { id: "item-text", kind: "text" as const, text: { $path: "name" } },
        {
          id: "tbl1",
          kind: "show_table" as const,
          props: { $refToolCallId: "call_sql" },
        },
        {
          id: "email1",
          kind: "input" as const,
          name: "email",
          label: "Email",
          inputType: "email" as const,
          checks: [{ rule: "required" as const }, { rule: "email" as const }],
        },
        {
          id: "chk1",
          kind: "checkbox" as const,
          name: "approved",
          label: "Confirm",
          checks: [{ rule: "required" as const }],
        },
        {
          id: "btn1",
          kind: "button" as const,
          label: "Submit",
          variant: "primary" as const,
          action: { type: "submit_form" as const },
        },
      ],
    };

    expect(compose.inputSchema.safeParse(tree).success).toBe(true);

    const interactiveTool = createComposeUITool(compose, { requiresResponse: true });
    expect(interactiveTool.requiresResponse).toBe(true);

    expect(
      validateComposedUITree({
        rootId: "tabs1",
        nodes: [{ id: "tabs1", tabs: [{ childId: "missing" }] }],
      }),
    ).toContain("does not exist");

    expect(
      validateComposedUITree({
        rootId: "list1",
        nodes: [{ id: "list1", itemTemplateId: "missing-tpl" }],
      }),
    ).toContain("does not exist");
  });
});

describe("mutable UI surfaces, catalog negotiation, and A2UI v1.0 interop", () => {
  it("reduces surface create, update_components, update_data, and delete events", () => {
    const createEvent = {
      op: "create" as const,
      surfaceId: "dash-1",
      rootId: "root",
      nodes: [
        { id: "root", kind: "stack", childIds: ["t1"] },
        { id: "t1", kind: "text", text: { $path: "/status" } },
      ],
      data: { status: "Loading" },
    };

    expect(isUISurfaceEvent(createEvent)).toBe(true);
    expect(createUISurfaceDataEvent(createEvent).name).toBe(ANVIA_UI_SURFACE_EVENT);

    let surfaces = applyUISurfaceEvent(new Map<string, UISurfaceState>(), createEvent);
    expect(surfaces.get("dash-1")?.data).toEqual({ status: "Loading" });

    surfaces = applyUISurfaceEvent(surfaces, {
      op: "update_data",
      surfaceId: "dash-1",
      path: "/status",
      value: "Ready",
    });
    expect(surfaces.get("dash-1")?.data).toEqual({ status: "Ready" });

    surfaces = applyUISurfaceEvent(surfaces, {
      op: "update_components",
      surfaceId: "dash-1",
      nodes: [{ id: "t1", kind: "text", text: "Updated" }],
    });
    expect(surfaces.get("dash-1")?.nodes.find((n) => n.id === "t1")).toEqual({
      id: "t1",
      kind: "text",
      text: "Updated",
    });

    surfaces = applyUISurfaceEvent(surfaces, { op: "delete", surfaceId: "dash-1" });
    expect(surfaces.size).toBe(0);
  });

  it("advertises and filters tools using UI catalog metadata", () => {
    const metadata = createUICatalogMetadata({
      tools: ["show_chart"],
      components: ["show_chart"],
      surfaces: true,
      a2ui: true,
    });
    expect(metadata[ANVIA_UI_CATALOG_METADATA_KEY]).toBeDefined();

    const parsed = readUICatalogFromMetadata(metadata);
    expect(parsed).toEqual({
      tools: ["show_chart"],
      components: ["show_chart"],
      surfaces: true,
      a2ui: true,
    });

    const searchTool = createTool({
      name: "search_docs",
      description: "Search docs.",
      inputSchema: z.object({ q: z.string() }),
      handler: () => "ok",
    });
    const chartTool = createUITool(
      defineUITool({
        name: "show_chart",
        description: "Show chart",
        inputSchema: z.object({ title: z.string() }),
      }),
    );
    const tableTool = createUITool(showTable);
    const uiNames = new Set(["show_chart", "show_table"]);

    expect(
      filterToolsForUICatalog([searchTool, chartTool, tableTool], uiNames, parsed).map(
        (t) => t.name,
      ),
    ).toEqual(["search_docs", "show_chart"]);

    expect(
      filterToolsForUICatalog([searchTool, chartTool, tableTool], uiNames, undefined).map(
        (t) => t.name,
      ),
    ).toEqual(["search_docs"]);
  });

  it("round-trips A2UI v1.0 messages and components cleanly", () => {
    const a2uiMessages = [
      {
        createSurface: {
          surfaceId: "booking",
          catalogId: "basic-v1",
          rootId: "col",
          dataModel: { guest: { email: "" } },
          components: [
            { id: "col", component: "Column", children: ["heading", "emailField", "submitBtn"] },
            { id: "heading", component: "Text", text: "Reserve Table", variant: "h2" },
            {
              id: "emailField",
              component: "TextField",
              label: "Email",
              variant: "email",
              value: { "@path": "/guest/email" },
              checks: [{ call: "required", message: "Email needed" }, { call: "email" }],
            },
            {
              id: "submitBtn",
              component: "Button",
              label: "Confirm",
              primary: true,
              action: { event: { name: "submit" } },
            },
          ],
        },
      },
      {
        updateDataModel: {
          surfaceId: "booking",
          path: "/guest/email",
          value: "ada@example.com",
        },
      },
    ];

    expect(a2uiMessages.every(isA2UIMessage)).toBe(true);

    const events = a2uiToAnviaSurfaceEvents(a2uiMessages);
    expect(events).toHaveLength(2);

    const surfaces = applyA2UIMessages(new Map(), a2uiMessages);
    const surface = surfaces.get("booking");
    expect(surface).toBeDefined();
    expect(surface?.data).toEqual({ guest: { email: "ada@example.com" } });

    const emailNode = surface?.nodes.find((n) => n.id === "emailField");
    expect(emailNode).toMatchObject({
      id: "emailField",
      kind: "input",
      inputType: "email",
      bindPath: "/guest/email",
      checks: [{ rule: "required", message: "Email needed" }, { rule: "email" }],
    });

    if (surface !== undefined) {
      const roundTripped = anviaSurfaceToA2UIMessages(surface);
      expect(roundTripped).toHaveLength(1);
      const created = roundTripped[0];
      expect(created && "createSurface" in created).toBe(true);
      const backToNodes = a2uiComponentsToComposedNodes(
        composedNodesToA2UIComponents(surface.nodes),
      );
      expect(backToNodes.map((n) => n.kind)).toEqual(["stack", "text", "input", "button"]);
    }
  });

  it("rejects malformed surface and A2UI wire payloads and round-trips grid/metric/badge/actions", () => {
    expect(isA2UIMessage({ updateComponents: {} })).toBe(false);
    expect(isA2UIMessage({ createSurface: { surfaceId: "s1", components: [null] } })).toBe(false);
    expect(isA2UIMessage({ createSurface: undefined, deleteSurface: { surfaceId: "s1" } })).toBe(
      true,
    );
    expect(
      a2uiToAnviaSurfaceEvents([
        { createSurface: undefined, deleteSurface: { surfaceId: "s1" } } as unknown as never,
      ]),
    ).toEqual([{ op: "delete", surfaceId: "s1" }]);

    const backToNodes = a2uiComponentsToComposedNodes(
      composedNodesToA2UIComponents([
        { id: "pw", kind: "input", name: "secret", label: "Password", inputType: "password" },
      ]),
    );
    expect(backToNodes[0]).toMatchObject({ id: "pw", kind: "input", inputType: "password" });
    const a2uiSecret = composedNodesToA2UIComponents(backToNodes)[0];
    expect(a2uiSecret).toMatchObject({ component: "TextField", variant: "obscured" });
    expect(
      a2uiComponentsToComposedNodes([
        { id: "pw2", component: "TextField", variant: "obscured", label: "PIN" },
      ])[0],
    ).toMatchObject({ id: "pw2", kind: "input", inputType: "password" });

    expect(isUISurfaceEvent({ op: "create", surfaceId: "s1", rootId: "r", nodes: [null] })).toBe(
      false,
    );
    expect(
      isUISurfaceEvent({ op: "update_data", surfaceId: "s1", path: "/__proto__/x", value: 1 }),
    ).toBe(false);

    const nodes = [
      { id: "g1", kind: "grid" as const, columns: 3 as const, childIds: ["m1", "b1", "btn1"] },
      {
        id: "m1",
        kind: "metric" as const,
        label: "ARR",
        value: { $path: "/arr" },
        change: "+12%",
        trend: "up" as const,
      },
      { id: "b1", kind: "badge" as const, text: "Healthy", tone: "success" as const },
      {
        id: "btn1",
        kind: "button" as const,
        label: "Save",
        variant: "primary" as const,
        action: { type: "submit_form" as const, formId: "checkout" },
      },
    ];
    const roundTripped = a2uiComponentsToComposedNodes(composedNodesToA2UIComponents(nodes));
    expect(roundTripped).toEqual(nodes);
  });

  it("streams live UI surface updates directly from tool handlers via emitUISurface and attaches default compose_ui examples", async () => {
    const syncJob = defineUITool({
      name: "sync_job",
      description: "Run sync.",
      inputSchema: z.object({ id: z.string() }),
      outputSchema: z.object({ ok: z.boolean() }),
    });

    const syncTool = createUITool(syncJob, {
      handler: async ({ id }, context) => {
        await emitUISurface(
          context,
          {
            op: "create",
            surfaceId: id,
            rootId: "m1",
            nodes: [{ id: "m1", kind: "metric", label: "Progress", value: { $path: "/pct" } }],
            data: { pct: "50%" },
          },
          { transient: true },
        );
        return { ok: true };
      },
    });

    let calls = 0;
    const model: CompletionModel & StreamingCompletionModel = {
      provider: "test",
      modelId: "mock-surface",
      capabilities: {
        streaming: true,
        tools: true,
        toolChoice: true,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(): Promise<CompletionResponse> {
        calls += 1;

        if (calls === 1) {
          return {
            choice: [
              {
                type: "tool-call",
                toolCallId: "call_sync",
                toolName: "sync_job",
                input: { id: "job-1" },
              },
            ],
            usage: Usage.empty(),
            rawResponse: {},
          };
        }

        return {
          choice: [{ type: "text", text: "Done." }],
          usage: Usage.empty(),
          rawResponse: {},
        };
      },
      async *streamCompletion(
        request: CompletionRequest,
      ): AsyncIterable<CompletionModelStreamEvent> {
        yield { type: "final", response: await this.completion(request) };
      },
    };

    const agent = new Agent({ id: "surface-agent", model, tools: [syncTool] });
    const events: unknown[] = [];
    for await (const event of agent.stream({ prompt: "Sync" })) {
      events.push(event);
    }

    const dataEvent = events.find(
      (event): event is { type: "data"; name: string; transient?: boolean; data: unknown } =>
        typeof event === "object" &&
        event !== null &&
        (event as { type?: unknown }).type === "data",
    );
    expect(dataEvent?.name).toBe(ANVIA_UI_SURFACE_EVENT);
    expect(dataEvent?.transient).toBe(true);

    const withExamples = defineComposeUITool();
    expect(withExamples.examples?.length).toBe(1);
    const toolDef = await createComposeUITool(withExamples).definition("");
    expect(toolDef.description).toContain("Examples:");
    expect(toolDef.description).toContain("$path");

    const withoutExamples = defineComposeUITool({ examples: false });
    expect(withoutExamples.examples).toBeUndefined();
  });

  it("strips explicit undefined fields in emitUISurface, rejects non-JSON payloads, and clones emitted data", async () => {
    const emitted: unknown[] = [];
    const mutable = { pct: "10%" };

    await emitUISurface(
      {
        emitData(event) {
          emitted.push(structuredClone(event));
        },
      },
      {
        op: "create",
        surfaceId: "s1",
        rootId: "t1",
        nodes: [{ id: "t1", kind: "text", text: "Hi", variant: undefined }],
        data: mutable,
        catalogId: undefined,
      },
    );

    mutable.pct = "mutated";
    expect(emitted).toHaveLength(1);
    expect((emitted[0] as { data: { data: { pct: string } } }).data.data.pct).toBe("10%");

    await expect(
      emitUISurface(undefined, {
        op: "update_data",
        surfaceId: "s1",
        path: "/bad",
        value: Number.NaN as unknown as number,
      }),
    ).rejects.toThrow("strict JSON");

    await expect(
      emitUISurface(undefined, {
        op: "update_data",
        surfaceId: "s1",
        path: "/date",
        value: new Date() as unknown as string,
      }),
    ).rejects.toThrow("strict JSON");

    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    await expect(
      emitUISurface(undefined, {
        op: "update_data",
        surfaceId: "s1",
        path: "/cycle",
        value: cyclic as unknown as string,
      }),
    ).rejects.toThrow("strict JSON");

    await expect(
      emitUISurface(undefined, {
        op: "update_data",
        surfaceId: "s1",
        path: "/missing",
        value: undefined as unknown as string,
      }),
    ).rejects.toThrow("Invalid UI surface event");
  });
});

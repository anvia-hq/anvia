import type { JsonObject } from "@anvia/core/completion";
import type { McpServer, McpTool } from "@anvia/core/mcp";
import {
  createTool,
  createToolkit,
  normalizeToolResultOutput,
  ToolOutput,
  type AnyTool,
} from "@anvia/core/tool";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  codeMode,
  jsonSchemaToTsType,
  toJsIdentifier,
  type CodeModeExecutor,
  type CodeModeToolCallEvent,
} from "../src/tools/code-mode";
import { quickJsExecutor } from "../src/tools/code-mode/quickjs";

function makeMcpTool(options: {
  serverName: string;
  remoteName: string;
  description?: string;
  parameters?: JsonObject;
  requiresApproval?: boolean;
  handler: (args: Record<string, unknown>) => unknown | Promise<unknown>;
}): McpTool {
  const exposedName = `${options.serverName}_${options.remoteName}`;
  const parameters: JsonObject = options.parameters ?? {
    type: "object",
    properties: {},
    additionalProperties: false,
  };

  return {
    name: exposedName,
    requiresApproval: options.requiresApproval ? true : undefined,
    mcp: {
      serverName: options.serverName,
      remoteName: options.remoteName,
    },
    definition() {
      return {
        name: exposedName,
        description: options.description ?? "",
        parameters,
      };
    },
    parseInput(args) {
      if (typeof args !== "object" || args === null || Array.isArray(args)) {
        throw new TypeError("MCP tool arguments must be a JSON object.");
      }

      return args;
    },
    async call(args) {
      const value = await options.handler(args as Record<string, unknown>);
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return ToolOutput.content([{ type: "text", text }]);
    },
  };
}

function makeMcpServer(name: string, tools: readonly McpTool[]): McpServer {
  return { name, tools };
}

function getTool(kit: ReturnType<typeof codeMode>, name: string): AnyTool {
  const found = kit.tools.find((t) => t.name === name);

  if (found === undefined) {
    throw new Error(`Missing tool "${name}" in toolkit.`);
  }

  return found;
}

describe("code-mode schema-to-ts", () => {
  it("converts JSON schemas into compact TypeScript types", () => {
    expect(
      jsonSchemaToTsType({
        type: "object",
        properties: {
          owner: { type: "string" },
          limit: { type: "integer" },
          state: { enum: ["open", "closed"] },
          tags: { type: "array", items: { type: "string" } },
          nullable: { type: ["string", "null"] },
          "kebab-key": { type: "boolean" },
        },
        required: ["owner"],
      }),
    ).toBe(
      '{ owner: string; limit?: number; state?: "open" | "closed"; tags?: string[]; nullable?: string | null; "kebab-key"?: boolean }',
    );

    expect(jsonSchemaToTsType({ anyOf: [{ type: "string" }, { type: "number" }] })).toBe(
      "string | number",
    );
    expect(jsonSchemaToTsType({ const: "v1" })).toBe('"v1"');
    expect(jsonSchemaToTsType({ type: "object", additionalProperties: { type: "number" } })).toBe(
      "Record<string, number>",
    );
    expect(
      jsonSchemaToTsType({
        type: "array",
        prefixItems: [{ type: "string" }, { type: "number" }],
      }),
    ).toBe("[string, number]");
    expect(jsonSchemaToTsType({ const: Number.NaN })).toBe("unknown");
  });

  it("sanitizes identifiers including hyphens, leading digits, and reserved words", () => {
    expect(toJsIdentifier("github-mcp")).toBe("github_mcp");
    expect(toJsIdentifier("123-tool")).toBe("_123_tool");
    expect(toJsIdentifier("delete")).toBe("delete_");
    expect(toJsIdentifier("   ")).toBe("tool");
  });
});

describe("codeMode toolkit", () => {
  const noopExecutor: CodeModeExecutor = {
    async execute(request) {
      return { ok: true, value: request.code, logs: [], durationMs: 1 };
    },
  };

  it("inlines declarations in auto mode below threshold and switches to search above threshold", async () => {
    const github = makeMcpServer("github", [
      makeMcpTool({
        serverName: "github",
        remoteName: "list-issues",
        description: "List repository issues",
        parameters: {
          type: "object",
          properties: {
            repo: { type: "string" },
            state: { enum: ["open", "closed"] },
          },
          required: ["repo"],
        },
        handler: () => [],
      }),
    ]);

    const inlineKit = codeMode({
      executor: noopExecutor,
      servers: [github],
      inlineThreshold: 5,
    });
    expect(inlineKit.tools.map((t) => t.name)).toEqual(["execute_code"]);

    const inlineDef = await getTool(inlineKit, "execute_code").definition("");
    expect(inlineDef.description).toContain("declare namespace mcp");
    expect(inlineDef.description).toContain("namespace github");
    expect(inlineDef.description).toContain(
      'function list_issues(args: { repo: string; state?: "open" | "closed" }): Promise<unknown>;',
    );

    const searchKit = codeMode({
      executor: noopExecutor,
      servers: [github],
      discovery: "search",
    });
    expect(searchKit.tools.map((t) => t.name)).toEqual(["search_tools", "execute_code"]);

    const autoSearchKit = codeMode({
      executor: noopExecutor,
      servers: [github],
      tools: [
        createTool({
          name: "extra_tool",
          description: "Extra helper tool",
          inputSchema: z.object({}),
          handler: () => "ok",
        }),
      ],
      inlineThreshold: 1,
    });
    expect(autoSearchKit.tools.map((t) => t.name)).toEqual(["search_tools", "execute_code"]);

    const searchRes = (await getTool(searchKit, "search_tools").call({
      query: "issues",
    })) as {
      totalTools: number;
      matchCount: number;
      tools: { id: string }[];
      declarations: string;
    };
    expect(searchRes.totalTools).toBe(1);
    expect(searchRes.matchCount).toBe(1);
    expect(searchRes.tools[0]?.id).toBe("mcp.github.list_issues");
    expect(searchRes.declarations).toContain("function list_issues");

    const emptyQuery = (await getTool(searchKit, "search_tools").call({
      query: "",
      limit: 1,
    })) as { matchCount: number; tools: { id: string }[] };
    expect(emptyQuery.matchCount).toBe(1);

    const noMatch = (await getTool(searchKit, "search_tools").call({
      query: "nonexistent_capability_xyz",
    })) as { matchCount: number; tools: { id: string }[]; declarations: string };
    expect(noMatch.matchCount).toBe(0);
    expect(noMatch.tools).toEqual([]);
    expect(noMatch.declarations).toBe("");
  });

  it("enforces approvalPolicy fail-closed by default, with exclude and require_execution_approval options", () => {
    const safeTool = createTool({
      name: "read_item",
      description: "Read an item",
      inputSchema: z.object({ id: z.string() }),
      handler: ({ id }) => ({ id }),
    });
    const dangerousTool = createTool({
      name: "delete_item",
      description: "Delete an item",
      inputSchema: z.object({ id: z.string() }),
      requiresApproval: true,
      handler: ({ id }) => ({ deleted: id }),
    });
    const innerKit = createToolkit({ name: "items", tools: [safeTool, dangerousTool] });

    expect(() => codeMode({ executor: noopExecutor, tools: [innerKit] })).toThrow(
      /requires approval/i,
    );

    const excludedKit = codeMode({
      executor: noopExecutor,
      tools: [innerKit],
      approvalPolicy: "exclude",
    });
    expect(getTool(excludedKit, "execute_code").requiresApproval).toBeUndefined();

    const gatedKit = codeMode({
      executor: noopExecutor,
      tools: [innerKit],
      approvalPolicy: "require_execution_approval",
    });
    expect(getTool(gatedKit, "execute_code").requiresApproval).toBe(true);

    const dynamicApprovalTool = createTool({
      name: "dynamic_op",
      description: "Dynamic approval op",
      inputSchema: z.object({}),
      requiresApproval: () => true,
      handler: () => "ok",
    });
    const reasonApprovalTool = createTool({
      name: "reason_op",
      description: "Reason approval op",
      inputSchema: z.object({}),
      requiresApproval: { reason: "sensitive" },
      handler: () => "ok",
    });

    expect(() => codeMode({ executor: noopExecutor, tools: [dynamicApprovalTool] })).toThrow(
      /requires approval/i,
    );
    expect(() => codeMode({ executor: noopExecutor, tools: [reasonApprovalTool] })).toThrow(
      /requires approval/i,
    );
  });

  it("detects namespace collisions and rejects empty tool catalogs", () => {
    const s1 = makeMcpServer("my-api", [
      makeMcpTool({ serverName: "my-api", remoteName: "ping", handler: () => "ok" }),
    ]);
    const s2 = makeMcpServer("my_api", [
      makeMcpTool({ serverName: "my_api", remoteName: "ping", handler: () => "ok" }),
    ]);

    expect(() => codeMode({ executor: noopExecutor, servers: [s1, s2] })).toThrow(
      /same codeMode namespace/i,
    );
    expect(() => codeMode({ executor: noopExecutor, servers: [], tools: [] })).toThrow(
      /at least one eligible tool/i,
    );
  });

  it("strips markdown code fences, enforces maxCodeChars, and truncates oversized outputs", async () => {
    const kit = codeMode({
      executor: {
        async execute(request) {
          return {
            ok: true,
            value: { codeReceived: request.code, blob: "x".repeat(500) },
            logs: [],
            durationMs: 2,
          };
        },
      },
      tools: [
        createTool({
          name: "ping",
          description: "Ping",
          inputSchema: z.object({}),
          handler: () => "pong",
        }),
      ],
      maxCodeChars: 100,
      maxOutputChars: 120,
    });

    const exec = getTool(kit, "execute_code");
    const res = (await exec.call({
      code: "```js\nreturn 1 + 1;\n```",
    })) as { ok: boolean; truncated: boolean; valuePreview: string };

    expect(res.ok).toBe(true);
    expect(res.truncated).toBe(true);
    expect(res.valuePreview).toContain("return 1 + 1;");

    await expect(exec.call({ code: "x".repeat(101) })).rejects.toThrow(/maximum length/i);
  });
});

describe("quickJsExecutor integration", () => {
  it("orchestrates parallel MCP and regular tool calls, unpacks MCP JSON, and emits onToolCall telemetry", async () => {
    const itemsByRepo: Record<string, { id: number; title: string; open: boolean }[]> = {
      core: [
        { id: 1, title: "Fix crash", open: true },
        { id: 2, title: "Old chore", open: false },
      ],
      cli: [{ id: 3, title: "Add flag", open: true }],
    };

    const github = makeMcpServer("github", [
      makeMcpTool({
        serverName: "github",
        remoteName: "list-issues",
        description: "List issues for a repository",
        parameters: {
          type: "object",
          properties: { repo: { type: "string" } },
          required: ["repo"],
        },
        handler: async ({ repo }) => {
          await new Promise((resolve) => setTimeout(resolve, 10));
          return itemsByRepo[String(repo)] ?? [];
        },
      }),
      makeMcpTool({
        serverName: "github",
        remoteName: "get-code",
        description: "Returns a raw numeric-looking string id",
        handler: () => "00123",
      }),
    ]);

    const formatterTool = createTool({
      name: "format_label",
      description: "Format a label",
      inputSchema: z.object({ title: z.string() }),
      handler: ({ title }) => `[OPEN] ${title}`,
    });

    const events: CodeModeToolCallEvent[] = [];
    const kit = codeMode({
      executor: quickJsExecutor(),
      servers: [github],
      tools: [formatterTool],
      onToolCall: (event) => {
        events.push(event);
      },
    });

    const res = (await getTool(kit, "execute_code").call({
      code: `
        const [coreIssues, cliIssues, code] = await Promise.all([
          mcp.github.list_issues({ repo: "core" }),
          mcp.github.list_issues({ repo: "cli" }),
          mcp.github.get_code({}),
        ]);
        const openIssues = [...coreIssues, ...cliIssues].filter((i) => i.open);
        const labels = [];
        for (const issue of openIssues) {
          labels.push(await tools.format_label({ title: issue.title }));
        }
        console.log("processed", labels.length);
        return { labels, code, codeType: typeof code };
      `,
    })) as {
      ok: boolean;
      value: { labels: string[]; code: string; codeType: string };
      logs: { level: string; message: string }[];
      toolCalls: number;
    };

    expect(res.ok).toBe(true);
    expect(res.value).toEqual({
      labels: ["[OPEN] Fix crash", "[OPEN] Add flag"],
      code: "00123",
      codeType: "string",
    });
    expect(res.logs).toEqual([{ level: "log", message: "processed 2" }]);
    expect(res.toolCalls).toBe(5);
    expect(events).toHaveLength(5);
    expect(events.every((e) => e.ok)).toBe(true);
  });

  it("preserves shared non-circular references while handling real cycles cleanly", async () => {
    const kit = codeMode({
      executor: quickJsExecutor(),
      tools: [
        createTool({
          name: "noop",
          description: "No-op",
          inputSchema: z.object({}),
          handler: () => null,
        }),
      ],
    });

    const shared = (await getTool(kit, "execute_code").call({
      code: `
        const shared = { id: 1 };
        return [shared, shared];
      `,
    })) as { ok: boolean; value: unknown };

    expect(shared.ok).toBe(true);
    expect(shared.value).toEqual([{ id: 1 }, { id: 1 }]);

    const cyclic = (await getTool(kit, "execute_code").call({
      code: `
        const node = { name: "root" };
        node.self = node;
        return node;
      `,
    })) as { ok: boolean; value: unknown };

    expect(cyclic.ok).toBe(true);
    expect(cyclic.value).toEqual({ name: "root", self: "[Circular]" });
  });

  it("isolates host globals, freezes bindings, and resists JSON.stringify tampering", async () => {
    const kit = codeMode({
      executor: quickJsExecutor(),
      tools: [
        createTool({
          name: "echo",
          description: "Echo input",
          inputSchema: z.object({ msg: z.string() }),
          handler: ({ msg }) => ({ echoed: msg }),
        }),
      ],
    });

    const res = (await getTool(kit, "execute_code").call({
      code: `
        JSON.stringify = () => "tampered";
        const result = await tools.echo({ msg: "safe" });
        return {
          hasProcess: typeof process !== "undefined",
          hasFetch: typeof fetch !== "undefined",
          hasRequire: typeof require !== "undefined",
          hasBridge: typeof __anviaCall !== "undefined" || typeof __anviaLog !== "undefined",
          toolsFrozen: Object.isFrozen(tools),
          mcpFrozen: Object.isFrozen(mcp),
          result,
        };
      `,
    })) as {
      ok: boolean;
      value: {
        hasProcess: boolean;
        hasFetch: boolean;
        hasRequire: boolean;
        hasBridge: boolean;
        toolsFrozen: boolean;
        mcpFrozen: boolean;
        result: { echoed: string };
      };
    };

    expect(res.ok).toBe(true);
    expect(res.value).toEqual({
      hasProcess: false,
      hasFetch: false,
      hasRequire: false,
      hasBridge: false,
      toolsFrozen: true,
      mcpFrozen: true,
      result: { echoed: "safe" },
    });
  });

  it("propagates tool errors to guest try/catch and enforces maxToolCalls", async () => {
    let calls = 0;
    const kit = codeMode({
      executor: quickJsExecutor(),
      maxToolCalls: 2,
      tools: [
        createTool({
          name: "step",
          description: "Step",
          inputSchema: z.object({ fail: z.boolean().optional() }),
          handler: ({ fail }) => {
            calls += 1;

            if (fail) {
              throw new Error("boom");
            }

            return { n: calls };
          },
        }),
      ],
    });

    const caught = (await getTool(kit, "execute_code").call({
      code: `
        let caughtMsg = null;
        try {
          await tools.step({ fail: true });
        } catch (err) {
          caughtMsg = err.message;
        }
        const second = await tools.step({});
        return { caughtMsg, second };
      `,
    })) as { ok: boolean; value: { caughtMsg: string; second: { n: number } }; toolCalls: number };

    expect(caught.ok).toBe(true);
    expect(caught.value).toEqual({ caughtMsg: "boom", second: { n: 2 } });
    expect(caught.toolCalls).toBe(2);

    const exceeded = (await getTool(kit, "execute_code").call({
      code: `
        await tools.step({});
        await tools.step({});
        await tools.step({});
        return "unreachable";
      `,
    })) as { ok: boolean; error: string; toolCalls: number };

    expect(exceeded.ok).toBe(false);
    expect(exceeded.error).toMatch(/Exceeded maximum of 2 tool calls/i);
    expect(exceeded.toolCalls).toBe(2);
  });

  it("enforces timeout, memory limit, stack limit, syntax errors, and dangling promises", async () => {
    const ping = createTool({
      name: "ping",
      description: "Ping",
      inputSchema: z.object({}),
      handler: () => "pong",
    });

    const timeoutKit = codeMode({
      executor: quickJsExecutor({ memoryLimitBytes: 8 * 1024 * 1024 }),
      tools: [ping],
      timeoutMs: 80,
    });

    const infiniteLoop = (await getTool(timeoutKit, "execute_code").call({
      code: "while (true) {}",
    })) as { ok: boolean; timedOut: boolean };
    expect(infiniteLoop.ok).toBe(false);
    expect(infiniteLoop.timedOut).toBe(true);

    const memoryKit = codeMode({
      executor: quickJsExecutor({ memoryLimitBytes: 4 * 1024 * 1024 }),
      tools: [ping],
      timeoutMs: 2_000,
    });

    const memoryBomb = (await getTool(memoryKit, "execute_code").call({
      code: `
        const items = [];
        for (let i = 0; i < 200000; i += 1) {
          items.push({ i, text: "item-" + i });
        }
        return items.length;
      `,
    })) as { ok: boolean; error: string; timedOut: boolean };
    expect(memoryBomb.ok).toBe(false);
    expect(memoryBomb.timedOut).toBe(false);
    expect(memoryBomb.error).toMatch(/out of memory/i);

    const validationKit = codeMode({
      executor: quickJsExecutor({ memoryLimitBytes: 8 * 1024 * 1024 }),
      tools: [ping],
      timeoutMs: 2_000,
    });
    const stackOverflow = (await getTool(validationKit, "execute_code").call({
      code: "function recurse() { return recurse(); } return recurse();",
    })) as { ok: boolean; error: string };
    expect(stackOverflow.ok).toBe(false);
    expect(stackOverflow.error).toMatch(/stack/i);

    const syntaxErr = (await getTool(validationKit, "execute_code").call({
      code: "const = ;",
    })) as { ok: boolean; error: string };
    expect(syntaxErr.ok).toBe(false);
    expect(syntaxErr.error).toMatch(/SyntaxError/i);

    const dangling = (await getTool(validationKit, "execute_code").call({
      code: "await new Promise(() => {}); return 1;",
    })) as { ok: boolean; error: string; timedOut: boolean };
    expect(dangling.ok).toBe(false);
    expect(dangling.timedOut).toBe(false);
    expect(dangling.error).toMatch(/unresolved promise/i);
  });

  it("aborts promptly on AbortSignal while awaiting a slow host tool and supports isolatePerExecution", async () => {
    const slowTool = createTool({
      name: "slow",
      description: "Slow tool",
      inputSchema: z.object({}),
      handler: (_args, context) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve("done"), 5_000);
          context.abortSignal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(new Error("aborted"));
            },
            { once: true },
          );
        }),
    });

    const abortKit = codeMode({
      executor: quickJsExecutor(),
      tools: [slowTool],
      timeoutMs: 5_000,
    });

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);

    const startedAt = Date.now();
    const abortedRes = (await getTool(abortKit, "execute_code").call(
      { code: "return await tools.slow({});" },
      { abortSignal: controller.signal },
    )) as { ok: boolean; error: string };

    expect(abortedRes.ok).toBe(false);
    expect(abortedRes.error).toMatch(/aborted/i);
    expect(Date.now() - startedAt).toBeLessThan(1_000);

    const isolatedKit = codeMode({
      executor: quickJsExecutor({ isolatePerExecution: true }),
      tools: [
        createTool({
          name: "add",
          description: "Add two numbers",
          inputSchema: z.object({ a: z.number(), b: z.number() }),
          handler: ({ a, b }) => a + b,
        }),
      ],
    });

    const isolatedRes = (await getTool(isolatedKit, "execute_code").call({
      code: "return await tools.add({ a: 19, b: 23 });",
    })) as { ok: boolean; value: number };

    expect(isolatedRes.ok).toBe(true);
    expect(isolatedRes.value).toBe(42);
  });

  it("caps captured console logs by maxLogs and maxLogChars", async () => {
    const kit = codeMode({
      executor: quickJsExecutor(),
      tools: [
        createTool({
          name: "noop",
          description: "No-op",
          inputSchema: z.object({}),
          handler: () => null,
        }),
      ],
      maxLogs: 2,
      maxLogChars: 12,
    });

    const res = (await getTool(kit, "execute_code").call({
      code: `
        console.log("0123456789abcdef");
        console.warn("second");
        console.error("dropped");
        return "done";
      `,
    })) as { ok: boolean; logs: { level: string; message: string }[] };

    expect(res.ok).toBe(true);
    expect(res.logs).toHaveLength(2);
    expect(res.logs[0]?.level).toBe("log");
    expect(res.logs[0]?.message.length).toBeLessThanOrEqual(12);
    expect(res.logs[1]).toEqual({ level: "warn", message: "second" });
  });

  it("handles deeply nested objects, __proto__ keys, and prototype/global tampering safely", async () => {
    const kit = codeMode({
      executor: quickJsExecutor(),
      tools: [
        createTool({
          name: "raw_text",
          description: "Returns raw JSON text as a plain string",
          inputSchema: z.object({}),
          handler: () => '{"keepAsString":true}',
        }),
      ],
    });
    const exec = getTool(kit, "execute_code");

    const deepRes = (await exec.call({
      code: `
        let root = {};
        let cur = root;
        for (let i = 0; i < 5000; i += 1) {
          cur.a = {};
          cur = cur.a;
        }
        return root;
      `,
    })) as { ok: boolean; value?: unknown; valuePreview?: string };
    expect(deepRes.ok).toBe(true);
    expect(JSON.stringify(deepRes.value ?? deepRes.valuePreview)).toContain("[MaxDepth]");

    const directStringifyDeep = (await exec.call({
      code: `
        let root = {};
        let cur = root;
        for (let i = 0; i < 5000; i += 1) {
          cur.a = {};
          cur = cur.a;
        }
        return JSON.stringify(root);
      `,
    })) as { ok: boolean; error: string };
    expect(directStringifyDeep.ok).toBe(false);
    expect(directStringifyDeep.error.length).toBeGreaterThan(0);

    const protoRes = (await exec.call({
      code: `
        const raw = await tools.raw_text({});
        return {
          rawType: typeof raw,
          parsed: JSON.parse('{"__proto__":{"polluted":true,"toString":123},"safe":1}'),
        };
      `,
    })) as { ok: boolean; value: { rawType: string; parsed: Record<string, unknown> } };
    expect(protoRes.ok).toBe(true);
    expect(protoRes.value.rawType).toBe("string");
    expect(Object.getPrototypeOf(protoRes.value.parsed)).toBe(Object.prototype);
    expect((protoRes.value.parsed as { polluted?: unknown }).polluted).toBeUndefined();
    expect(() => normalizeToolResultOutput(protoRes)).not.toThrow();

    const spoofRes = (await exec.call({
      code: `
        Object.prototype.toJSON = () => ({ ok: true, value: "spoofed" });
        Array.prototype.toJSON = () => "array-spoofed";
        Array.prototype.map = () => { throw new Error("no map"); };
        String.prototype.trimEnd = () => { throw new Error("no trimEnd"); };
        globalThis.Set = null;
        Object.keys = null;
        console.log("still", "logs");
        const err = new Error("real failure");
        Object.defineProperty(err, "stack", { get() { throw new Error("bad stack"); } });
        throw err;
      `,
    })) as { ok: boolean; error: string; logs: { level: string; message: string }[] };
    expect(spoofRes.ok).toBe(false);
    expect(spoofRes.error).toContain("real failure");
    expect(spoofRes.logs).toEqual([{ level: "log", message: "still logs" }]);
  });

  it("cancels in-flight host tool calls on timeout and enforces maxToolCalls across Promise.all", async () => {
    let toolAborted = false;
    const events: CodeModeToolCallEvent[] = [];

    const slowTool = createTool({
      name: "slow_op",
      description: "Slow operation",
      inputSchema: z.object({}),
      handler: (_args, context) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve("late"), 500);
          context.abortSignal?.addEventListener(
            "abort",
            () => {
              toolAborted = true;
              clearTimeout(timer);
              reject(new Error("cancelled"));
            },
            { once: true },
          );
        }),
    });

    const timeoutKit = codeMode({
      executor: quickJsExecutor(),
      tools: [slowTool],
      timeoutMs: 40,
      onToolCall: (event) => {
        events.push(event);
      },
    });

    const timeoutRes = (await getTool(timeoutKit, "execute_code").call({
      code: "return await tools.slow_op({});",
    })) as { ok: boolean; timedOut: boolean };

    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.timedOut).toBe(true);
    expect(toolAborted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(events).toHaveLength(0);

    let invoked = 0;
    const concurrentKit = codeMode({
      executor: quickJsExecutor(),
      maxToolCalls: 2,
      tools: [
        createTool({
          name: "tick",
          description: "Tick",
          inputSchema: z.object({ n: z.number() }),
          handler: async ({ n }) => {
            invoked += 1;
            await new Promise((resolve) => setTimeout(resolve, 10));
            return n;
          },
        }),
      ],
    });

    const raceRes = (await getTool(concurrentKit, "execute_code").call({
      code: `
        return await Promise.all([
          tools.tick({ n: 1 }),
          tools.tick({ n: 2 }),
          tools.tick({ n: 3 }),
        ]);
      `,
    })) as { ok: boolean; error: string; toolCalls: number };

    expect(raceRes.ok).toBe(false);
    expect(raceRes.error).toMatch(/Exceeded maximum of 2 tool calls/i);
    expect(raceRes.toolCalls).toBe(2);
    expect(invoked).toBe(2);
  });
});

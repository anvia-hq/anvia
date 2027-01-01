import {
  Agent,
  type CompletionModel,
  InMemoryMemoryStore,
  type JsonObject,
  type MemoryScope,
  type Toolkit,
  Usage,
} from "@anvia/core";
import { describe, expect, it } from "vitest";
import { createSessionState } from "../src/internal/session-state";
import { InMemoryScratchpadStore, scratchpad } from "../src/tools/scratchpad";
import { InMemoryTodoStore, todo } from "../src/tools/todo";

type Call = [name: string, input: JsonObject];

/** One agent shared by every user. Each `run` makes the given tool calls and returns their outputs. */
function sharedAgent(toolkit: Toolkit) {
  let pending: Call[] = [];
  const model: CompletionModel = {
    provider: "test",
    modelId: "test",
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    completion: async () => {
      const [toolName, input] = pending.shift() ?? [];
      return {
        choice: [
          toolName === undefined || input === undefined
            ? { type: "text", text: "done" }
            : { type: "tool-call", toolCallId: globalThis.crypto.randomUUID(), toolName, input },
        ],
        usage: Usage.empty(),
        rawResponse: {},
      };
    },
  };
  const agent = new Agent({
    id: "shared",
    model,
    tools: [toolkit],
    memory: { store: new InMemoryMemoryStore() },
  });

  return async (session: MemoryScope | undefined, ...calls: Call[]): Promise<string> => {
    pending = calls;
    const result = await agent.generate(
      session === undefined ? { prompt: "Go" } : { prompt: "Go", session },
    );
    return JSON.stringify(
      result.messages.filter((message) => message.role === "tool").map(({ content }) => content),
    );
  };
}

const alice = { sessionId: "chat", userId: "alice" };
const bob = { sessionId: "chat", userId: "bob" };

const cases: [string, (options?: { prefix: string }) => Toolkit, Call, Call][] = [
  [
    "todo",
    todo,
    ["todo_write", { items: [{ id: "1", content: "private-data", status: "pending" }] }],
    ["todo_read", {}],
  ],
  [
    "scratchpad",
    scratchpad,
    ["note_set", { key: "k", value: "private-data" }],
    ["note_get", { key: "k" }],
  ],
];

describe.each(cases)("%s state", (_name, create, write, read) => {
  it("is separate for each user and session, and lasts across runs", async () => {
    const run = sharedAgent(create());
    await run(alice, write);

    expect(await run(alice, read)).toContain("private-data");
    expect(await run(bob, read)).not.toContain("private-data");
    expect(await run({ ...alice, sessionId: "other" }, read)).not.toContain("private-data");
    expect(await run(undefined, read)).not.toContain("private-data");
  });

  it("lasts for one run when there is no session", async () => {
    const run = sharedAgent(create());

    const sameRun = JSON.parse(await run(undefined, write, read)) as unknown[];

    expect(JSON.stringify(sameRun.at(-1))).toContain("private-data");
    expect(await run(undefined, read)).not.toContain("private-data");
  });

  it("still works when a toolkit is called without an agent", async () => {
    const tools = new Map(create().tools.map((tool) => [tool.name, tool]));
    await tools.get(write[0])!.call(write[1]);

    expect(JSON.stringify(await tools.get(read[0])!.call(read[1]))).toContain("private-data");
  });
});

describe("custom stores", () => {
  it("can be chosen per session with a function", async () => {
    const stores = new Map<string, InMemoryTodoStore>();
    const run = sharedAgent(
      todo({
        store: ({ session }) => {
          const tenant = String(session?.metadata?.tenant);
          const store = stores.get(tenant) ?? new InMemoryTodoStore();
          stores.set(tenant, store);
          return store;
        },
      }),
    );
    await run({ ...alice, metadata: { tenant: "a" } }, cases[0]![2]);

    expect([...stores.keys()]).toEqual(["a"]);
    expect(stores.get("a")!.get()).toHaveLength(1);
  });

  it("are shared when passed as an object", async () => {
    const run = sharedAgent(scratchpad({ store: new InMemoryScratchpadStore() }));
    await run(alice, cases[1]![2]);

    expect(await run(bob, cases[1]![3])).toContain("private-data");
  });
});

it("scratchpad rejects invalid limits at setup", () => {
  expect(() => scratchpad({ maxEntries: 0 })).toThrow(/maxEntries/);
});

it("createSessionState drops the least recently used state beyond its limit", () => {
  const stateFor = createSessionState(() => ({}), 2);
  const session = (sessionId: string) => ({ session: { sessionId } });
  const a = stateFor(session("a"));
  const b = stateFor(session("b"));

  expect(stateFor(session("a"))).toBe(a);
  stateFor(session("c"));
  expect(stateFor(session("a"))).toBe(a);
  expect(stateFor(session("b"))).not.toBe(b);
});

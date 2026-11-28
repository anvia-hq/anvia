import { Agent, type CompletionModel, type CompletionResponse, Usage } from "@anvia/core";
import { isQuestionTool } from "@anvia/core/tool";
import { InMemoryVectorStore } from "@anvia/core/vector-store";
import { describe, expect, it } from "vitest";
import { reasoning } from "../src/tools/reasoning";
import { userFeedback } from "../src/tools/user-feedback";

function queueModel(responses: CompletionResponse[]): CompletionModel {
  return {
    provider: "fake",
    modelId: "fake-1",
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: true,
      documentInput: true,
      outputSchema: true,
      reasoning: false,
    },
    async completion() {
      const next = responses.shift();

      if (next === undefined) throw new Error("No queued response");

      return next;
    },
  };
}

const respond = (choice: CompletionResponse["choice"]): CompletionResponse => ({
  choice,
  usage: Usage.empty(),
  rawResponse: {},
});

describe("reasoning toolkit", () => {
  it("records think and analyze steps, validates input, and reports history", async () => {
    const seen: string[] = [];
    const kit = reasoning({ onStep: (step) => void seen.push(`${step.kind}:${step.title}`) });
    const byName = new Map(kit.tools.map((tool) => [tool.name, tool]));
    expect([...byName.keys()]).toEqual(["think", "analyze"]);

    await byName.get("think")!.call({ title: "Plan", thought: "split it", confidence: 0.6 });
    const second = (await byName.get("analyze")!.call({
      title: "Check",
      result: "42",
      analysis: "looks right",
    })) as { step: number; history: { kind: string }[] };

    expect(second.step).toBe(2);
    expect(second.history.map((h) => h.kind)).toEqual(["think", "analyze"]);
    expect(seen).toEqual(["think:Plan", "analyze:Check"]);
    expect(() =>
      byName.get("think")!.parseInput!({ title: "x", thought: "y", confidence: 2 }),
    ).toThrow();
  });

  it("drops the oldest steps past maxSteps", async () => {
    const kit = reasoning({ maxSteps: 2 });
    const think = kit.tools.find((tool) => tool.name === "think")!;
    let last: { history: { step: number }[] } | undefined;
    for (const title of ["a", "b", "c"]) {
      last = (await think.call({ title, thought: "t" })) as typeof last;
    }
    expect(last!.history.map((h) => h.step)).toEqual([2, 3]);
  });

  it("adds search_knowledge over a vector store when configured", async () => {
    const store = new InMemoryVectorStore<string>();
    await store.upsert({
      documents: [
        {
          id: "d1",
          document: "anvia docs",
          embeddings: [{ document: "anvia docs", vector: [1, 0] }],
        },
      ],
    });
    const model = {
      provider: "test",
      modelId: "fixed",
      dimensions: 2,
      maxBatchSize: 8,
      async embedTexts(texts: string[]) {
        return texts.map((document) => ({ document, vector: [1, 0] }));
      },
    };
    const kit = reasoning({ knowledge: { store, model }, prefix: "r_" });
    expect(kit.tools.map((tool) => tool.name)).toEqual([
      "r_think",
      "r_analyze",
      "r_search_knowledge",
    ]);
    const search = kit.tools.find((tool) => tool.name === "r_search_knowledge")!;
    const results = (await search.call({ query: "docs" })) as { id: string }[];
    expect(results[0]?.id).toBe("d1");
  });
});

describe("userFeedback toolkit", () => {
  it("exposes a question tool honoring prefix", () => {
    const kit = userFeedback({ prefix: "u_" });
    expect(kit.tools.map((tool) => tool.name)).toEqual(["u_ask_user"]);
    expect(isQuestionTool(kit.tools[0])).toBe(true);
  });

  it("suspends the agent with a tool-question interaction and resumes with answers", async () => {
    const model = queueModel([
      respond([
        {
          type: "tool-call",
          toolCallId: "call_1",
          toolName: "ask_user",
          input: {
            questions: [
              {
                id: "format",
                text: "Which format?",
                choices: [
                  { label: "PDF", value: "pdf" },
                  { label: "Markdown", value: "md" },
                ],
              },
            ],
          },
        },
      ]),
      respond([{ type: "text", text: "done" }]),
    ]);
    const agent = new Agent({ id: "fb", model, tools: [userFeedback()] });

    const pending = await agent.generate({ prompt: "report" });

    if (pending.type !== "interaction" || pending.interaction.type !== "tool-question") {
      throw new Error("Expected question suspension");
    }

    expect(pending.interaction.questions[0]?.id).toBe("format");

    const resumed = await agent.generate({
      continuation: pending.continuation,
      response: { type: "tool-question", answers: [{ questionId: "format", value: "pdf" }] },
    });
    expect(resumed.type).toBe("response");
  });
});

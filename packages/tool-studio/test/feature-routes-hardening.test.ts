import { Agent, createVectorContext } from "@anvia/core/agent";
import {
  type CompletionRequest,
  type CompletionResponse,
  defineCompletionModelControls,
  Usage,
} from "@anvia/core/completion";
import type { EmbeddingModel } from "@anvia/core/embeddings";
import { Pipeline } from "@anvia/core/pipeline";
import { createTool } from "@anvia/core/tool";
import type { VectorStore } from "@anvia/core/vector-store";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AssistantContent } from "../../core/test/helpers/imports";
import { createInMemoryStudioStore, Studio } from "../src/index";
import type { StudioSandboxViewControlLease } from "../src/types";

const BASE_CAPABILITIES = {
  streaming: false,
  tools: true,
  toolChoice: true,
  imageInput: false,
  documentInput: false,
  outputSchema: false,
  reasoning: false,
  providerTools: false,
};

function stubModel(modelId = "stub") {
  return {
    provider: "test",
    modelId,
    capabilities: BASE_CAPABILITIES,
    controls: defineCompletionModelControls({
      reasoningEffort: {
        type: "select",
        label: "Reasoning",
        options: ["low", "high"],
      },
    }),
    async completion(_request: CompletionRequest): Promise<CompletionResponse> {
      return {
        choice: [AssistantContent.text("ok")],
        usage: Usage.empty(),
        finishReason: "stop",
        rawResponse: {},
      };
    },
  };
}

describe("Studio feature route hardening", () => {
  it("aborts streaming pipelines and releases run lifecycle lease on early cancel", async () => {
    const pipeline = new Pipeline({ id: "slow-pipe", inputSchema: z.string() }).step({
      id: "wait",
      run: async ({ abortSignal }) => {
        await new Promise<void>((_resolve, reject) => {
          if (abortSignal?.aborted) {
            reject(new Error("aborted"));
            return;
          }

          abortSignal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        });
        return "done";
      },
    });
    const store = createInMemoryStudioStore();
    const studio = new Studio([pipeline], {
      ui: false,
      stores: { pipelineLogs: store, pipelineRuns: store },
    });

    const response = await studio.fetch(
      new Request("http://localhost:4021/pipelines/slow-pipe/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: "go", stream: true }),
      }),
    );
    expect(response.status).toBe(200);
    await response.body?.cancel();
    await expect(studio.shutdown({ timeoutMs: 250 })).resolves.toBeUndefined();
    const runs = await store.listPipelineRuns({ pipelineId: "slow-pipe", limit: 10 });
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe("error");
  });

  it("preserves pipeline success status when post-run log persistence throws", async () => {
    const store = createInMemoryStudioStore();
    const originalAppend = store.appendPipelineLog.bind(store);
    store.appendPipelineLog = async (input) => {
      if (input.event === "pipeline.completed") {
        throw new Error("log store unavailable");
      }

      return originalAppend(input);
    };
    const pipeline = new Pipeline({ id: "ok-pipe", inputSchema: z.number() }).step({
      id: "double",
      run: ({ input }) => input * 2,
    });
    const studio = new Studio([pipeline], {
      ui: false,
      stores: { pipelineLogs: store, pipelineRuns: store },
    });

    const response = await studio.fetch(
      new Request("http://localhost:4021/pipelines/ok-pipe/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: 21 }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { runId: string; output: number };
    expect(body.output).toBe(42);
    const saved = await store.getPipelineRun({ pipelineId: "ok-pipe", runId: body.runId });
    expect(saved?.status).toBe("success");
  });

  it("rejects malformed JSON on eval runs and forwards abortSignal to tools", async () => {
    let sawSignal = false;
    const pingTool = createTool({
      name: "ping",
      description: "Ping",
      inputSchema: z.object({}),
      execute: async (_args, context) => {
        sawSignal = context.abortSignal !== undefined;
        return "pong";
      },
    });
    const agent = new Agent({ id: "ops", model: stubModel(), tools: [pingTool] });
    const studio = new Studio([agent], {
      ui: false,
      evals: [
        {
          id: "smoke",
          name: "Smoke",
          cases: [{ id: "c1", input: "hi" }],
          target: async () => "ok",
          metrics: [],
        },
      ],
    });

    const badEval = await studio.fetch(
      new Request("http://localhost:4021/evals/smoke/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"concurrency": 2',
      }),
    );
    expect(badEval.status).toBe(400);

    const toolRes = await studio.fetch(
      new Request("http://localhost:4021/agents/ops/tools/ping/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ args: {} }),
      }),
    );
    expect(toolRes.status).toBe(200);
    expect(sawSignal).toBe(true);
  });

  it("isolates unreachable vector stores in GET /knowledge and rejects empty dynamic source suffixes", async () => {
    const brokenStore = {
      upsert: async () => {},
      search: async () => [],
      delete: async () => {},
      inspect: async () => {
        throw new Error("vector store offline");
      },
    } as unknown as VectorStore;
    const embeddingModel = {
      provider: "test",
      modelId: "embed",
      maxBatchSize: 16,
      embed: async () => ({ embedding: [0.1], usage: Usage.empty() }),
      embedMany: async (texts: readonly string[]) => ({
        embeddings: texts.map(() => [0.1]),
        usage: Usage.empty(),
      }),
    } as unknown as EmbeddingModel;
    const agent = new Agent({
      id: "kb",
      model: stubModel(),
      context: [
        createVectorContext({
          store: brokenStore,
          model: embeddingModel,
          topK: 3,
        }),
      ],
    });
    const studio = new Studio([agent], { ui: false });

    const summary = await studio.fetch(new Request("http://localhost:4021/knowledge"));
    expect(summary.status).toBe(200);

    const emptySuffix = await studio.fetch(
      new Request("http://localhost:4021/knowledge/items?agentId=kb&sourceId=dynamic-context-"),
    );
    expect(emptySuffix.status).toBe(404);
  });

  it("isolates failing model summaries in providerCatalog", async () => {
    const agent = new Agent({ id: "ops", model: stubModel() });
    const studio = new Studio([agent], {
      ui: false,
      models: {
        providers: [
          {
            id: "acme",
            listModels: async () => ({
              data: [{ id: "bad-embed-model" }, { id: "good-chat-model" }],
            }),
            createCompletionModel({ modelId }) {
              if (modelId === "bad-embed-model") {
                throw new Error("not a completion model");
              }

              return stubModel(modelId);
            },
          },
        ],
      },
    });

    const response = await studio.fetch(new Request("http://localhost:4021/models"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      providers: Array<{ id: string; models: Array<{ id: string; controls?: unknown }> }>;
    };
    const acme = body.providers.find((provider) => provider.id === "acme");
    expect(acme?.models.map((model) => model.id)).toEqual(["bad-embed-model", "good-chat-model"]);
    expect(acme?.models.find((model) => model.id === "good-chat-model")?.controls).toBeDefined();
  });

  it("serializes concurrent sandbox control/acquire requests and rejects non-upgrade /ws requests with 400", async () => {
    let acquireCalls = 0;
    let activeOwner: string | undefined;
    const studio = new Studio([], {
      ui: false,
      sandboxes: [
        {
          inspector: {
            id: "sbx",
            provider: "docker",
            workdir: "/workspace",
            publishedPorts: [
              { containerPort: 6080, host: "127.0.0.1", hostPort: 6080, protocol: "tcp" },
            ],
            listProcesses: async () => [
              {
                id: "p1",
                command: "node",
                args: [],
                status: "running",
                startedAt: new Date().toISOString(),
              },
            ],
            readProcessLogs: async ({ tailBytes }) => ({
              stdout: new TextEncoder().encode(`bytes:${tailBytes}`),
              stderr: new Uint8Array(),
              stdoutTruncated: false,
              stderrTruncated: false,
            }),
          },
          views: [
            {
              id: "desktop",
              label: "Desktop",
              access: { mode: "authorize", authorize: () => true },
              authentication: { type: "none" },
              source: {
                protocol: "novnc",
                containerPort: 6080,
                control: {
                  snapshot: async () =>
                    activeOwner === undefined
                      ? { mode: "agent" }
                      : {
                          mode: "human",
                          ownerId: activeOwner,
                          expiresAt: new Date(Date.now() + 30_000).toISOString(),
                        },
                  acquireHumanControl: async ({ ownerId }) => {
                    acquireCalls += 1;
                    await new Promise((resolve) => setTimeout(resolve, 15));
                    activeOwner = ownerId;
                    const expiresAt = new Date(Date.now() + 30_000).toISOString();
                    const lease: StudioSandboxViewControlLease = {
                      id: `lease-${acquireCalls}`,
                      ownerId,
                      expiresAt,
                      renew: async () => ({ mode: "human", ownerId, expiresAt }),
                      release: async () => {
                        activeOwner = undefined;
                      },
                    };
                    return lease;
                  },
                },
              },
            },
          ],
        },
      ],
    });

    const list = (await (
      await studio.fetch(new Request("http://localhost:4021/sandboxes"))
    ).json()) as { sandboxes: Array<{ ref: string }> };
    const ref = list.sandboxes[0]!.ref;

    const [first, second] = await Promise.all([
      studio.fetch(
        new Request(
          `http://localhost:4021/sandboxes/${encodeURIComponent(ref)}/views/desktop/control/acquire`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ownerId: "viewer-1", leaseTimeoutMs: 30_000 }),
          },
        ),
      ),
      studio.fetch(
        new Request(
          `http://localhost:4021/sandboxes/${encodeURIComponent(ref)}/views/desktop/control/acquire`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ownerId: "viewer-2", leaseTimeoutMs: 30_000 }),
          },
        ),
      ),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    expect(acquireCalls).toBe(1);

    const badWs = await studio.fetch(
      new Request(`http://localhost:4021/sandboxes/${encodeURIComponent(ref)}/views/desktop/ws`),
    );
    expect(badWs.status).toBe(400);

    const emptyTailBytes = await studio.fetch(
      new Request(
        `http://localhost:4021/sandboxes/${encodeURIComponent(ref)}/processes/p1/logs?tailBytes=`,
      ),
    );
    expect(emptyTailBytes.status).toBe(200);
    await expect(emptyTailBytes.json()).resolves.toMatchObject({
      stdout: "bytes:65536",
    });
  });
});

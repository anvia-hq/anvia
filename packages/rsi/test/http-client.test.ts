import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  Usage,
} from "@anvia/core/completion";
import { EvalOutcome, type EvalMetric } from "@anvia/core/evals";
import { describe, expect, it } from "vitest";
import { RsiClientError, createRsiClient } from "../src/client.js";
import { createRsiHttpHandler, getRsiOverview, mapRsiErrorToHttp } from "../src/http.js";
import {
  RsiBoundsError,
  RsiLockError,
  RsiNotFoundError,
  RsiStateError,
  RsiStorageError,
  createRsi,
  defineEvolvableAgent,
} from "../src/index.js";
import type { RsiHttpAuthorization } from "../src/http.js";

const USAGE: Usage = {
  inputTokens: 12,
  outputTokens: 8,
  totalTokens: 20,
  cachedInputTokens: 0,
  cacheCreationInputTokens: 0,
};

function createTestRuntime(agentId: string, initialPrompt = "INITIAL") {
  let proposalCount = 0;
  const model: CompletionModel = {
    provider: "mock",
    modelId: "mock-http-v1",
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    async completion(request: CompletionRequest): Promise<CompletionResponse> {
      const text = request.instructions?.includes("IMPROVED") ? "GOOD" : "BAD";
      return {
        choice: [{ type: "text", text }],
        usage: USAGE,
        rawResponse: {},
      };
    },
  };
  const harness = defineEvolvableAgent({
    id: agentId,
    models: { primary: model },
    evolvable: {
      instructions: { initial: initialPrompt, maxLength: 500 },
      temperature: { initial: 0.2, min: 0, max: 1 },
    },
  });
  const qualityMetric: EvalMetric<string, string, number, string, "quality"> = {
    name: "quality",
    required: true,
    direction: "higher_is_better",
    evaluate({ output }) {
      return output === "GOOD" ? EvalOutcome.pass(1) : EvalOutcome.fail(0);
    },
  };
  return createRsi({
    harness,
    coach: {
      minFailedRunsToTrigger: 1,
      propose: async () => {
        proposalCount += 1;
        return {
          proposal: {
            diagnosis: `Proposal ${proposalCount}`,
            rationale: "Switch to IMPROVED prompt",
            patch: { instructions: `IMPROVED_${proposalCount}` },
          },
        };
      },
    },
    evals: {
      suite: {
        name: `${agentId}-suite`,
        cases: [{ id: "c1", input: "hello", expected: "GOOD" }],
        metrics: [qualityMetric],
      },
      createTarget: (agent) => async (input) => {
        const res = await agent.generate({ prompt: input });
        return res.type === "response" ? res.output : "";
      },
      gate: { minQualityDelta: 0, maxRegressions: 0 },
    },
    rollout: {
      mode: "manual",
      canary: {
        stages: [0.2, 1],
        minRunsPerStage: 1,
        minStageDurationMs: 0,
      },
    },
  });
}

function createInProcessFetch(
  handler: (request: Request) => Promise<Response>,
): typeof globalThis.fetch {
  return (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    return handler(request);
  };
}

describe("@anvia/rsi/http and @anvia/rsi/client", () => {
  it("supports full single-runtime API and client lifecycle over Web Request/Response", async () => {
    const runtime = createTestRuntime("support-bot");
    const authEvents: RsiHttpAuthorization[] = [];
    const handler = createRsiHttpHandler({
      runtime,
      basePath: "/api/rsi",
      authorize(request, resource) {
        authEvents.push(resource);
        return request.headers.get("authorization") === "Bearer secret-token";
      },
    });
    const client = createRsiClient({
      baseUrl: "https://app.test/api/rsi",
      fetch: createInProcessFetch(handler),
      headers: async () => ({ authorization: "Bearer secret-token" }),
    });

    expect(await client.listAgents()).toEqual(["support-bot"]);

    const initialOverview = await client.getOverview();
    expect(initialOverview.agentId).toBe("support-bot");
    expect(initialOverview.champion?.config.instructions).toBe("INITIAL");
    expect(initialOverview.rolloutSummary.phase).toBe("steady");

    const liveRun = await runtime.generate({ prompt: "help me" });
    const signal = await client.submitFeedback(liveRun.rsi.runId, {
      score: 0,
      label: "wrong",
      comment: "said BAD",
    });
    expect(signal.runId).toBe(liveRun.rsi.runId);

    const postFeedbackDirect = await handler(
      new Request("https://app.test/api/rsi/feedback", {
        method: "POST",
        headers: {
          authorization: "Bearer secret-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ runId: liveRun.rsi.runId, score: 0.2, label: "needs_work" }),
      }),
    );
    expect(postFeedbackDirect.status).toBe(201);

    const cycle = await client.evolve();
    expect(cycle.status).toBe("pending_approval");
    const candidateId = cycle.candidateRevisionId!;

    const candidateRev = await client.getRevision(candidateId);
    expect(candidateRev.status).toBe("pending_approval");

    const receiptResult = await client.getEvalReceipt(candidateId);
    expect(receiptResult.receipt?.verdict).toBe("passed");
    expect(receiptResult.summary?.verdict).toBe("passed");

    const diff = await client.diffRevisions(initialOverview.rollout.championId, candidateId);
    expect(diff.entries.length).toBeGreaterThan(0);
    expect(diff.formatted[0]?.field).toBe("instructions");

    const metrics = await client.getRevisionMetrics(initialOverview.rollout.championId);
    expect(metrics.totalRuns).toBe(1);

    const cycles = await client.listCycles({ limit: 10 });
    expect(cycles.map((c) => c.id)).toContain(cycle.id);

    const runs = await client.listRuns({ revisionId: initialOverview.rollout.championId });
    expect(runs.map((r) => r.runId)).toEqual([liveRun.rsi.runId]);

    const canaryRollout = await client.approve(candidateId);
    expect(canaryRollout.canaryId).toBe(candidateId);
    expect(canaryRollout.canaryWeight).toBe(0.2);

    const paused = await client.pause();
    expect(paused.paused).toBe(true);
    const resumed = await client.resume();
    expect(resumed.paused).toBe(false);

    const checkNoop = await client.checkRollouts();
    expect(checkNoop.action).toBe("noop");

    const promoted = await client.promote(candidateId);
    expect(promoted.championId).toBe(candidateId);

    const rolledBack = await client.rollback({ reason: "operator test" });
    expect(rolledBack.championId).toBe(initialOverview.rollout.championId);

    const scopedRev = await client.setScopeOverride(
      "tenant-acme",
      { instructions: "IMPROVED_ACME" },
      { rationale: "Acme tone", directPromote: false },
    );
    expect(scopedRev.scopeKey).toBe("tenant-acme");
    const rejectedScoped = await client.reject(scopedRev.id, "Not needed");
    expect(rejectedScoped.status).toBe("rejected");

    await client.setScopeOverride("tenant-acme", { instructions: "IMPROVED_ACME_2" });
    expect((await client.listRollouts()).some((r) => r.scopeKey === "tenant-acme")).toBe(true);
    expect((await client.getRollout({ scopeKey: "tenant-acme" })).scopeKey).toBe("tenant-acme");
    expect(
      (await client.listRevisions({ scopeKey: "tenant-acme" })).some(
        (r) => r.scopeKey === "tenant-acme",
      ),
    ).toBe(true);

    const replayResults = await client.replayRuns([liveRun.rsi.runId], {
      revisionId: candidateId,
    });
    expect(replayResults).toHaveLength(1);
    expect(replayResults[0]?.result.text).toBe("GOOD");

    await client.clearScope("tenant-acme");
    expect((await client.listRollouts()).some((r) => r.scopeKey === "tenant-acme")).toBe(false);
    expect(authEvents.length).toBeGreaterThan(15);

    const serverOverview = await getRsiOverview(runtime);
    expect(serverOverview.agentId).toBe("support-bot");

    const bootstrapReceipt = await client.getEvalReceipt(initialOverview.rollout.championId);
    expect(bootstrapReceipt).toEqual({ receipt: null, summary: null });
  });

  it("prevents cross-tenant leakage in scoped overview, allScopes auth, metrics, and replay", async () => {
    const runtime = createTestRuntime("tenant-bot");
    const seenAuth: RsiHttpAuthorization[] = [];
    const handler = createRsiHttpHandler({
      runtime,
      basePath: "/api/rsi/",
      authorize(_request, resource) {
        seenAuth.push(resource);
        return true;
      },
    });
    const client = createRsiClient({
      baseUrl: "https://app.test/api/rsi",
      fetch: createInProcessFetch(handler),
    });

    const tenantARev = await runtime.setScopeOverride("tenant-a", { instructions: "TENANT_A" });
    await runtime.setScopeOverride("tenant-b", { instructions: "TENANT_B" });

    const scopedOverviewA = await client.getOverview({ scopeKey: "tenant-a" });
    expect(scopedOverviewA.rollouts.map((r) => r.scopeKey)).toEqual(["tenant-a"]);
    expect(scopedOverviewA.champion?.id).toBe(tenantARev.id);

    const inheritedOverviewC = await client.getOverview({ scopeKey: "tenant-c" });
    expect(inheritedOverviewC.rollouts.map((r) => r.scopeKey)).toEqual(["tenant-c"]);
    expect(inheritedOverviewC.champion?.config.instructions).toBe("INITIAL");

    await client.listRevisions({ allScopes: true });
    expect(seenAuth.at(-1)).toMatchObject({
      action: "list_revisions",
      allScopes: true,
    });

    await client.listCycles({ allScopes: true });
    expect(seenAuth.at(-1)).toMatchObject({
      action: "list_cycles",
      allScopes: true,
    });

    const globalRollout = await runtime.getRollout();
    await client.diffRevisions(globalRollout.championId, tenantARev.id);
    expect(seenAuth.at(-1)).toMatchObject({
      action: "diff_revisions",
      fromRevisionId: globalRollout.championId,
      revisionId: tenantARev.id,
    });

    await expect(
      client.getRevisionMetrics(tenantARev.id, { scopeKey: "tenant-b" }),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
    await expect(client.getRevisionMetrics(tenantARev.id)).rejects.toMatchObject({
      status: 404,
      code: "not_found",
    });
    expect(
      (await client.getRevisionMetrics(tenantARev.id, { scopeKey: "tenant-a" })).revisionId,
    ).toBe(tenantARev.id);

    const globalRun = await runtime.generate({ prompt: "global hi" });
    const liveRun = await runtime.generate({ prompt: "hi", scopeKey: "tenant-a" });

    expect((await client.listRuns()).map((r) => r.runId)).toEqual([globalRun.rsi.runId]);
    expect((await client.listRuns({ scopeKey: "tenant-a" })).map((r) => r.runId)).toEqual([
      liveRun.rsi.runId,
    ]);
    expect((await client.listRuns({ allScopes: true })).map((r) => r.runId)).toEqual([
      liveRun.rsi.runId,
      globalRun.rsi.runId,
    ]);
    expect(seenAuth.at(-1)).toMatchObject({
      action: "list_runs",
      allScopes: true,
    });

    const globalOverview = await client.getOverview();
    expect(globalOverview.rollouts.map((r) => r.scopeKey)).toEqual([undefined]);
    expect(globalOverview.recentRuns.map((r) => r.runId)).toEqual([globalRun.rsi.runId]);

    const allScopesOverview = await client.getOverview({ allScopes: true });
    expect(allScopesOverview.rollouts.length).toBe(3);
    expect(allScopesOverview.recentRuns.map((r) => r.runId)).toEqual([
      liveRun.rsi.runId,
      globalRun.rsi.runId,
    ]);
    expect(seenAuth.at(-1)).toMatchObject({
      action: "overview",
      allScopes: true,
    });

    await client.replayRuns([liveRun.rsi.runId], { scopeKey: "tenant-a" });
    expect(seenAuth.at(-1)).toMatchObject({
      action: "replay",
      scopeKey: "tenant-a",
      runIds: [liveRun.rsi.runId],
    });

    const liveToolReplay = await handler(
      new Request("https://app.test/api/rsi/replay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          runIds: [liveRun.rsi.runId],
          stub: { allowLiveTools: ["danger"] },
        }),
      }),
    );
    expect(liveToolReplay.status).toBe(400);
  });

  it("supports multi-agent registries (Record, Map, async resolver), encoded IDs, and client edge cases", async () => {
    const support = createTestRuntime("org/support");
    const billing = createTestRuntime("billing", "BILLING_INIT");
    const mapHandler = createRsiHttpHandler({
      runtimes: new Map([
        ["org/support", support],
        ["billing", billing],
      ]),
      basePath: "/rsi",
      authorize: () => true,
    });
    const baseClient = createRsiClient({
      baseUrl: "https://api.test/rsi",
      fetch: createInProcessFetch(mapHandler),
    });

    expect(await baseClient.listAgents()).toEqual(["org/support", "billing"]);
    expect((await baseClient.forAgent("org/support").getOverview()).agentId).toBe("org/support");
    expect(
      (await baseClient.forAgent("org/support").forAgent("billing").getOverview()).champion?.config
        .instructions,
    ).toBe("BILLING_INIT");

    const rootOverviewInMulti = await mapHandler(new Request("https://api.test/rsi/overview"));
    expect(rootOverviewInMulti.status).toBe(404);
    const outsideBase = await mapHandler(new Request("https://api.test/other/agents"));
    expect(outsideBase.status).toBe(404);

    const encodedScope = await baseClient
      .forAgent("org/support")
      .setScopeOverride("org/team-1", { instructions: "SLASH_SCOPE" });
    expect(encodedScope.scopeKey).toBe("org/team-1");

    const resolverHandler = createRsiHttpHandler({
      runtimes: async (id) => (id === "billing" ? billing : undefined),
      listAgentIds: async () => ["billing"],
      authorize: () => true,
    });
    const rootSlashClient = createRsiClient({
      baseUrl: "/",
      fetch: (input, init) => {
        const url = typeof input === "string" ? `https://api.test${input}` : input;
        return resolverHandler(new Request(url, init));
      },
    });
    expect(await rootSlashClient.listAgents()).toEqual(["billing"]);
    expect((await rootSlashClient.forAgent("billing").getOverview()).agentId).toBe("billing");

    expect(() => rootSlashClient.getRevision("")).toThrow(TypeError);
    expect(() => rootSlashClient.submitFeedback("   ", { score: 1 })).toThrow(TypeError);
    expect(() => rootSlashClient.clearScope("a\u0000b")).toThrow(TypeError);

    let capturedHeaders: Headers | undefined;
    const customClient = createRsiClient({
      baseUrl: "/api/rsi",
      headers: async () => ({ authorization: "Bearer base", "x-custom": "from-client" }),
      fetch: (_input, init) => {
        capturedHeaders = new Headers(init?.headers);
        return Promise.resolve(
          new Response("Bad Gateway", { status: 502, headers: { "content-type": "text/plain" } }),
        );
      },
    });
    await expect(
      customClient.getOverview(undefined, { headers: { "x-custom": "from-request" } }),
    ).rejects.toMatchObject({
      status: 502,
      code: "http_error",
      body: "Bad Gateway",
    });
    expect(capturedHeaders?.get("authorization")).toBe("Bearer base");
    expect(capturedHeaders?.get("x-custom")).toBe("from-request");

    const malformedIssuesClient = createRsiClient({
      baseUrl: "https://api.test",
      fetch: () =>
        Promise.resolve(
          new Response(JSON.stringify({ error: { code: "bad", message: "oops", issues: 123 } }), {
            status: 400,
            headers: { "content-type": "application/json" },
          }),
        ),
    });
    await expect(malformedIssuesClient.getOverview()).rejects.toBeInstanceOf(RsiClientError);
  });

  it("enforces fail-closed auth before body parsing and existence checks, body limits, media types, methods, and error sanitization", async () => {
    const runtime = createTestRuntime("secure-bot");
    let onErrorCalls = 0;
    const handler = createRsiHttpHandler({
      runtime,
      maxBodyBytes: 64,
      allowEvolutionTriggers: false,
      authorize(request) {
        return request.headers.get("x-auth") === "ok";
      },
      onError() {
        onErrorCalls += 1;
        throw new Error("logger failed");
      },
    });

    const deniedMissing = await handler(
      new Request("https://api.test/agents/does-not-exist/overview"),
    );
    expect(deniedMissing.status).toBe(403);

    const deniedApproveMalformed = await handler(
      new Request("https://api.test/revisions/rev_x/approve", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "x".repeat(500),
      }),
    );
    expect(deniedApproveMalformed.status).toBe(403);

    const deniedFeedbackOversized = await handler(
      new Request("https://api.test/runs/run_x/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "x".repeat(500),
      }),
    );
    expect(deniedFeedbackOversized.status).toBe(403);

    const deniedScopeOverride = await handler(
      new Request("https://api.test/scopes/tenant-a/override", {
        method: "PUT",
        headers: { "content-type": "text/plain" },
        body: "{bad",
      }),
    );
    expect(deniedScopeOverride.status).toBe(403);

    const csrfFormPost = await handler(
      new Request("https://api.test/rollout/pause", {
        method: "POST",
        headers: {
          "x-auth": "ok",
          "content-type": "application/x-www-form-urlencoded",
        },
      }),
    );
    expect(csrfFormPost.status).toBe(415);

    const mismatchedRunId = await handler(
      new Request("https://api.test/runs/run_a/feedback", {
        method: "POST",
        headers: { "x-auth": "ok", "content-type": "application/json" },
        body: JSON.stringify({ runId: "run_b", score: 1 }),
      }),
    );
    expect(mismatchedRunId.status).toBe(400);

    const missingRunId = await handler(
      new Request("https://api.test/feedback", {
        method: "POST",
        headers: { "x-auth": "ok", "content-type": "application/json" },
        body: JSON.stringify({ score: 1 }),
      }),
    );
    expect(missingRunId.status).toBe(400);

    const crashingHandler = createRsiHttpHandler({
      runtime,
      authorize() {
        throw new Error("internal auth db crashed");
      },
      onError() {
        onErrorCalls += 1;
        throw new Error("onError boom");
      },
    });
    const crashedResp = await crashingHandler(new Request("https://api.test/overview"));
    expect(crashedResp.status).toBe(500);
    expect(onErrorCalls).toBe(1);

    const authFirstHandler = createRsiHttpHandler({
      runtime,
      authenticate(request) {
        return request.headers.get("x-session") === "valid";
      },
      authorize: () => true,
    });
    const unauthEvolve = await authFirstHandler(
      new Request("https://api.test/evolve", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "x".repeat(500),
      }),
    );
    expect(unauthEvolve.status).toBe(401);
    const unauthFeedback = await authFirstHandler(
      new Request("https://api.test/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{bad",
      }),
    );
    expect(unauthFeedback.status).toBe(401);

    const unauthControlCapHandler = createRsiHttpHandler({
      runtime,
      authorize: () => true,
    });
    const hugeControlBody = await unauthControlCapHandler(
      new Request("https://api.test/rollout/rollback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "x".repeat(20_000) }),
      }),
    );
    expect(hugeControlBody.status).toBe(413);

    const originalAny = AbortSignal.any;
    Object.defineProperty(AbortSignal, "any", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      const baseController = new AbortController();
      const reqController = new AbortController();
      const compatClient = createRsiClient({
        baseUrl: "https://api.test",
        signal: baseController.signal,
        fetch: (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
              once: true,
            });
            reqController.abort(new Error("compat-aborted"));
          }),
      });
      await expect(
        compatClient.getOverview(undefined, { signal: reqController.signal }),
      ).rejects.toThrow("compat-aborted");

      const bodyBaseController = new AbortController();
      const bodyReqController = new AbortController();
      const bodyAbortClient = createRsiClient({
        baseUrl: "https://api.test",
        signal: bodyBaseController.signal,
        fetch: (_input, init) =>
          Promise.resolve({
            ok: true,
            status: 200,
            statusText: "OK",
            headers: new Headers({ "content-type": "application/json" }),
            json: () =>
              new Promise((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
                  once: true,
                });
                bodyReqController.abort(new Error("aborted-during-body"));
              }),
          } as Response),
      });
      await expect(
        bodyAbortClient.getOverview(undefined, { signal: bodyReqController.signal }),
      ).rejects.toThrow("aborted-during-body");
    } finally {
      Object.defineProperty(AbortSignal, "any", {
        value: originalAny,
        configurable: true,
        writable: true,
      });
    }

    const wrongMethod = await handler(
      new Request("https://api.test/overview", {
        method: "POST",
        headers: { "x-auth": "ok" },
      }),
    );
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("allow")).toBe("GET");

    const evolveDisabled = await handler(
      new Request("https://api.test/evolve", {
        method: "POST",
        headers: { "x-auth": "ok", "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(evolveDisabled.status).toBe(403);

    const wrongContentType = await handler(
      new Request("https://api.test/feedback", {
        method: "POST",
        headers: { "x-auth": "ok", "content-type": "text/plain" },
        body: '{"runId":"r1"}',
      }),
    );
    expect(wrongContentType.status).toBe(415);

    const tooLargeBody = await handler(
      new Request("https://api.test/feedback", {
        method: "POST",
        headers: { "x-auth": "ok", "content-type": "application/json" },
        body: JSON.stringify({ runId: "r1", comment: "x".repeat(200) }),
      }),
    );
    expect(tooLargeBody.status).toBe(413);

    const malformedJson = await handler(
      new Request("https://api.test/feedback", {
        method: "POST",
        headers: { "x-auth": "ok", "content-type": "application/json" },
        body: "{bad",
      }),
    );
    expect(malformedJson.status).toBe(400);

    const badEncoding = await handler(
      new Request("https://api.test/revisions/%E0%A4%A", {
        headers: { "x-auth": "ok" },
      }),
    );
    expect(badEncoding.status).toBe(400);

    expect(mapRsiErrorToHttp(new RsiBoundsError("bad", ["x"])).status).toBe(400);
    expect(mapRsiErrorToHttp(new RsiNotFoundError("missing")).status).toBe(404);
    expect(mapRsiErrorToHttp(new RsiStateError("conflict")).status).toBe(409);
    expect(mapRsiErrorToHttp(new RsiLockError("locked")).status).toBe(423);
    const storageMapped = mapRsiErrorToHttp(
      new RsiStorageError("FATAL: password auth failed for user postgres"),
    );
    expect(storageMapped.status).toBe(500);
    expect(storageMapped.body.error.message).toBe("RSI storage operation failed.");
    expect(storageMapped.body.error.message).not.toContain("postgres");

    const client = createRsiClient({
      baseUrl: "https://api.test",
      fetch: createInProcessFetch(handler),
    });
    await expect(client.getOverview()).rejects.toBeInstanceOf(RsiClientError);
    await expect(client.getOverview()).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
    });

    const controller = new AbortController();
    controller.abort(new Error("cancelled"));
    const abortClient = createRsiClient({
      baseUrl: "https://api.test",
      fetch: (_input, init) => {
        if (init?.signal?.aborted) {
          return Promise.reject(init.signal.reason);
        }

        return Promise.resolve(Response.json({}));
      },
    });
    await expect(abortClient.getOverview(undefined, { signal: controller.signal })).rejects.toThrow(
      "cancelled",
    );
  });

  it("keeps built protocol and client bundles (and their chunks) free of node:* imports for browser safety", () => {
    const distDir = resolve(import.meta.dirname, "../dist");
    const assertNoNodeImports = (entryFile: string): void => {
      if (!existsSync(entryFile)) return;

      const visited = new Set<string>();
      const queue = [entryFile];

      while (queue.length > 0) {
        const current = queue.pop()!;

        if (visited.has(current)) continue;

        visited.add(current);
        const code = readFileSync(current, "utf8");
        expect(code, current).not.toMatch(/from\s+["']node:/);

        for (const match of code.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
          const target = resolve(current, "..", match[1]!);

          if (existsSync(target)) {
            queue.push(target);
          }
        }
      }
    };

    assertNoNodeImports(resolve(distDir, "protocol.js"));
    assertNoNodeImports(resolve(distDir, "client.js"));
  });
});

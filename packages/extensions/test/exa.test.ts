import type { AnyTool } from "@anvia/core/tool";
import { describe, expect, it, vi } from "vitest";
import { exaTools } from "../src/tools/exa";

const API_KEY = "exa-secret-key-123";
const publicResolver = async () => [{ address: "93.184.216.34", family: 4 }];

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function setup(
  respond: (call: Call) => { status?: number; body?: unknown; text?: string } = () => ({
    body: { ok: true },
  }),
  options: Partial<Parameters<typeof exaTools>[0]> = {},
) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const result = respond(call);
    return new Response(result.text ?? JSON.stringify(result.body ?? {}), {
      status: result.status ?? 200,
    });
  });
  const kit = exaTools({
    apiKey: API_KEY,
    baseUrl: "https://exa.test",
    fetch: fetchMock as unknown as typeof fetch,
    resolveAddress: publicResolver,
    ...options,
  });
  const tool = (name: string): AnyTool => {
    const found = kit.tools.find((t) => t.name === name);

    if (found === undefined) throw new Error(`no tool ${name}`);

    return found;
  };
  return { kit, calls, tool, fetchMock };
}

describe("exaTools endpoint coverage", () => {
  it("registers one tool per documented Exa endpoint", () => {
    const { kit } = setup();

    expect(kit.tools.map((t) => t.name).sort()).toEqual(
      [
        "search",
        "get_contents",
        "answer",
        "find_similar",
        "create_monitor",
        "list_monitors",
        "get_monitor",
        "update_monitor",
        "delete_monitor",
        "trigger_monitor",
        "batch_monitors",
        "list_monitor_runs",
        "get_monitor_run",
        "create_agent_run",
        "list_agent_runs",
        "get_agent_run",
        "cancel_agent_run",
        "stop_agent_run",
        "delete_agent_run",
        "list_agent_run_events",
        "create_batch",
        "list_batches",
        "get_batch",
        "cancel_batch",
        "delete_batch",
        "create_webset",
        "list_websets",
        "get_webset",
        "update_webset",
        "delete_webset",
        "cancel_webset",
        "preview_webset",
        "list_webset_items",
        "get_webset_item",
        "delete_webset_item",
        "create_webset_search",
        "get_webset_search",
        "cancel_webset_search",
        "create_webset_enrichment",
        "get_webset_enrichment",
        "update_webset_enrichment",
        "delete_webset_enrichment",
        "cancel_webset_enrichment",
        "create_import",
        "list_imports",
        "get_import",
        "update_import",
        "delete_import",
        "create_websets_monitor",
        "list_websets_monitors",
        "get_websets_monitor",
        "update_websets_monitor",
        "delete_websets_monitor",
        "list_websets_monitor_runs",
        "get_websets_monitor_run",
        "create_webhook",
        "list_webhooks",
        "get_webhook",
        "update_webhook",
        "delete_webhook",
        "list_webhook_attempts",
        "list_events",
        "get_event",
        "get_team_info",
      ].sort(),
    );
  });

  it("adds the Team Management endpoints when opted in", () => {
    const { kit } = setup(undefined, { teamManagement: { onSecret: () => undefined } });
    const names = kit.tools.map((t) => t.name);

    for (const name of [
      "create_api_key",
      "list_api_keys",
      "get_api_key",
      "update_api_key",
      "rotate_api_key",
      "revoke_previous_api_key_secret",
      "delete_api_key",
      "get_api_key_usage",
      "get_team_credits",
    ]) {
      expect(names).toContain(name);
    }
  });

  it("routes every tool to the documented method and path", async () => {
    const { tool, calls } = setup(() => ({ body: {} }), {
      teamManagement: { baseUrl: "https://admin.test/team", onSecret: () => undefined },
    });
    const matrix: [string, Record<string, unknown>, string, string][] = [
      ["search", { query: "q" }, "POST", "https://exa.test/search"],
      ["get_contents", { urls: ["https://example.com/a"] }, "POST", "https://exa.test/contents"],
      ["answer", { query: "q" }, "POST", "https://exa.test/answer"],
      ["find_similar", { url: "https://example.com" }, "POST", "https://exa.test/findSimilar"],
      [
        "create_monitor",
        { search: { query: "q" }, webhook: { url: "https://example.com/hook" } },
        "POST",
        "https://exa.test/monitors",
      ],
      ["list_monitors", {}, "GET", "https://exa.test/monitors"],
      ["get_monitor", { id: "m1" }, "GET", "https://exa.test/monitors/m1"],
      ["update_monitor", { id: "m1", status: "paused" }, "PATCH", "https://exa.test/monitors/m1"],
      ["delete_monitor", { id: "m1" }, "DELETE", "https://exa.test/monitors/m1"],
      ["trigger_monitor", { id: "m1" }, "POST", "https://exa.test/monitors/m1/trigger"],
      [
        "batch_monitors",
        { action: "pause", filter: { status: "active" } },
        "POST",
        "https://exa.test/monitors/batch",
      ],
      ["list_monitor_runs", { id: "m1" }, "GET", "https://exa.test/monitors/m1/runs"],
      ["get_monitor_run", { id: "m1", runId: "r1" }, "GET", "https://exa.test/monitors/m1/runs/r1"],
      ["create_agent_run", { query: "q" }, "POST", "https://exa.test/agent/runs"],
      ["list_agent_runs", {}, "GET", "https://exa.test/agent/runs"],
      ["get_agent_run", { id: "agent_run_1" }, "GET", "https://exa.test/agent/runs/agent_run_1"],
      [
        "cancel_agent_run",
        { id: "agent_run_1" },
        "POST",
        "https://exa.test/agent/runs/agent_run_1/cancel",
      ],
      [
        "stop_agent_run",
        { id: "agent_run_1" },
        "POST",
        "https://exa.test/agent/runs/agent_run_1/stop",
      ],
      [
        "delete_agent_run",
        { id: "agent_run_1" },
        "DELETE",
        "https://exa.test/agent/runs/agent_run_1",
      ],
      [
        "list_agent_run_events",
        { id: "agent_run_1" },
        "GET",
        "https://exa.test/agent/runs/agent_run_1/events",
      ],
      [
        "create_batch",
        { requests: [{ customId: "a", url: "/search", body: { query: "q" } }] },
        "POST",
        "https://exa.test/batches",
      ],
      ["list_batches", {}, "GET", "https://exa.test/batches"],
      ["get_batch", { id: "b1" }, "GET", "https://exa.test/batches/b1"],
      ["cancel_batch", { id: "b1" }, "POST", "https://exa.test/batches/b1/cancel"],
      ["delete_batch", { id: "b1" }, "DELETE", "https://exa.test/batches/b1"],
      ["create_webset", {}, "POST", "https://exa.test/websets/v0/websets"],
      ["list_websets", {}, "GET", "https://exa.test/websets/v0/websets"],
      ["get_webset", { id: "w1" }, "GET", "https://exa.test/websets/v0/websets/w1"],
      ["update_webset", { id: "w1", title: "t" }, "POST", "https://exa.test/websets/v0/websets/w1"],
      ["delete_webset", { id: "w1" }, "DELETE", "https://exa.test/websets/v0/websets/w1"],
      ["cancel_webset", { id: "w1" }, "POST", "https://exa.test/websets/v0/websets/w1/cancel"],
      [
        "preview_webset",
        { search: { query: "q" } },
        "POST",
        "https://exa.test/websets/v0/websets/preview",
      ],
      [
        "list_webset_items",
        { webset: "w1" },
        "GET",
        "https://exa.test/websets/v0/websets/w1/items",
      ],
      [
        "get_webset_item",
        { webset: "w1", id: "i1" },
        "GET",
        "https://exa.test/websets/v0/websets/w1/items/i1",
      ],
      [
        "delete_webset_item",
        { webset: "w1", id: "i1" },
        "DELETE",
        "https://exa.test/websets/v0/websets/w1/items/i1",
      ],
      [
        "create_webset_search",
        { webset: "w1", query: "q", count: 5 },
        "POST",
        "https://exa.test/websets/v0/websets/w1/searches",
      ],
      [
        "get_webset_search",
        { webset: "w1", id: "s1" },
        "GET",
        "https://exa.test/websets/v0/websets/w1/searches/s1",
      ],
      [
        "cancel_webset_search",
        { webset: "w1", id: "s1" },
        "POST",
        "https://exa.test/websets/v0/websets/w1/searches/s1/cancel",
      ],
      [
        "create_webset_enrichment",
        { webset: "w1", description: "d" },
        "POST",
        "https://exa.test/websets/v0/websets/w1/enrichments",
      ],
      [
        "get_webset_enrichment",
        { webset: "w1", id: "e1" },
        "GET",
        "https://exa.test/websets/v0/websets/w1/enrichments/e1",
      ],
      [
        "update_webset_enrichment",
        { webset: "w1", id: "e1", description: "d" },
        "PATCH",
        "https://exa.test/websets/v0/websets/w1/enrichments/e1",
      ],
      [
        "delete_webset_enrichment",
        { webset: "w1", id: "e1" },
        "DELETE",
        "https://exa.test/websets/v0/websets/w1/enrichments/e1",
      ],
      [
        "cancel_webset_enrichment",
        { webset: "w1", id: "e1" },
        "POST",
        "https://exa.test/websets/v0/websets/w1/enrichments/e1/cancel",
      ],
      [
        "create_import",
        { size: 10, count: 1, format: "csv", entity: { type: "company" } },
        "POST",
        "https://exa.test/websets/v0/imports",
      ],
      ["list_imports", {}, "GET", "https://exa.test/websets/v0/imports"],
      ["get_import", { id: "im1" }, "GET", "https://exa.test/websets/v0/imports/im1"],
      [
        "update_import",
        { id: "im1", title: "t" },
        "PATCH",
        "https://exa.test/websets/v0/imports/im1",
      ],
      ["delete_import", { id: "im1" }, "DELETE", "https://exa.test/websets/v0/imports/im1"],
      [
        "create_websets_monitor",
        {
          websetId: "w1",
          cadence: { cron: "0 9 * * *" },
          behavior: { type: "search", config: { count: 5 } },
        },
        "POST",
        "https://exa.test/websets/v0/monitors",
      ],
      ["list_websets_monitors", {}, "GET", "https://exa.test/websets/v0/monitors"],
      ["get_websets_monitor", { id: "wm1" }, "GET", "https://exa.test/websets/v0/monitors/wm1"],
      [
        "update_websets_monitor",
        { id: "wm1", status: "disabled" },
        "PATCH",
        "https://exa.test/websets/v0/monitors/wm1",
      ],
      [
        "delete_websets_monitor",
        { id: "wm1" },
        "DELETE",
        "https://exa.test/websets/v0/monitors/wm1",
      ],
      [
        "list_websets_monitor_runs",
        { monitor: "wm1" },
        "GET",
        "https://exa.test/websets/v0/monitors/wm1/runs",
      ],
      [
        "get_websets_monitor_run",
        { monitor: "wm1", id: "r1" },
        "GET",
        "https://exa.test/websets/v0/monitors/wm1/runs/r1",
      ],
      [
        "create_webhook",
        { events: ["webset.idle"], url: "https://example.com/hook" },
        "POST",
        "https://exa.test/websets/v0/webhooks",
      ],
      ["list_webhooks", {}, "GET", "https://exa.test/websets/v0/webhooks"],
      ["get_webhook", { id: "wh1" }, "GET", "https://exa.test/websets/v0/webhooks/wh1"],
      [
        "update_webhook",
        { id: "wh1", events: ["webset.idle"] },
        "PATCH",
        "https://exa.test/websets/v0/webhooks/wh1",
      ],
      ["delete_webhook", { id: "wh1" }, "DELETE", "https://exa.test/websets/v0/webhooks/wh1"],
      [
        "list_webhook_attempts",
        { id: "wh1" },
        "GET",
        "https://exa.test/websets/v0/webhooks/wh1/attempts",
      ],
      ["list_events", {}, "GET", "https://exa.test/websets/v0/events"],
      ["get_event", { id: "ev1" }, "GET", "https://exa.test/websets/v0/events/ev1"],
      ["get_team_info", {}, "GET", "https://exa.test/websets/v0/teams/me"],
      ["create_api_key", { name: "k" }, "POST", "https://admin.test/team/api-keys"],
      ["list_api_keys", {}, "GET", "https://admin.test/team/api-keys"],
      ["get_api_key", { id: "k1" }, "GET", "https://admin.test/team/api-keys/k1"],
      ["update_api_key", { id: "k1", name: "n" }, "PUT", "https://admin.test/team/api-keys/k1"],
      ["delete_api_key", { id: "k1" }, "DELETE", "https://admin.test/team/api-keys/k1"],
      [
        "rotate_api_key",
        { id: "k1", gracePeriodSeconds: 60 },
        "POST",
        "https://admin.test/team/api-keys/k1/rotate",
      ],
      [
        "revoke_previous_api_key_secret",
        { id: "k1" },
        "POST",
        "https://admin.test/team/api-keys/k1/revoke-previous",
      ],
      ["get_api_key_usage", { id: "k1" }, "GET", "https://admin.test/team/api-keys/k1/usage"],
      ["get_team_credits", {}, "GET", "https://admin.test/team/credits"],
    ];

    const { tool: teamTool, calls: teamCalls } = setup(
      () => ({ body: { apiKey: { publicId: "pub", secret: "sk-new" } } }),
      { teamManagement: { baseUrl: "https://admin.test/team", onSecret: () => undefined } },
    );

    for (const [name, args, method, url] of matrix) {
      const isKeyIssuer = name === "create_api_key" || name === "rotate_api_key";
      const target = isKeyIssuer ? teamTool(name) : tool(name);
      const log = isKeyIssuer ? teamCalls : calls;
      const before = log.length;

      await target.call(args);

      expect(log.length, name).toBe(before + 1);

      const call = log[log.length - 1]!;

      expect(`${call.method} ${call.url.split("?")[0]}`, name).toBe(`${method} ${url}`);
    }
  });
});

describe("exaTools search", () => {
  it("sends the API key header and the documented body, without undefined fields", async () => {
    const { tool, calls } = setup();

    await tool("search").call({
      query: "ai agents",
      type: "deep",
      category: "news",
      numResults: 3,
      includeDomains: ["example.com"],
      contents: {
        text: { maxCharacters: 500, verbosity: "compact" },
        highlights: true,
        summary: { query: "why" },
        maxAgeHours: 0,
      },
      outputSchema: { type: "text", description: "brief" },
    });

    const call = calls[0]!;

    expect(call.headers["x-api-key"]).toBe(API_KEY);
    expect(call.headers["content-type"]).toBe("application/json");
    expect(call.body).toEqual({
      query: "ai agents",
      type: "deep",
      category: "news",
      numResults: 3,
      includeDomains: ["example.com"],
      contents: {
        text: { maxCharacters: 500, verbosity: "compact" },
        highlights: true,
        summary: { query: "why" },
        maxAgeHours: 0,
      },
      outputSchema: { type: "text", description: "brief" },
    });
  });

  it("sends the dynamic-highlights beta header only when needed", async () => {
    const { tool, calls } = setup();

    await tool("search").call({ query: "q", contents: { highlights: true } });
    await tool("search").call({ query: "q", contents: { highlights: { dynamic: true } } });

    expect(calls[0]!.headers["exa-beta"]).toBeUndefined();
    expect(calls[1]!.headers["exa-beta"]).toBe("dynamic-highlights-2026-08-28");
  });

  it("rejects search arguments outside the documented ranges", async () => {
    const { tool, fetchMock } = setup();

    await expect(tool("search").call({ query: "q", numResults: 101 })).rejects.toThrow();
    await expect(tool("search").call({ query: "q", type: "bogus" })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops response warnings but keeps notices and results", async () => {
    const { tool } = setup(() => ({
      body: {
        results: [{ title: "t", url: "https://example.com" }],
        warnings: [{ code: "IGNORED_FIELD", path: "/x", message: "m" }],
        notices: [{ code: "N", path: "/y", message: "n" }],
      },
    }));

    const result = (await tool("search").call({ query: "q" })) as Record<string, unknown>;

    expect(result.warnings).toBeUndefined();
    expect(result.notices).toHaveLength(1);
    expect(result.results).toHaveLength(1);
  });
});

describe("exaTools URL policy", () => {
  it("blocks private and non-http URLs for get_contents and find_similar before any request", async () => {
    const { tool, fetchMock } = setup();

    await expect(
      tool("get_contents").call({ urls: ["https://example.com", "http://169.254.169.254/latest"] }),
    ).rejects.toThrow(/private/);
    await expect(tool("find_similar").call({ url: "http://localhost:8080/x" })).rejects.toThrow(
      /private/,
    );
    await expect(tool("find_similar").call({ url: "file:///etc/passwd" })).rejects.toThrow(
      /protocol/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("applies allowedHosts and blockedHosts", async () => {
    const { tool, fetchMock } = setup(undefined, {
      allowedHosts: ["docs.anvia.dev"],
      blockedHosts: ["blocked.docs.anvia.dev"],
    });

    await expect(tool("get_contents").call({ urls: ["https://other.com/a"] })).rejects.toThrow(
      /allowedHosts/,
    );
    await expect(
      tool("find_similar").call({ url: "https://blocked.docs.anvia.dev/a" }),
    ).rejects.toThrow(/blocked/);
    expect(fetchMock).not.toHaveBeenCalled();

    await tool("get_contents").call({ urls: ["https://docs.anvia.dev/a"] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requires exactly one of urls or ids, and applies the URL policy to URL-shaped ids", async () => {
    const { tool, calls } = setup();

    await expect(tool("get_contents").call({})).rejects.toThrow(/exactly one/);
    await expect(
      tool("get_contents").call({ urls: ["https://example.com"], ids: ["x"] }),
    ).rejects.toThrow(/exactly one/);

    await tool("get_contents").call({ ids: ["doc-1"], text: true });
    expect(calls[0]!.body).toEqual({ ids: ["doc-1"], text: true });

    await expect(
      tool("get_contents").call({ ids: ["doc-1", "http://169.254.169.254/latest"] }),
    ).rejects.toThrow(/private/);
    await expect(tool("get_contents").call({ ids: ["file:///etc/passwd"] })).rejects.toThrow(
      /protocol/,
    );
    expect(calls).toHaveLength(1);

    await tool("get_contents").call({ ids: ["https://example.com/page"] });
    expect(calls).toHaveLength(2);

    await expect(tool("get_contents").call({ ids: ["localhost/admin"] })).rejects.toThrow(
      /private/,
    );
    expect(calls).toHaveLength(2);
  });

  it("applies allowedHosts to scheme-less ids", async () => {
    const { tool, fetchMock } = setup(undefined, { allowedHosts: ["docs.anvia.dev"] });

    await expect(tool("get_contents").call({ ids: ["internal.example.com/page"] })).rejects.toThrow(
      /allowedHosts/,
    );
    expect(fetchMock).not.toHaveBeenCalled();

    await tool("get_contents").call({ ids: ["docs.anvia.dev/page"] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("checks webhook target URLs", async () => {
    const { tool, fetchMock } = setup();

    await expect(
      tool("create_webhook").call({ events: ["webset.idle"], url: "http://127.0.0.1/hook" }),
    ).rejects.toThrow(/private/);
    await expect(
      tool("create_monitor").call({
        search: { query: "q" },
        webhook: { url: "http://10.0.0.5/hook" },
      }),
    ).rejects.toThrow(/private/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("exaTools Agent, Batch and Websets requests", () => {
  it("passes agent run options and the beta header", async () => {
    const { tool, calls } = setup();

    await tool("create_agent_run").call({
      query: "find companies",
      effort: "high",
      outputSchema: { type: "object" },
      budget: { maxCostDollars: 5 },
      exaBeta: ["a", "b"],
    });

    expect(calls[0]!.headers["exa-beta"]).toBe("a,b");
    expect(calls[0]!.body).toEqual({
      query: "find companies",
      effort: "high",
      outputSchema: { type: "object" },
      budget: { maxCostDollars: 5 },
    });
  });

  it("sends the batch beta header, forces POST, and rejects duplicates and streaming", async () => {
    const { tool, calls } = setup();

    await tool("create_batch").call({
      requests: [
        { customId: "a", url: "/search", body: { query: "q" } },
        { customId: "b", url: "/agent/runs", body: { query: "r" } },
      ],
    });

    expect(calls[0]!.headers["exa-beta"]).toBe("batches-2026-06-06");
    expect(
      (calls[0]!.body as { requests: { method: string }[] }).requests.map((r) => r.method),
    ).toEqual(["POST", "POST"]);

    await expect(
      tool("create_batch").call({
        requests: [
          { customId: "a", url: "/search", body: {} },
          { customId: "a", url: "/search", body: {} },
        ],
      }),
    ).rejects.toThrow(/Duplicate/);
    await expect(
      tool("create_batch").call({
        requests: [{ customId: "a", url: "/search", body: { stream: true } }],
      }),
    ).rejects.toThrow(/stream/);
    await tool("get_batch").call({ id: "b1" });
    expect(calls[1]!.headers["exa-beta"]).toBe("batches-2026-06-06");
  });

  it("encodes path ids and serializes query parameters", async () => {
    const { tool, calls } = setup();

    await tool("get_webset").call({ id: "a/b ?x", expand: ["items"] });
    await tool("list_websets").call({ limit: 5, search: "abc" });
    await tool("list_events").call({ types: ["webset.idle", "import.completed"] });
    await tool("list_monitors").call({ metadata: { team: "x" }, status: "active" });
    await tool("preview_webset").call({ search: { query: "q" }, searchPreview: true });

    expect(calls[0]!.url).toBe("https://exa.test/websets/v0/websets/a%2Fb%20%3Fx?expand=items");
    expect(calls[1]!.url).toBe("https://exa.test/websets/v0/websets?limit=5&search=abc");
    expect(calls[2]!.url).toBe(
      "https://exa.test/websets/v0/events?types=webset.idle&types=import.completed",
    );
    expect(calls[3]!.url).toBe("https://exa.test/monitors?status=active&metadata%5Bteam%5D=x");
    expect(calls[4]!.url).toBe("https://exa.test/websets/v0/websets/preview?search=true");
    expect(calls[4]!.body).toEqual({ search: { query: "q" } });
  });

  it("rejects ids that would escape their endpoint path", async () => {
    const { tool, fetchMock } = setup();

    await expect(tool("delete_monitor").call({ id: ".." })).rejects.toThrow(
      /Invalid Exa resource id/,
    );
    await expect(tool("get_webset_item").call({ webset: "w1", id: "." })).rejects.toThrow(
      /Invalid Exa resource id/,
    );
    await expect(tool("get_webset").call({ id: "a/../b" })).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe("https://exa.test/websets/v0/websets/a%2F..%2Fb");
  });

  it("maps create_webset arguments straight onto the Websets body", async () => {
    const { tool, calls } = setup();

    await tool("create_webset").call({
      search: { query: "AI startups", count: 20, entity: { type: "company" } },
      enrichments: [{ description: "CEO name", format: "text" }],
      externalId: "ext-1",
    });

    expect(calls[0]!.body).toEqual({
      search: { query: "AI startups", count: 20, entity: { type: "company" } },
      enrichments: [{ description: "CEO name", format: "text" }],
      externalId: "ext-1",
    });
  });

  it("refuses an unscoped batch_monitors filter", async () => {
    const { tool, fetchMock } = setup();

    await expect(tool("batch_monitors").call({ action: "delete", filter: {} })).rejects.toThrow(
      /filter/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("exaTools approval defaults", () => {
  it("gates destructive and data-egress tools but not reads", () => {
    const { kit } = setup(undefined, {
      teamManagement: { onSecret: () => undefined },
    });
    const gated = kit.tools.filter((t) => t.requiresApproval === true).map((t) => t.name);

    expect(gated).toEqual(
      expect.arrayContaining([
        "create_monitor",
        "delete_monitor",
        "batch_monitors",
        "delete_agent_run",
        "delete_batch",
        "delete_webset",
        "delete_webhook",
        "create_webhook",
        "create_api_key",
        "rotate_api_key",
        "delete_api_key",
      ]),
    );
    expect(gated).not.toContain("search");
    expect(gated).not.toContain("get_contents");
    expect(gated).not.toContain("list_websets");
  });

  it("lets requiresApproval override the defaults", () => {
    const { kit } = setup(undefined, { requiresApproval: { delete_webset: false, search: true } });
    const byName = new Map(kit.tools.map((t) => [t.name, t.requiresApproval]));

    expect(byName.get("delete_webset")).toBe(false);
    expect(byName.get("search")).toBe(true);
  });
});

describe("exaTools Team Management", () => {
  it("is opt-in, and key-issuing tools need onSecret", () => {
    expect(setup().kit.tools.some((t) => t.name === "get_team_credits")).toBe(false);

    const readOnly = setup(undefined, { teamManagement: {} }).kit.tools.map((t) => t.name);

    expect(readOnly).toContain("get_team_credits");
    expect(readOnly).not.toContain("create_api_key");
    expect(readOnly).not.toContain("rotate_api_key");
  });

  it("hands new secrets to onSecret and never returns them to the model", async () => {
    const onSecret = vi.fn();
    const { tool, calls } = setup(
      () => ({
        body: {
          apiKey: { id: "sk-new-secret", publicId: "pub_1", secret: "sk-new-secret", name: "k" },
        },
      }),
      { teamManagement: { onSecret, apiKey: "svc-key-456" } },
    );

    const created = await tool("create_api_key").call({ name: "k" });

    expect(onSecret).toHaveBeenCalledWith({
      operation: "create_api_key",
      publicId: "pub_1",
      secret: "sk-new-secret",
    });
    expect(JSON.stringify(created)).not.toContain("sk-new-secret");
    expect(calls[0]!.url).toBe("https://admin-api.exa.ai/team-management/api-keys");
    expect(calls[0]!.headers["x-api-key"]).toBe("svc-key-456");
  });

  it("strips secrets from listed keys", async () => {
    const { tool } = setup(
      () => ({
        body: { apiKeys: [{ id: "sk-leak", publicId: "pub_1", name: "k" }] },
      }),
      { teamManagement: {} },
    );

    expect(JSON.stringify(await tool("list_api_keys").call({}))).not.toContain("sk-leak");
  });
});

describe("exaTools one-time secrets", () => {
  it("delivers webhook and monitor signing secrets to onWebhookSecret, not the model", async () => {
    const onWebhookSecret = vi.fn();
    const hook = setup(
      () => ({ body: { id: "wh_1", url: "https://example.com/h", secret: "whsec_1" } }),
      {
        onWebhookSecret,
      },
    );

    const webhook = await hook.tool("create_webhook").call({
      events: ["webset.idle"],
      url: "https://example.com/h",
    });

    expect(onWebhookSecret).toHaveBeenCalledWith({
      operation: "create_webhook",
      id: "wh_1",
      secret: "whsec_1",
    });
    expect(JSON.stringify(webhook)).not.toContain("whsec_1");

    const monitor = setup(() => ({ body: { id: "mon_1", webhookSecret: "whsec_2" } }), {
      onWebhookSecret,
    });
    const created = await monitor.tool("create_monitor").call({
      search: { query: "q" },
      webhook: { url: "https://example.com/h" },
    });

    expect(onWebhookSecret).toHaveBeenLastCalledWith({
      operation: "create_monitor",
      id: "mon_1",
      secret: "whsec_2",
    });
    expect(JSON.stringify(created)).not.toContain("whsec_2");
  });

  it("drops the secret when no callback is configured", async () => {
    const { tool } = setup(() => ({ body: { id: "wh_1", secret: "whsec_1" } }));

    expect(
      JSON.stringify(
        await tool("create_webhook").call({
          events: ["webset.idle"],
          url: "https://example.com/h",
        }),
      ),
    ).not.toContain("whsec_1");
  });

  it("reports the created resource id, without the secret, when delivery fails", async () => {
    const { tool } = setup(() => ({ body: { id: "wh_9", secret: "whsec_9" } }), {
      onWebhookSecret: () => {
        throw new Error("vault down whsec_9");
      },
    });

    const error = await Promise.resolve(
      tool("create_webhook").call({ events: ["webset.idle"], url: "https://example.com/h" }),
    ).then(
      () => undefined,
      (e: Error) => e,
    );

    expect(error?.message).toMatch(/wh_9.*was created/);
    expect(error?.message).not.toContain("whsec_9");
  });

  it("reports the key id, without the secret, when API key delivery fails", async () => {
    const { tool } = setup(() => ({ body: { apiKey: { publicId: "pub_9", secret: "sk-9" } } }), {
      teamManagement: {
        onSecret: () => {
          throw new Error("disk full sk-9");
        },
      },
    });

    const error = await Promise.resolve(tool("create_api_key").call({ name: "k" })).then(
      () => undefined,
      (e: Error) => e,
    );

    expect(error?.message).toMatch(/pub_9.*was created/);
    expect(error?.message).not.toContain("sk-9");
  });
});

describe("exaTools safety", () => {
  it("scrubs the API key from errors", async () => {
    const { tool } = setup(() => ({
      status: 401,
      text: `bad key ${API_KEY}`,
    }));

    const error = await Promise.resolve(tool("search").call({ query: "q" })).then(
      () => undefined,
      (e: unknown) => e as Error,
    );

    expect(error?.message).toMatch(/401/);
    expect(error?.message).not.toContain(API_KEY);
  });

  it("never echoes the API key in results", async () => {
    const { tool } = setup(() => ({
      body: { results: [{ title: `leaked ${API_KEY}`, url: "https://e.com" }] },
    }));

    expect(JSON.stringify(await tool("search").call({ query: "q" }))).not.toContain(API_KEY);
  });

  it("bounds response bytes, field length, and total characters", async () => {
    const huge = setup(() => ({ text: "x".repeat(500) }), { maxBytes: 100 });

    await expect(huge.tool("search").call({ query: "q" })).rejects.toThrow(/exceeded 100 bytes/);

    const long = setup(() => ({ body: { results: [{ text: "y".repeat(5000) }] } }), {
      maxFieldChars: 100,
    });
    const fieldResult = (await long.tool("search").call({ query: "q" })) as {
      truncated: boolean;
      results: { text: string }[];
    };

    expect(fieldResult.truncated).toBe(true);
    expect(fieldResult.results[0]!.text.length).toBeLessThan(200);

    const wide = setup(
      () => ({ body: { results: Array.from({ length: 50 }, (_, i) => ({ title: `t${i}` })) } }),
      { maxChars: 200 },
    );
    const capped = (await wide.tool("search").call({ query: "q" })) as {
      truncated: boolean;
      partialJson: string;
    };

    expect(capped.truncated).toBe(true);
    expect(capped.partialJson.length).toBe(200);
  });

  it("times out slow requests and does not follow redirects", async () => {
    const slow = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    const kit = exaTools({
      apiKey: API_KEY,
      baseUrl: "https://exa.test",
      fetch: slow as unknown as typeof fetch,
      timeoutMs: 20,
    });

    await expect(kit.tools.find((t) => t.name === "search")!.call({ query: "q" })).rejects.toThrow(
      /timed out/,
    );

    const { tool, fetchMock } = setup();

    await tool("search").call({ query: "q" });
    expect((fetchMock.mock.calls[0]![1] as RequestInit).redirect).toBe("error");
  });

  it("validates construction options", () => {
    expect(() => exaTools({ apiKey: "  " })).toThrow(/apiKey/);
    expect(() => exaTools({ apiKey: "k", baseUrl: "ftp://x" })).toThrow();
    expect(() => exaTools({ apiKey: "k", baseUrl: "https://u:p@x.test" })).toThrow(/credentials/);
    expect(() => exaTools({ apiKey: "k", maxChars: 0 })).toThrow(RangeError);
  });

  it("applies include, exclude, and prefix", () => {
    const included = setup(undefined, { include: ["search", "answer"], prefix: "exa_" }).kit;

    expect(included.tools.map((t) => t.name)).toEqual(["exa_search", "exa_answer"]);

    const excluded = setup(undefined, { exclude: ["search"] }).kit;

    expect(excluded.tools.some((t) => t.name === "search")).toBe(false);
    expect(excluded.tools.some((t) => t.name === "answer")).toBe(true);
  });

  it("returns an ok marker for empty responses", async () => {
    const { tool } = setup(() => ({ text: "" }));

    expect(await tool("delete_monitor").call({ id: "m1" })).toEqual({ ok: true });
  });
});

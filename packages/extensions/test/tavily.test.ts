import { describe, expect, it, vi } from "vitest";
import { tavilyTools, type TavilyToolsOptions } from "../src/tools/tavily";

const API_KEY = "tvly-secret-key-123";
const publicResolver = async () => [{ address: "93.184.216.34", family: 4 }];

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function setup(handler: Handler, options: Partial<TavilyToolsOptions> = {}) {
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init ?? {}),
  );
  const kit = tavilyTools({
    apiKey: API_KEY,
    baseUrl: "https://tavily.test/",
    enterpriseBaseUrl: "https://keys.tavily.test",
    resolveAddress: publicResolver,
    fetch: fetchMock as unknown as typeof globalThis.fetch,
    ...options,
  });
  const tool = (name: string) => kit.tools.find((t) => t.name === name)!;
  const lastCall = () => {
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    const headers = new Headers(init?.headers);

    return {
      url: String(url),
      method: init?.method,
      headers,
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    };
  };

  return { kit, tool, fetchMock, lastCall };
}

describe("tavilyTools toolkit", () => {
  it("exposes one tool per Tavily endpoint and gates key management behind approval", () => {
    const { kit } = setup(() => json({}));

    expect(kit.tools.map((t) => t.name)).toEqual([
      "tavily_search",
      "tavily_extract",
      "tavily_crawl",
      "tavily_map",
      "tavily_research",
      "tavily_research_stream",
      "tavily_research_get",
      "tavily_feedback",
      "tavily_usage",
      "tavily_logs",
      "tavily_generate_keys",
      "tavily_deactivate_keys",
      "tavily_key_info",
      "tavily_org_usage",
    ]);

    const approval = (name: string) =>
      (kit.tools.find((t) => t.name === name) as { requiresApproval?: unknown }).requiresApproval;

    expect(approval("tavily_generate_keys")).toBe(true);
    expect(approval("tavily_deactivate_keys")).toBe(true);
    expect(approval("tavily_search")).not.toBe(true);
  });

  it("honors include and prefix options", () => {
    const { kit } = setup(() => json({}), { include: ["tavily_search"], prefix: "web_" });

    expect(kit.tools.map((t) => t.name)).toEqual(["web_tavily_search"]);
  });

  it("rejects an empty API key", () => {
    expect(() => tavilyTools({ apiKey: "  " })).toThrow(/apiKey/);
  });

  it("sends search with docs parameter names, bearer auth, and tracking headers", async () => {
    const { tool, lastCall } = setup(
      () => json({ query: "q", results: [{ url: "https://a.test/", content: "hi" }] }),
      { projectId: "proj-1", sessionId: "sess-1", humanId: "h_1" },
    );

    await tool("tavily_search").call({
      query: "q",
      search_depth: "advanced",
      max_results: 5,
      include_domains: ["a.test"],
      topic: "news",
    });

    const call = lastCall();

    expect(call.url).toBe("https://tavily.test/search");
    expect(call.method).toBe("POST");
    expect(call.headers.get("authorization")).toBe(`Bearer ${API_KEY}`);
    expect(call.headers.get("x-project-id")).toBe("proj-1");
    expect(call.headers.get("x-session-id")).toBe("sess-1");
    expect(call.headers.get("x-human-id")).toBe("h_1");
    expect(call.body).toEqual({
      query: "q",
      search_depth: "advanced",
      max_results: 5,
      include_domains: ["a.test"],
      topic: "news",
    });
  });

  it("validates parameters against the documented bounds", async () => {
    const { tool, fetchMock } = setup(() => json({}));

    await expect(tool("tavily_search").call({ query: "q", max_results: 21 })).rejects.toThrow();
    await expect(
      tool("tavily_search").call({ query: "q", search_depth: "deep" }),
    ).rejects.toThrow();
    await expect(tool("tavily_extract").call({ urls: [] })).rejects.toThrow();
    await expect(
      tool("tavily_crawl").call({ url: "https://a.test/", max_depth: 6 }),
    ).rejects.toThrow();
    await expect(tool("tavily_deactivate_keys").call({})).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("caps content per result and in total, and flags truncation", async () => {
    const { tool } = setup(
      () =>
        json({
          query: "q",
          results: [1, 2, 3].map((n) => ({
            url: `https://a.test/${n}`,
            content: "short",
            raw_content: "x".repeat(100),
          })),
        }),
      { maxCharsPerResult: 50, maxTotalChars: 120 },
    );

    const result = (await tool("tavily_search").call({
      query: "q",
      include_raw_content: true,
    })) as {
      truncated: boolean;
      results: { content: string; raw_content: string }[];
    };

    expect(result.truncated).toBe(true);
    expect(result.results.every((r) => r.raw_content.length <= 50)).toBe(true);
    expect(
      result.results.reduce((n, r) => n + r.raw_content.length + r.content.length, 0),
    ).toBeLessThanOrEqual(120);
  });

  it("clips an oversized search answer to the content budget", async () => {
    const { tool } = setup(() => json({ query: "q", answer: "a".repeat(500), results: [] }), {
      maxCharsPerResult: 60,
      maxTotalChars: 200,
    });

    const result = (await tool("tavily_search").call({ query: "q", include_answer: true })) as {
      answer: string;
      truncated: boolean;
    };

    expect(result.answer.length).toBeLessThanOrEqual(60);
    expect(result.truncated).toBe(true);
  });

  it("scrubs the API key from errors and results", async () => {
    const failing = setup(() => json({ detail: { error: `bad key ${API_KEY}` } }, 401));

    const message = await (async () => failing.tool("tavily_search").call({ query: "q" }))().then(
      () => "",
      (error: unknown) => (error instanceof Error ? error.message : ""),
    );

    expect(message).toContain("401");
    expect(message).not.toContain(API_KEY);

    const echoing = setup(() =>
      json({ query: "q", results: [{ url: "https://a.test/", content: `leak ${API_KEY}` }] }),
    );
    const result = await echoing.tool("tavily_search").call({ query: "q" });

    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });

  it("rejects results larger than maxOutputChars", async () => {
    const { tool } = setup(
      () =>
        json({ query: "q", results: [], images: Array.from({ length: 50 }, () => "u".repeat(40)) }),
      { maxOutputChars: 500 },
    );

    await expect(tool("tavily_search").call({ query: "q" })).rejects.toThrow(/exceeds 500/);
  });

  it("stops reading a response past maxResponseBytes", async () => {
    const { tool } = setup(
      () => json({ query: "q", results: [{ url: "https://a.test/", content: "x".repeat(5000) }] }),
      {
        maxResponseBytes: 1000,
      },
    );

    await expect(tool("tavily_search").call({ query: "q" })).rejects.toThrow(/exceeded 1000 bytes/);
  });

  it("runs extract URLs through the SSRF policy and filters returned URLs", async () => {
    const { tool, fetchMock } = setup(() =>
      json({
        results: [
          { url: "https://docs.anvia.dev/a", raw_content: "ok" },
          { url: "http://169.254.169.254/meta", raw_content: "leak" },
        ],
        failed_results: [{ url: "http://127.0.0.1/admin", error: "nope" }],
        response_time: 1,
      }),
    );

    await expect(
      tool("tavily_extract").call({ urls: ["https://docs.anvia.dev/a", "http://localhost/x"] }),
    ).rejects.toThrow(/private/);
    await expect(tool("tavily_extract").call({ urls: ["http://10.0.0.5/"] })).rejects.toThrow(
      /private/,
    );
    expect(fetchMock).not.toHaveBeenCalled();

    const result = (await tool("tavily_extract").call({ urls: ["https://docs.anvia.dev/a"] })) as {
      results: { url: string }[];
      failed_results: unknown[];
      skippedUnsafeUrls: number;
    };

    expect(result.results.map((r) => r.url)).toEqual(["https://docs.anvia.dev/a"]);
    expect(result.failed_results).toEqual([]);
    expect(result.skippedUnsafeUrls).toBe(2);
  });

  it("applies the host policy to crawl and map start URLs", async () => {
    const { tool, fetchMock } = setup(() => json({ results: [] }), {
      allowedHosts: ["docs.anvia.dev"],
    });

    await expect(tool("tavily_crawl").call({ url: "https://evil.com/" })).rejects.toThrow(
      /allowedHosts/,
    );
    await expect(tool("tavily_map").call({ url: "https://evil.com/" })).rejects.toThrow(
      /allowedHosts/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("filters unsafe crawl pages and map URLs and caps limit", async () => {
    const { tool, lastCall } = setup((url) =>
      url.endsWith("/crawl")
        ? json({
            base_url: "https://docs.anvia.dev",
            results: [
              { url: "https://docs.anvia.dev/a", raw_content: "ok" },
              { url: "http://192.168.1.1/", raw_content: "leak" },
            ],
          })
        : json({
            base_url: "https://docs.anvia.dev",
            results: [
              "https://docs.anvia.dev/x",
              "http://127.0.0.1/admin",
              "https://docs.anvia.dev/y",
            ],
          }),
    );

    const crawled = (await tool("tavily_crawl").call({
      url: "https://docs.anvia.dev/",
      max_depth: 2,
      select_paths: ["/docs/.*"],
    })) as { results: { url: string }[]; skippedUnsafeUrls: number };

    expect(lastCall().url).toBe("https://tavily.test/crawl");
    expect(lastCall().body).toEqual({
      url: "https://docs.anvia.dev/",
      max_depth: 2,
      select_paths: ["/docs/.*"],
    });
    expect(crawled.results.map((r) => r.url)).toEqual(["https://docs.anvia.dev/a"]);
    expect(crawled.skippedUnsafeUrls).toBe(1);

    const mapped = (await tool("tavily_map").call({
      url: "https://docs.anvia.dev/",
      limit: 2,
    })) as {
      results: string[];
    };

    expect(mapped.results).toEqual(["https://docs.anvia.dev/x", "https://docs.anvia.dev/y"]);
    await expect(
      tool("tavily_map").call({ url: "https://docs.anvia.dev/", limit: 101 }),
    ).rejects.toThrow();
  });

  it("creates a research task and fetches its status and result", async () => {
    const { tool, lastCall } = setup(
      (url) => {
        if (url.endsWith("/research")) {
          return json({ request_id: "req-1", status: "pending", model: "mini" }, 201);
        }

        if (url.includes("req-pending")) {
          return json({ request_id: "req-pending", status: "in_progress", response_time: 3 }, 202);
        }

        return json({
          request_id: "req-1",
          status: "completed",
          content: "r".repeat(500),
          sources: [{ title: "T", url: "https://a.test/" }],
        });
      },
      { maxTotalChars: 100 },
    );

    const created = (await tool("tavily_research").call({
      input: "topic",
      model: "pro",
      citation_format: "apa",
      files: [{ name: "n.md", data: "aGk=" }],
    })) as { request_id: string };

    expect(created.request_id).toBe("req-1");
    expect(lastCall().body).toEqual({
      input: "topic",
      model: "pro",
      citation_format: "apa",
      files: [{ name: "n.md", data: "aGk=" }],
    });
    expect(lastCall().body).not.toHaveProperty("stream");

    const pending = (await tool("tavily_research_get").call({ request_id: "req-pending" })) as {
      status: string;
    };

    expect(pending.status).toBe("in_progress");
    expect(lastCall().method).toBe("GET");

    const done = (await tool("tavily_research_get").call({
      request_id: "req/1",
      include_usage: true,
    })) as { status: string; content: string; truncated: boolean };

    expect(lastCall().url).toBe("https://tavily.test/research/req%2F1?include_usage=true");
    expect(done.status).toBe("completed");
    expect(done.content.length).toBeLessThanOrEqual(100);
    expect(done.truncated).toBe(true);
  });

  it("folds a streamed research run into one result and surfaces stream errors", async () => {
    const event = (delta: unknown, extra: Record<string, unknown> = {}) =>
      `data: ${JSON.stringify({ id: "e", object: "chat.completion.chunk", model: "mini", choices: [{ delta }], ...extra })}\n\n`;
    const stream = [
      event({
        role: "assistant",
        tool_calls: {
          type: "tool_call",
          tool_call: [{ name: "WebSearch", id: "1", arguments: "x", queries: ["q1", "q2"] }],
        },
      }),
      event({ role: "assistant", content: "# Report\n" }),
      event({ role: "assistant", content: "Body" }),
      event({ role: "assistant", sources: [{ url: "https://a.test/", title: "A" }] }),
      "event: done\n\n",
    ].join("");
    const { tool, lastCall } = setup(
      () => new Response(stream, { headers: { "content-type": "text/event-stream" } }),
    );

    const result = (await tool("tavily_research_stream").call({ input: "topic" })) as {
      content: string;
      sources: { url: string }[];
      searchQueries: string[];
      completed: boolean;
      model: string;
    };

    expect(lastCall().body).toEqual({ input: "topic", stream: true });
    expect(result).toMatchObject({
      content: "# Report\nBody",
      searchQueries: ["q1", "q2"],
      completed: true,
      model: "mini",
    });
    expect(result.sources.map((s) => s.url)).toEqual(["https://a.test/"]);

    const failing = setup(
      () => new Response(`data: ${JSON.stringify({ object: "error", error: "boom" })}\n\n`),
    );

    await expect(failing.tool("tavily_research_stream").call({ input: "topic" })).rejects.toThrow(
      /boom/,
    );
  });

  it("calls feedback, usage, and logs with documented shapes", async () => {
    const { tool, lastCall } = setup(() => json({ ok: true }));

    await expect(tool("tavily_feedback").call({ comment: "good" })).rejects.toThrow(
      /request_id or a session_id/,
    );

    await tool("tavily_feedback").call({
      request_id: "r1",
      agent_score: 5,
      urls_scores: [{ url: "https://a.test/", agent_score: "good" }],
    });
    expect(lastCall().url).toBe("https://tavily.test/feedback");

    await tool("tavily_usage").call({ project_id: "p9" });
    expect(lastCall().method).toBe("GET");
    expect(lastCall().url).toBe("https://tavily.test/usage");
    expect(lastCall().headers.get("x-project-id")).toBe("p9");

    await tool("tavily_logs").call({ limit: 5, endpoints: ["search"], filter_by_api_key: true });
    expect(lastCall().url).toBe("https://tavily.test/logs");
    expect(lastCall().body).toEqual({ limit: 5, endpoints: ["search"], filter_by_api_key: true });

    await tool("tavily_org_usage").call({ organization_name: "Acme", depth: "pro" });
    expect(lastCall().url).toBe("https://tavily.test/org-usage");
  });

  it("routes Enterprise key endpoints to the key-management host", async () => {
    const { tool, lastCall } = setup((url) =>
      url.endsWith("/generate-keys")
        ? json({ keys: ["tvly-new"], request_id: "gen-1" })
        : json({ ok: true }),
    );

    const generated = (await tool("tavily_generate_keys").call({
      permission_level: "user",
      count: 2,
      ttl_hours: 24,
    })) as { keys: string[] };

    expect(lastCall().url).toBe("https://keys.tavily.test/generate-keys");
    expect(lastCall().body).toEqual({ permission_level: "user", count: 2, ttl_hours: 24 });
    expect(generated.keys).toEqual(["tvly-new"]);

    await tool("tavily_deactivate_keys").call({ request_id: "gen-1" });
    expect(lastCall().url).toBe("https://keys.tavily.test/deactivate-keys");
    expect(lastCall().body).toEqual({ request_id: "gen-1" });

    await tool("tavily_key_info").call({});
    expect(lastCall().url).toBe("https://keys.tavily.test/key-info");
    expect(lastCall().method).toBe("GET");
    expect(lastCall().body).toBeUndefined();
    expect(lastCall().headers.get("authorization")).toBe(`Bearer ${API_KEY}`);
  });

  it("times out slow requests", async () => {
    const { tool } = setup(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
      { timeoutMs: 20 },
    );

    await expect(tool("tavily_search").call({ query: "q" })).rejects.toThrow(/timed out/);
  });
});

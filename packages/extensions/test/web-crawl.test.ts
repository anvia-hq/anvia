import { describe, expect, it, vi } from "vitest";
import { firecrawlCrawl, jinaCrawl, webCrawl, type WebCrawlProvider } from "../src/tools/web-crawl";

const publicResolver = async () => [{ address: "93.184.216.34", family: 4 }];
const find = (kit: ReturnType<typeof webCrawl>, name: string) =>
  kit.tools.find((t) => t.name === name)!;

describe("webCrawl toolkit", () => {
  it("exposes only the tools the provider implements", () => {
    const kit = webCrawl({
      provider: { name: "c", crawl: async () => ({ pages: [] }) },
      resolveAddress: publicResolver,
    });

    expect(kit.tools.map((t) => t.name)).toEqual(["crawl"]);
  });

  it("blocks private start URLs and filters unsafe returned URLs", async () => {
    const provider: WebCrawlProvider = {
      name: "c",
      crawl: vi.fn(async () => ({
        pages: [
          { url: "https://docs.anvia.dev/a", content: "ok" },
          { url: "http://169.254.169.254/meta", content: "leak" },
        ],
      })),
      map: async () => ({ urls: ["https://docs.anvia.dev/x", "http://127.0.0.1/admin"] }),
    };
    const kit = webCrawl({ provider, resolveAddress: publicResolver });

    await expect(find(kit, "crawl").call({ url: "http://localhost/" })).rejects.toThrow(/private/);
    expect(provider.crawl).not.toHaveBeenCalled();

    const crawled = (await find(kit, "crawl").call({ url: "https://docs.anvia.dev/" })) as {
      pages: { url: string }[];
      skippedUnsafeUrls: number;
    };
    expect(crawled.pages.map((p) => p.url)).toEqual(["https://docs.anvia.dev/a"]);
    expect(crawled.skippedUnsafeUrls).toBe(1);

    const mapped = (await find(kit, "map_site").call({ url: "https://docs.anvia.dev/" })) as {
      urls: string[];
    };
    expect(mapped.urls).toEqual(["https://docs.anvia.dev/x"]);
  });

  it("applies host policy, page limits, and character caps", async () => {
    const crawl = vi.fn(async () => ({
      pages: [1, 2, 3].map((n) => ({
        url: `https://docs.anvia.dev/${n}`,
        content: "x".repeat(100),
      })),
    }));
    const kit = webCrawl({
      provider: { name: "c", crawl },
      allowedHosts: ["docs.anvia.dev"],
      resolveAddress: publicResolver,
      maxPages: 3,
      maxPagesLimit: 3,
      maxCharsPerPage: 50,
      maxTotalChars: 120,
    });
    const tool = find(kit, "crawl");

    await expect(tool.call({ url: "https://evil.com/" })).rejects.toThrow(/allowedHosts/);
    await expect(tool.call({ url: "https://docs.anvia.dev/", maxPages: 4 })).rejects.toThrow();

    const result = (await tool.call({ url: "https://docs.anvia.dev/" })) as {
      truncated: boolean;
      pages: { content: string }[];
    };
    expect(crawl).toHaveBeenCalledWith(expect.objectContaining({ maxPages: 3, maxDepth: 2 }));
    expect(result.truncated).toBe(true);
    expect(result.pages.reduce((n, p) => n + p.content.length, 0)).toBeLessThanOrEqual(
      120 + 3 * 20,
    );
  });

  it("requires a prompt or schema for extract and checks the URLs", async () => {
    const extract = vi.fn(async ({ urls }: { urls: readonly string[] }) => ({
      results: urls.map((url) => ({ url, data: { title: "T" } })),
    }));
    const kit = webCrawl({ provider: { name: "c", extract }, resolveAddress: publicResolver });
    const tool = find(kit, "extract");

    await expect(tool.call({ urls: ["https://a.com/"] })).rejects.toThrow(/prompt or a schema/);
    await expect(tool.call({ urls: ["http://10.0.0.1/"], prompt: "p" })).rejects.toThrow(/private/);
    await expect(tool.call({ urls: ["https://a.com/"], prompt: "p" })).resolves.toMatchObject({
      results: [{ url: "https://a.com/", data: { title: "T" } }],
    });
  });
});

describe("firecrawl crawl provider", () => {
  it("starts a crawl, polls to completion, maps, and extracts", async () => {
    const calls: { url: string; method?: string | undefined; body?: unknown }[] = [];
    let polls = 0;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method, body: init?.body });

      if (url.endsWith("/crawl")) return Response.json({ success: true, id: "job 1" });

      if (url.endsWith("/crawl/job%201")) {
        polls += 1;
        return Response.json(
          polls < 2
            ? { status: "scraping" }
            : {
                status: "completed",
                data: [{ markdown: "# A", metadata: { title: "A", sourceURL: "https://s.com/a" } }],
              },
        );
      }

      if (url.endsWith("/map"))
        return Response.json({ links: ["https://s.com/a", "https://s.com/b"] });

      return Response.json({ success: true, data: { json: { price: 5 } } });
    });
    const provider = firecrawlCrawl({ apiKey: "fc", fetch: fetchMock, pollIntervalMs: 0 });

    const crawled = await provider.crawl!({
      url: "https://s.com/",
      maxPages: 5,
      maxDepth: 1,
      excludePaths: ["/blog"],
    });
    expect(crawled.pages).toEqual([{ url: "https://s.com/a", title: "A", content: "# A" }]);
    expect(JSON.parse(calls[0]!.body as string)).toMatchObject({
      limit: 5,
      maxDepth: 1,
      excludePaths: ["/blog"],
    });

    expect((await provider.map!({ url: "https://s.com/", limit: 1 })).urls).toEqual([
      "https://s.com/a",
    ]);
    expect(
      await provider.extract!({ urls: ["https://s.com/a"], schema: { type: "object" } }),
    ).toEqual({ results: [{ url: "https://s.com/a", data: { price: 5 } }] });
  });

  it("cancels and returns partial results when maxWaitMs passes, and scrubs the key", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);

      if (init?.method === "DELETE") return Response.json({});

      if (url.endsWith("/crawl")) return Response.json({ id: "j" });

      return Response.json({ status: "scraping", data: [] });
    });
    const provider = firecrawlCrawl({ apiKey: "fc", fetch: fetchMock, maxWaitMs: 0 });

    await expect(
      provider.crawl!({ url: "https://s.com/", maxPages: 1, maxDepth: 0 }),
    ).resolves.toEqual({
      pages: [],
    });
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true);

    const failing = firecrawlCrawl({
      apiKey: "fc-key",
      fetch: async () => new Response("denied fc-key", { status: 402 }),
    });
    const error = await failing.map!({ url: "https://s.com/", limit: 1 }).catch((e: Error) => e);

    expect((error as Error).message).not.toContain("fc-key");
  });
});

describe("jina crawl provider", () => {
  it("walks same-origin links breadth-first within page and depth limits", async () => {
    const site: Record<string, { links: Record<string, string> }> = {
      "https://s.com/": {
        links: { a: "/a", b: "https://s.com/b#frag", ext: "https://other.com/x", blog: "/blog/1" },
      },
      "https://s.com/a": { links: { home: "/", deep: "/a/deep" } },
      "https://s.com/b": { links: {} },
    };
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const target = String(input).replace("https://r.jina.ai/", "");
      const page = site[target];

      if (page === undefined) return new Response("nope", { status: 404 });

      return Response.json({
        data: { title: target, url: target, content: "c", links: page.links },
      });
    });
    const provider = jinaCrawl({ fetch: fetchMock });

    const result = await provider.crawl!({
      url: "https://s.com/",
      maxPages: 10,
      maxDepth: 1,
      excludePaths: ["/blog"],
    });

    expect(result.pages.map((p) => p.url)).toEqual([
      "https://s.com/",
      "https://s.com/a",
      "https://s.com/b",
    ]);
    expect(provider.map).toBeUndefined();
    expect(provider.extract).toBeUndefined();

    const limited = await provider.crawl!({ url: "https://s.com/", maxPages: 2, maxDepth: 3 });
    expect(limited.pages).toHaveLength(2);
  });
});

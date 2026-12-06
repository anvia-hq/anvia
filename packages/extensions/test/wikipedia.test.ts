import { describe, expect, it, vi } from "vitest";
import { wikipedia } from "../src/tools/wikipedia";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function toolkitWith(handler: (url: URL) => Response | Promise<Response>, maxChars?: number) {
  const fetchMock = vi.fn<typeof fetch>(async (input) => handler(new URL(String(input))));
  const options: Parameters<typeof wikipedia>[0] = {
    baseUrl: "https://wiki.test",
    fetch: fetchMock,
  };

  if (maxChars !== undefined) options.maxChars = maxChars;

  const kit = wikipedia(options);
  const call = async (name: string, args: Record<string, unknown>) => {
    const tool = kit.tools.find((candidate) => candidate.name === name);

    if (tool === undefined) throw new Error(`missing tool ${name}`);

    return tool.call(args);
  };

  return { kit, call, fetchMock };
}

describe("wikipedia toolkit", () => {
  it("searches and returns trimmed snippets with article URLs", async () => {
    const { call, fetchMock } = toolkitWith(() =>
      jsonResponse({
        batchcomplete: true,
        query: {
          searchinfo: { totalhits: 4213, suggestion: "nvida" },
          search: [
            {
              pageid: 39120,
              title: "Nvidia",
              snippet: 'The <span class="searchmatch">Nvidia</span> Corporation &amp; friends',
              wordcount: 20160,
              timestamp: "2026-12-05T18:39:01Z",
            },
          ],
        },
      }),
    );

    const result = (await call("wikipedia_search", { query: "nvidia" })) as {
      totalHits: number;
      suggestion: string | null;
      results: { title: string; snippet: string; url: string }[];
    };

    expect(result.totalHits).toBe(4213);
    expect(result.suggestion).toBe("nvida");
    expect(result.results[0]).toMatchObject({
      title: "Nvidia",
      snippet: "The Nvidia Corporation & friends",
      url: "https://wiki.test/wiki/Nvidia",
    });

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.pathname).toBe("/w/api.php");
    expect(url.searchParams.get("list")).toBe("search");
    expect(url.searchParams.get("srsearch")).toBe("nvidia");
    expect(url.searchParams.get("srlimit")).toBe("5");
    expect(url.searchParams.get("formatversion")).toBe("2");
  });

  it("reads an article, adopts the canonical title, and truncates long text", async () => {
    const { call } = toolkitWith(
      () =>
        jsonResponse({
          query: {
            pages: [
              {
                pageid: 39120,
                title: "Nvidia",
                extract: "Nvidia Corporation is an American company.",
                fullurl: "https://wiki.test/wiki/Nvidia",
              },
            ],
          },
        }),
      40,
    );

    const result = (await call("wikipedia_page", { title: "nvidea" })) as {
      title: string;
      pageId: number;
      text: string;
      truncated: boolean;
      intro: boolean;
      url: string;
    };

    expect(result.title).toBe("Nvidia");
    expect(result.pageId).toBe(39120);
    expect(result.url).toBe("https://wiki.test/wiki/Nvidia");
    expect(result.intro).toBe(false);
    expect(result.truncated).toBe(true);
    expect(result.text.length).toBe(40);
    expect(result.text).toMatch(/^Nvidia Corporation is an[\s\S]*\[truncated\]$/);
  });

  it("asks for the lead section only when intro is set", async () => {
    const { call, fetchMock } = toolkitWith(() =>
      jsonResponse({
        query: { pages: [{ pageid: 7, title: "Ada", extract: "Augusta Ada King." }] },
      }),
    );

    await call("wikipedia_page", { title: "Ada", intro: true });

    expect(new URL(String(fetchMock.mock.calls[0]![0])).searchParams.get("exintro")).toBe("1");
  });

  it("fails clearly for a missing article and a bad response", async () => {
    const { call } = toolkitWith(() =>
      jsonResponse({ query: { pages: [{ ns: 0, title: "Nope", missing: true }] } }),
    );

    await expect(call("wikipedia_page", { title: "Nope" })).rejects.toThrow(/does not exist/);

    const { call: failing } = toolkitWith(() => jsonResponse({ error: { info: "bad query" } }));

    await expect(failing("wikipedia_search", { query: "x" })).rejects.toThrow(/bad query/);
  });

  it("rejects titles the API cannot answer with one page", async () => {
    const { call, fetchMock } = toolkitWith(() =>
      jsonResponse({
        query: { pages: [{ pageid: 1, title: "Main Page", invalid: true, special: true }] },
      }),
    );

    await expect(call("wikipedia_page", { title: "Nvidia|Tesla" })).rejects.toThrow(
      /one page title without "\|"/,
    );
    await expect(call("wikipedia_page", { title: "   " })).rejects.toThrow(/without "\|"/);
    expect(fetchMock).not.toHaveBeenCalled();

    await expect(call("wikipedia_page", { title: "Special:Random" })).rejects.toThrow(
      /does not exist or cannot be read/,
    );
  });

  it("rejects a page that exists but has no plain-text extract", async () => {
    const { call } = toolkitWith(() =>
      jsonResponse({ query: { pages: [{ pageid: 43, title: "File:Example.jpg", extract: "" }] } }),
    );

    await expect(call("wikipedia_page", { title: "File:Example.jpg" })).rejects.toThrow(
      /has no plain-text extract/,
    );
  });

  it("rejects limits and sizes above the configured caps", async () => {
    const kit = wikipedia({ baseUrl: "https://wiki.test", fetch: vi.fn<typeof fetch>() });
    const search = kit.tools.find((tool) => tool.name === "wikipedia_search")!;
    const page = kit.tools.find((tool) => tool.name === "wikipedia_page")!;

    await expect(search.call({ query: "x", limit: 21 })).rejects.toThrow(/limit must be <= 20/);
    await expect(page.call({ title: "x", maxChars: 8_001 })).rejects.toThrow(
      /maxChars must be <= 8000/,
    );

    expect(() => wikipedia({ language: "not a language" })).toThrow(/valid language code/);
    expect(() => wikipedia({ maxResults: 30 })).toThrow(/maxResultsLimit must be >= maxResults/);
  });

  it("uses the language edition in the request host and article URLs", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({ batchcomplete: true, query: { search: [] } }),
    );
    const kit = wikipedia({ language: "id", fetch: fetchMock });
    const search = kit.tools.find((tool) => tool.name === "wikipedia_search")!;

    await search.call({ query: "jakarta" });

    expect(new URL(String(fetchMock.mock.calls[0]![0])).origin).toBe("https://id.wikipedia.org");
  });
});

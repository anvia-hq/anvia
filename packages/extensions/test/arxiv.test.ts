import { describe, expect, it, vi } from "vitest";
import { arxiv } from "../src/tools/arxiv";
import { parseArxivFeed } from "../src/tools/arxiv/atom";

const FEED = `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns="http://www.w3.org/2005/Atom">
  <title>arXiv Query: search_query=all:transformer</title>
  <opensearch:totalResults>187292</opensearch:totalResults>
  <entry>
    <id>http://arxiv.org/abs/2201.00978v1</id>
    <title>PyramidTNT: Improved Transformer-in-Transformer Baselines &amp; Pyramid Architecture</title>
    <updated>2022-01-04T04:56:57Z</updated>
    <link href="https://arxiv.org/abs/2201.00978v1" rel="alternate" type="text/html"/>
    <link href="https://arxiv.org/pdf/2201.00978v1" rel="related" type="application/pdf" title="pdf"/>
    <summary>
      Transformer networks have achieved great progress for computer vision tasks.
    </summary>
    <category term="cs.CV" scheme="http://arxiv.org/schemas/atom"/>
    <category term="cs.LG" scheme="http://arxiv.org/schemas/atom"/>
    <published>2022-01-04T04:56:57Z</published>
    <arxiv:comment>Tech Report. An extension of "Transformer in Transformer"</arxiv:comment>
    <arxiv:primary_category term="cs.CV"/>
    <author>
      <name>Kai Han</name>
    </author>
    <author>
      <name>Jianyuan Guo</name>
    </author>
  </entry>
</feed>`;

function toolkitWith(handler: (url: URL) => Response | Promise<Response>, limitChars?: number) {
  const fetchMock = vi.fn<typeof fetch>(async (input) => handler(new URL(String(input))));
  const options: Parameters<typeof arxiv>[0] = {
    baseUrl: "https://arxiv.test",
    fetch: fetchMock,
  };

  if (limitChars !== undefined) options.maxAbstractChars = limitChars;

  const kit = arxiv(options);
  const call = async (name: string, args: Record<string, unknown>) => {
    const tool = kit.tools.find((candidate) => candidate.name === name);

    if (tool === undefined) throw new Error(`missing tool ${name}`);

    return tool.call(args);
  };

  return { kit, call, fetchMock };
}

function atomResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/atom+xml; charset=utf-8" },
  });
}

describe("arxiv feed parser", () => {
  it("reads entries, entities, authors, categories, and links", () => {
    const feed = parseArxivFeed(FEED);

    expect(feed.totalResults).toBe(187292);
    expect(feed.entries).toHaveLength(1);
    expect(feed.entries[0]).toEqual({
      id: "2201.00978",
      version: "1",
      title: "PyramidTNT: Improved Transformer-in-Transformer Baselines & Pyramid Architecture",
      abstract: "Transformer networks have achieved great progress for computer vision tasks.",
      authors: ["Kai Han", "Jianyuan Guo"],
      published: "2022-01-04T04:56:57Z",
      updated: "2022-01-04T04:56:57Z",
      categories: ["cs.CV", "cs.LG"],
      primaryCategory: "cs.CV",
      absUrl: "https://arxiv.org/abs/2201.00978v1",
      pdfUrl: "https://arxiv.org/pdf/2201.00978v1",
      comment: 'Tech Report. An extension of "Transformer in Transformer"',
      journalRef: null,
      doi: null,
    });
  });

  it("rejects a body that is not an Atom feed", () => {
    expect(() => parseArxivFeed("<html><body>Rate limited</body></html>")).toThrow(/no Atom feed/);
  });
});

describe("arxiv toolkit", () => {
  it("searches with the documented query parameters", async () => {
    const { call, fetchMock } = toolkitWith(() => atomResponse(FEED));

    const result = (await call("arxiv_search", {
      query: 'all:"graph neural networks"',
      maxResults: 3,
      sortBy: "submittedDate",
      start: 10,
    })) as { returned: number; entries: { title: string }[] };

    expect(result.returned).toBe(1);
    expect(result.entries[0]!.title.startsWith("PyramidTNT")).toBe(true);

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.origin).toBe("https://arxiv.test");
    expect(url.pathname).toBe("/api/query");
    expect(url.searchParams.get("search_query")).toBe('all:"graph neural networks"');
    expect(url.searchParams.get("max_results")).toBe("3");
    expect(url.searchParams.get("sortBy")).toBe("submittedDate");
    expect(url.searchParams.get("start")).toBe("10");
  });

  it("normalizes ids and URLs into an id_list query", async () => {
    const { call, fetchMock } = toolkitWith(() => atomResponse(FEED));

    const paper = (await call("arxiv_paper", {
      id: "https://arxiv.org/abs/2201.00978v1",
    })) as { id: string; version: string | null };

    expect(paper.id).toBe("2201.00978");
    expect(paper.version).toBe("1");
    expect(new URL(String(fetchMock.mock.calls[0]![0])).searchParams.get("id_list")).toBe(
      "2201.00978v1",
    );
  });

  it("cuts a long abstract at maxAbstractChars", async () => {
    const { call } = toolkitWith(() => atomResponse(FEED), 30);

    const result = (await call("arxiv_search", { query: "transformer" })) as {
      entries: { abstract: string }[];
    };

    expect(result.entries[0]!.abstract).toMatch(/^Transformer net[\s\S]*\[truncated\]$/);
  });

  it("rejects a bad id, a missing paper, and an oversized result count", async () => {
    const { call } = toolkitWith(() => atomResponse(FEED));
    const empty = toolkitWith(() =>
      atomResponse(
        FEED.replace(/<entry>[\s\S]*?<\/entry>/, "").replace(
          "<opensearch:totalResults>187292</opensearch:totalResults>",
          "<opensearch:totalResults>0</opensearch:totalResults>",
        ),
      ),
    );

    await expect(call("arxiv_paper", { id: "not-an-id" })).rejects.toThrow(
      /not an arXiv identifier/,
    );
    await expect(empty.call("arxiv_paper", { id: "2201.00978" })).rejects.toThrow(/no paper/);
    await expect(call("arxiv_search", { query: "x", maxResults: 21 })).rejects.toThrow(
      /maxResults must be <= 20/,
    );
  });

  it("handles out-of-range numeric entities without throwing and avoids double-decoding", () => {
    const feed = parseArxivFeed(`<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2201.00978v1</id>
    <title>Entity &#38;lt;Test&#38;gt; &#99999999; &#x1f600;</title>
    <summary>Summary</summary>
    <published>2022-01-04T04:56:57Z</published>
    <updated>2022-01-04T04:56:57Z</updated>
  </entry>
</feed>`);

    expect(feed.entries[0]?.title).toBe("Entity &lt;Test&gt; &#99999999; 😀");
  });

  it("throws when the feed contains an arXiv 200-OK API error entry", async () => {
    const { call } = toolkitWith(() =>
      atomResponse(`<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/api/errors#incorrect_id_format_for_bad</id>
    <title>Error</title>
    <summary>incorrect id format for bad</summary>
  </entry>
</feed>`),
    );

    await expect(call("arxiv_search", { query: "bad" })).rejects.toThrow(
      /arXiv API error: incorrect id format for bad/,
    );
  });
});

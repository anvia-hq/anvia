import { describe, expect, it } from "vitest";
import {
  type Bm25ModelOptions,
  createBm25Model,
  type SparseEmbedding,
} from "../src/embeddings/index";

async function embedPassage(text: string, options?: Bm25ModelOptions): Promise<SparseEmbedding> {
  const [embedding] = await createBm25Model(options).embedTexts([text]);

  if (embedding === undefined) throw new Error("Expected one embedding.");

  return embedding;
}

async function score(query: string, text: string, options?: Bm25ModelOptions): Promise<number> {
  const passage = await embedPassage(text, options);
  const { vector } = await createBm25Model(options).embedQuery(query);
  const weights = new Map(
    passage.vector.indices.map((index, position) => [index, passage.vector.values[position] ?? 0]),
  );
  return vector.indices.reduce(
    (sum, index, position) => sum + (weights.get(index) ?? 0) * (vector.values[position] ?? 0),
    0,
  );
}

describe("createBm25Model", () => {
  it("applies the BM25 term-frequency formula", async () => {
    const { vector } = await embedPassage("cat cat dog", {
      k1: 1.2,
      b: 0.75,
      averageDocumentLength: 3,
    });
    expect(vector.values).toHaveLength(2);
    expect(vector.values[0]).toBeCloseTo((2 * 2.2) / (2 + 1.2));
    expect(vector.values[1]).toBeCloseTo(2.2 / (1 + 1.2));
  });

  it("penalizes longer documents unless b is zero", async () => {
    const long = "cat with plenty additional unrelated vocabulary";
    expect(await score("cat", long)).toBeLessThan(await score("cat", "cat"));
    expect(await score("cat", long, { b: 0 })).toBe(await score("cat", "cat", { b: 0 }));
  });

  it("produces unique unsigned 32-bit indices and unit query weights", async () => {
    const { vector } = await createBm25Model().embedQuery("refund REFUND policy");
    expect(vector.values).toEqual([1, 1]);
    expect(new Set(vector.indices).size).toBe(2);
    expect(
      vector.indices.every((index) => Number.isInteger(index) && index >= 0 && index <= 0xffffffff),
    ).toBe(true);
  });

  it("keeps term indices stable so stored vectors stay searchable", async () => {
    const { vector } = await createBm25Model().embedQuery("a foobar", {});
    expect(vector.indices).toEqual([0xbf9cf968]);
  });

  it("ranks an exact identifier above one that shares a part", async () => {
    const exact = await score("PAY-4012", "error pay-4012 declined");
    const similar = await score("PAY-4012", "error pay-4021 declined");
    expect(exact).toBeGreaterThan(similar);
    expect(similar).toBeGreaterThan(0);
    expect(await score("4012", "error pay-4012 declined")).toBeGreaterThan(0);
  });

  it("matches accented and non-Latin words regardless of case and normalization", async () => {
    expect(await score("CAFÉ", "cafe\u0301")).toBeGreaterThan(0);
    expect(await score("МОСКВА", "москва")).toBeGreaterThan(0);
  });

  it("returns empty vectors when no terms remain", async () => {
    expect((await createBm25Model().embedQuery("what is the")).vector).toEqual({
      indices: [],
      values: [],
    });
    expect((await embedPassage("")).vector).toEqual({ indices: [], values: [] });
  });

  it("accepts custom stopwords and tokenization", async () => {
    expect(await score("the", "the", { stopwords: [] })).toBeGreaterThan(0);
    expect(await score("yang", "yang", { stopwords: ["yang"] })).toBe(0);
    const tokenize = (text: string) => text.split("|");
    expect(await score("b c", "a|b c", { tokenize })).toBeGreaterThan(0);
  });

  it.each([
    { k1: -1 },
    { k1: Number.NaN },
    { b: 1.1 },
    { b: -0.1 },
    { averageDocumentLength: 0 },
    { averageDocumentLength: Number.POSITIVE_INFINITY },
  ])("rejects invalid options %o", (options) => {
    expect(() => createBm25Model(options)).toThrow(RangeError);
  });
});

it("isolates custom tokenizers unless callers provide a shared version", () => {
  const tokenize = (text: string) => text.split("|");
  const key = (tokenizerVersion: string) =>
    createBm25Model({ tokenize, tokenizerVersion }).cacheKey;
  expect(createBm25Model().cacheKey).toBe(createBm25Model().cacheKey);
  expect(createBm25Model({ tokenize }).cacheKey).not.toBe(createBm25Model({ tokenize }).cacheKey);
  expect(key("1")).toBe(key("1"));
  expect(key("1")).not.toBe(key("2"));
  expect(key("1")).not.toBe(createBm25Model().cacheKey);
  expect(() => key(" ")).toThrow("tokenizerVersion");
});

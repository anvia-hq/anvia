import { describe, expect, expectTypeOf, it } from "vitest";
import { compareEvalTargets, recallAtK, reciprocalRank, runEvalSuite } from "../src/evals";
import type { VectorSearchResult } from "../src/vector-store";

const results = (...ids: string[]): VectorSearchResult<string>[] =>
  ids.map((id, index) => ({ id, document: id, score: 1 - index / 10 }));

const cases = [{ id: "case", input: "query", expected: ["a", "b"] }];
const hits = ({ output }: { output: { hits: string[] } }) => output.hits;

async function scores(retrieved: unknown, expected: string | string[] = ["a", "b"]) {
  const result = await runEvalSuite({
    name: "search",
    cases: [{ id: "case", input: "query", expected }],
    target: async () => retrieved,
    metrics: [recallAtK({ k: 3 }), reciprocalRank()],
  });
  const caseResult = result.results[0];

  if (caseResult === undefined) throw new Error("Expected an eval case result.");

  return caseResult.scores;
}

describe("retrieval metrics", () => {
  it("scores search results by id", async () => {
    await expect(scores(results("x", "a", "b"))).resolves.toMatchObject({
      recall_at_3: { outcome: "pass", score: 1 },
      reciprocal_rank: { outcome: "pass", score: 0.5 },
    });
  });

  it("ignores results after the first k and names what is missing", async () => {
    await expect(scores(results("a", "x", "y", "b"))).resolves.toMatchObject({
      recall_at_3: {
        outcome: "fail",
        score: 0.5,
        comment: "Not in the top 3: b. Found: a, x, y.",
      },
      reciprocal_rank: { outcome: "pass", score: 1 },
    });
  });

  it("scores zero when nothing relevant is found", async () => {
    await expect(scores([], "a")).resolves.toMatchObject({
      recall_at_3: { outcome: "fail", score: 0 },
      reciprocal_rank: { outcome: "fail", score: 0, comment: "Expected a. Found: nothing." },
    });
  });

  it("counts a document once when several of its chunks are returned", async () => {
    await expect(scores(["x", "x", "x", "a"], "a")).resolves.toMatchObject({
      recall_at_3: { outcome: "pass", score: 1 },
      reciprocal_rank: { score: 0.5 },
    });
  });

  it("is invalid without expected ids or readable results", async () => {
    await expect(scores(["a"], [])).resolves.toMatchObject({
      recall_at_3: { outcome: "invalid" },
      reciprocal_rank: { outcome: "invalid" },
    });
    await expect(scores("an answer")).resolves.toMatchObject({
      recall_at_3: { outcome: "invalid" },
    });
  });

  it("supports thresholds, selectors, and comparing searches", async () => {
    const comparison = await compareEvalTargets({
      name: "search",
      cases,
      targets: {
        baseline: async () => ({ hits: ["x", "a"] }),
        candidate: async () => ({ hits: ["a", "b"] }),
      },
      metrics: [
        recallAtK({ k: 2, threshold: 0.5, retrieved: hits }),
        reciprocalRank({ name: "first", threshold: 1, retrieved: hits }),
      ],
    });
    expect(comparison.comparisons.candidate?.improvements.map((item) => item.metricName)).toContain(
      "first",
    );
    expect(comparison.results.baseline?.results[0]?.scores).toMatchObject({
      recall_at_2: { outcome: "pass", score: 0.5 },
      first: { outcome: "fail", score: 0.5 },
    });
  });

  it("rejects invalid settings and requires expected ids in the cases", async () => {
    expect(() => recallAtK({ k: 0 })).toThrow();
    expect(() => reciprocalRank({ threshold: 2 })).toThrow();
    const metric = recallAtK({ k: 5 });
    expectTypeOf(metric.name).toEqualTypeOf<"recall_at_5">();
    await runEvalSuite({
      name: "types",
      // @ts-expect-error The metric reads case.expected, so cases must provide it.
      cases: [{ id: "case", input: "query" }],
      target: async () => ["a"],
      metrics: [metric],
    });
  });
});

import { describe, expect, it } from "vitest";
import { assertMilvusSuccess, parseQueryResults } from "../src/helpers.js";

describe("Milvus server responses", () => {
  it("reads metadata from $meta", () => {
    const response = {
      results: [
        {
          id: "point",
          score: 0.9,
          __anvia_document_id: "doc",
          __anvia_document: JSON.stringify("cat"),
          vector: [1, 0],
          $meta: { team: "billing" },
        },
      ],
    };

    expect(parseQueryResults(response, undefined, "COSINE")).toEqual([
      { id: "doc", score: 0.9, document: "cat", metadata: { team: "billing" } },
    ]);
  });

  it.each([true, false])("handles numeric status codes (nested %s)", (nested) => {
    const response = (error_code: number) => (nested ? { status: { error_code } } : { error_code });
    expect(() => assertMilvusSuccess(response(0), "insert")).not.toThrow();
    expect(() => assertMilvusSuccess(response(7), "insert")).toThrow("Milvus insert failed: 7");
  });
  it("throws the failure the SDK resolves with", () => {
    const failed = { error_code: "IllegalArgument", reason: "bad name" };

    expect(() => assertMilvusSuccess(failed, "create collection")).toThrow(
      "Milvus create collection failed: bad name",
    );
    expect(() => assertMilvusSuccess({ status: failed }, "insert")).toThrow(
      "Milvus insert failed: bad name",
    );
    expect(() =>
      assertMilvusSuccess({ status: { error_code: "Success" } }, "insert"),
    ).not.toThrow();
  });
});

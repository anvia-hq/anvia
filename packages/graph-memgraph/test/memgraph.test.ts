import type { EmbeddingModel } from "@anvia/core/embeddings";
import { defineGraphSchema } from "@anvia/graph";
import type { Driver, ManagedTransaction } from "neo4j-driver";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { MemgraphClient } from "../src/index.js";

type FakeRecord = { keys: string[]; get(key: string): unknown };

function record(value: Record<string, unknown>): FakeRecord {
  return { keys: Object.keys(value), get: (key) => value[key] };
}

function fakeDriver(
  runQuery: (
    query: string,
    parameters: Record<string, unknown>,
  ) => Promise<{ records: FakeRecord[] }> = async () => ({ records: [] }),
) {
  const close = vi.fn(async () => undefined);
  const run = vi.fn(runQuery);
  const commit = vi.fn(async () => undefined);
  const rollback = vi.fn(async () => undefined);
  const session = vi.fn(() => {
    let open = true;
    return {
      run,
      beginTransaction: () =>
        ({
          run,
          commit: async () => {
            open = false;
            await commit();
          },
          rollback: async () => {
            open = false;
            await rollback();
          },
          isOpen: () => open,
        }) as unknown as ManagedTransaction,
      close: vi.fn(async () => undefined),
    };
  });
  return { value: { close, session } as unknown as Driver, close, run, session, commit, rollback };
}

const schema = defineGraphSchema({
  nodes: {
    Product: {
      description: "A product.",
      identity: ["id"],
      properties: z.strictObject({ id: z.string(), name: z.string() }),
    },
    Incident: {
      description: "An incident.",
      identity: ["id"],
      properties: z.strictObject({ id: z.string(), title: z.string() }),
    },
  },
  relationships: {
    AFFECTS: {
      description: "An incident affects a product.",
      from: "Incident",
      to: "Product",
      properties: z.strictObject({ severity: z.string() }),
    },
  },
});

function managed(client: MemgraphClient) {
  return client.managedKnowledgeGraph({
    name: "support",
    schema,
    resources: {
      labels: {
        document: "SupportDocument",
        chunk: "SupportChunk",
        entity: "SupportEntity",
      },
      indexes: {
        chunks: {
          vector: { name: "support_chunks_vector", dimensions: 2, similarity: "cosine" },
          text: { name: "support_chunks_text" },
        },
        entities: {
          vector: {
            name: "support_entities_vector",
            dimensions: 2,
            similarity: "cosine",
            capacity: 2048,
            scalarKind: "f16",
          },
          text: { name: "support_entities_text", properties: ["name", "title"] },
        },
      },
    },
  });
}

describe("MemgraphClient", () => {
  it("keeps a caller-owned driver open", async () => {
    const driver = fakeDriver();
    const client = new MemgraphClient({ driver: driver.value });
    expect(client.nativeDriver()).toBe(driver.value);
    await client.close();
    expect(driver.close).not.toHaveBeenCalled();
    expect(() => client.nativeDriver()).toThrow("closed");
  });

  it("provisions Memgraph-native constraints, lookup, vector, and text indexes", async () => {
    let constraintsCreated = false;
    let lookupCreated = false;
    const vectors = new Set<string>();
    const texts = new Set<string>();
    const queries: string[] = [];
    const constraints = [
      ["SupportDocument", ["__anvia_id"]],
      ["SupportChunk", ["__anvia_id"]],
      ["SupportEntity", ["__anvia_key"]],
      ["Product", ["id"]],
      ["Incident", ["id"]],
    ] as const;
    const driver = fakeDriver(async (query) => {
      queries.push(query);

      if (query === "SHOW VERSION") return { records: [record({ version: "Memgraph v3.9.0" })] };

      if (query === "SHOW CONSTRAINT INFO") {
        return {
          records: constraintsCreated
            ? constraints.map(([label, properties]) =>
                record({ "constraint type": "unique", label, properties: [...properties] }),
              )
            : [],
        };
      }

      if (query.startsWith("CREATE CONSTRAINT")) {
        constraintsCreated = true;
        return { records: [] };
      }

      if (query.startsWith("CREATE INDEX ON")) {
        lookupCreated = true;
        return { records: [] };
      }

      if (query.startsWith("CREATE VECTOR INDEX")) {
        if (query.includes("support_chunks_vector")) vectors.add("support_chunks_vector");

        if (query.includes("support_entities_vector")) vectors.add("support_entities_vector");

        return { records: [] };
      }

      if (query.startsWith("CREATE TEXT INDEX")) {
        if (query.includes("support_chunks_text")) texts.add("support_chunks_text");

        if (query.includes("support_entities_text")) texts.add("support_entities_text");

        return { records: [] };
      }

      if (query.includes("vector_search.show_index_info")) {
        return {
          records: [...vectors].map((name) => {
            const chunks = name.includes("chunks");
            return record({
              index_name: name,
              label: chunks ? ":SupportChunk" : ":SupportEntity",
              property: "__anvia_embedding",
              dimension: 2,
              metric: "cos",
            });
          }),
        };
      }

      if (query === "SHOW INDEX INFO") {
        const records = [...texts].map((name) => record({ type: "text", name }));

        if (lookupCreated) {
          records.unshift(
            ...constraints.map(([label, properties]) =>
              record({ type: "label+property", label, properties: [...properties] }),
            ),
          );
        }

        return {
          records,
        };
      }

      return { records: [] };
    });
    await managed(new MemgraphClient({ driver: driver.value })).ensure();
    expect(queries.some((query) => query.includes("CREATE VECTOR INDEX"))).toBe(true);
    expect(queries.some((query) => query.includes('"scalar_kind":"f16"'))).toBe(true);
    expect(queries.some((query) => query.includes("CREATE TEXT INDEX"))).toBe(true);
  });

  it("uses Memgraph vector search and bounded BFS traversal", async () => {
    const queries: string[] = [];
    const driver = fakeDriver(async (query) => {
      queries.push(query);

      if (query.includes("vector_search.search(")) {
        return {
          records: [
            record({
              internalId: 1,
              labels: ["SupportEntity", "Incident"],
              properties: {
                id: "INC-1",
                title: "Checkout down",
                __anvia_key: 'Incident:{"id":"INC-1"}',
                __anvia_source_chunk_ids: ["chunk-1"],
              },
              score: 0.9,
            }),
          ],
        };
      }

      if (query.includes("RETURN {internalId: id(node)")) {
        return {
          records: [
            record({
              node: {
                internalId: 1,
                labels: ["Incident"],
                properties: {
                  id: "INC-1",
                  title: "Checkout down",
                  __anvia_key: 'Incident:{"id":"INC-1"}',
                },
              },
            }),
          ],
        };
      }

      if (query.includes("MATCH path")) return { records: [] };

      return { records: [] };
    });
    const model: EmbeddingModel = {
      provider: "test",
      modelId: "embedding",
      dimensions: 2,
      async embedTexts(texts) {
        return texts.map((document) => ({ document, vector: [1, 0] }));
      },
    };
    const result = await managed(new MemgraphClient({ driver: driver.value })).retrieve({
      model,
      query: "checkout",
      search: { type: "vector", seeds: ["entities"], topK: 1 },
      traversal: {
        relationships: ["AFFECTS"],
        direction: "both",
        maxDepth: 2,
        maxNodes: 10,
        maxRelationships: 10,
      },
      evidence: { type: "none" },
    });
    expect(result.seeds[0]?.key).toBe('Incident:{"id":"INC-1"}');
    expect(queries.some((query) => query.includes("vector_search.search("))).toBe(true);
    expect(queries.some((query) => query.includes("*BFS 1..2"))).toBe(true);
  });

  it("scopes write snapshots to the documents being replaced", async () => {
    const driver = fakeDriver(async (query) =>
      query.includes("RETURN collect(c.`__anvia_id`) AS chunkIds")
        ? { records: [record({ chunkIds: [] })] }
        : { records: [] },
    );
    await managed(new MemgraphClient({ driver: driver.value })).replaceDocuments({
      documents: [{ id: "doc-1" }],
      chunks: [],
      entities: [],
      relationships: [],
      mentions: [],
      conflict: "error",
      orphanEntities: "keep",
    });

    const documentSnapshots = driver.run.mock.calls.filter(
      ([query]) =>
        typeof query === "string" &&
        query.includes("MATCH (n:`SupportDocument`)") &&
        query.includes("properties(n) AS properties"),
    );
    expect(documentSnapshots).toHaveLength(2);
    for (const [query, parameters] of documentSnapshots) {
      expect(query).toContain("WHERE n.`__anvia_id` IN $documentIds");
      expect(parameters).toMatchObject({ documentIds: ["doc-1"] });
    }
  });

  it("scopes entity and relationship identity to the managed graph", async () => {
    const driver = fakeDriver(async (query) =>
      query.includes("RETURN collect(c.`__anvia_id`) AS chunkIds")
        ? { records: [record({ chunkIds: [] })] }
        : { records: [] },
    );
    const graph = managed(new MemgraphClient({ driver: driver.value }));
    await graph.replaceDocuments({
      documents: [{ id: "doc-1" }],
      chunks: [
        {
          id: "chunk-1",
          document: { id: "chunk-1", documentId: "doc-1", index: 0, text: "text" },
          embeddings: [{ document: "text", vector: [1, 0] }],
        },
      ],
      entities: [
        {
          id: 'Incident:{"id":"INC-1"}',
          document: {
            key: 'Incident:{"id":"INC-1"}',
            type: "Incident",
            identity: { id: "INC-1" },
            properties: { id: "INC-1", title: "Checkout unavailable" },
            sourceChunkIds: ["chunk-1"],
          },
          embeddings: [{ document: "incident", vector: [1, 0] }],
        },
        {
          id: 'Product:{"id":"checkout"}',
          document: {
            key: 'Product:{"id":"checkout"}',
            type: "Product",
            identity: { id: "checkout" },
            properties: { id: "checkout", name: "Checkout" },
            sourceChunkIds: ["chunk-1"],
          },
          embeddings: [{ document: "product", vector: [0, 1] }],
        },
      ],
      relationships: [
        {
          key: 'AFFECTS:{"from":"INC-1","to":"checkout"}',
          type: "AFFECTS",
          from: 'Incident:{"id":"INC-1"}',
          to: 'Product:{"id":"checkout"}',
          properties: { severity: "high" },
          sourceChunkIds: ["chunk-1"],
        },
      ],
      mentions: [
        { chunkId: "chunk-1", entityKey: 'Incident:{"id":"INC-1"}' },
        { chunkId: "chunk-1", entityKey: 'Product:{"id":"checkout"}' },
      ],
      conflict: "error",
      orphanEntities: "keep",
    });

    const queries = driver.run.mock.calls.map(([query]) => String(query));
    const entityMerge = queries.find((query) => query.includes("MERGE (e:`SupportEntity`:"));
    const entityConflict = queries.find(
      (query) => query.includes("MATCH (e:`SupportEntity` {") && query.includes("AS properties"),
    );
    const relationshipMerge = queries.find((query) => query.includes("MERGE (a)-[r:`AFFECTS`"));
    const relationshipConflict = queries.find(
      (query) => query.includes("MATCH ()-[r:`AFFECTS`") && query.includes("AS properties"),
    );
    expect(entityMerge).toContain("`__anvia_graph`: $graph");
    expect(entityConflict).toContain("`__anvia_graph` = $graph");
    expect(relationshipMerge).toContain("`__anvia_graph`: $graph");
    expect(relationshipConflict).toContain("`__anvia_graph` = $graph");
  });

  it("explores a bounded provider-neutral graph view", async () => {
    const driver = fakeDriver(async (query) => {
      if (query.includes("RETURN id(node) AS id")) {
        return {
          records: [
            record({
              id: 1,
              labels: ["SupportEntity", "Incident"],
              properties: {
                id: "INC-1",
                title: "Checkout unavailable",
                __anvia_key: 'Incident:{"id":"INC-1"}',
                __anvia_embedding: [1, 0],
              },
            }),
            record({
              id: 2,
              labels: ["SupportEntity", "Product"],
              properties: { id: "checkout", name: "Checkout" },
            }),
          ],
        };
      }

      if (query.includes("MATCH (from)-[relationship]->(to)")) {
        return {
          records: [
            record({
              id: 3,
              type: "AFFECTS",
              source: 1,
              target: 2,
              properties: { severity: "high", __anvia_graph: "support" },
            }),
          ],
        };
      }

      return { records: [] };
    });
    const result = await managed(new MemgraphClient({ driver: driver.value })).explore({
      mode: "overview",
      maxNodes: 10,
      maxRelationships: 10,
    });
    expect(result.nodes).toHaveLength(2);
    expect(result.nodes[0]).toMatchObject({
      id: "1",
      type: "Incident",
      identity: { id: "INC-1" },
      properties: { id: "INC-1", title: "Checkout unavailable" },
    });
    expect(result.nodes[0]?.properties).not.toHaveProperty("__anvia_embedding");
    expect(result.relationships[0]).toMatchObject({
      type: "AFFECTS",
      from: "1",
      to: "2",
      properties: { severity: "high" },
    });
  });

  it("scopes exploration to the managed graph", async () => {
    const queries: string[] = [];
    const driver = fakeDriver(async (query) => {
      queries.push(query);
      return { records: [] };
    });
    const graph = managed(new MemgraphClient({ driver: driver.value }));

    await graph.explore({ mode: "overview", maxNodes: 5, maxRelationships: 5 });
    await graph.explore({
      mode: "expand",
      nodeIds: ["1"],
      relationships: ["AFFECTS"],
      direction: "both",
      maxDepth: 1,
      maxNodes: 5,
      maxRelationships: 5,
    });

    const overview = queries.find(
      (query) => query.includes("MATCH (node)") && query.includes("RETURN id(node) AS id"),
    );
    const roots = queries.find((query) => query.includes("id(node) IN $nodeIds"));
    const neighbors = queries.find((query) => query.includes("MATCH path ="));
    expect(overview).toContain("node.`__anvia_graph` = $graph");
    expect(roots).toContain("node.`__anvia_graph` = $graph");
    expect(neighbors).toContain("node.`__anvia_graph` = $graph");
    for (const [, parameters] of driver.run.mock.calls) {
      expect(parameters).toMatchObject({ graph: "support" });
    }
  });

  it("validates replacement input before opening a transaction", async () => {
    const driver = fakeDriver();
    await expect(
      managed(new MemgraphClient({ driver: driver.value })).replaceDocuments({
        documents: [{ id: "doc" }],
        chunks: [
          {
            id: "chunk",
            document: { id: "chunk", documentId: "doc", index: 0, text: "text" },
            embeddings: [{ document: "text", vector: [1] }],
          },
        ],
        entities: [],
        relationships: [],
        mentions: [],
        conflict: "error",
        orphanEntities: "keep",
      }),
    ).rejects.toThrow("2-dimensional");
    expect(driver.session).not.toHaveBeenCalled();
  });

  it("derives managed resources, accepts dotProduct similarity, and retrieves with undeclared model dimensions and empty relationships", async () => {
    const queries: string[] = [];
    const driver = fakeDriver(async (query) => {
      queries.push(query);

      if (query.includes("vector_search.search")) {
        return {
          records: [
            record({
              internalId: 1,
              labels: ["SupportEntity", "Product"],
              properties: {
                id: "checkout",
                name: "Checkout",
                __anvia_key: 'Product:{"id":"checkout"}',
                __anvia_source_chunk_ids: [],
              },
              score: 0.92,
            }),
          ],
        };
      }

      if (query.includes("AS node")) {
        return {
          records: [
            record({
              node: {
                internalId: 1,
                labels: ["SupportEntity", "Product"],
                properties: {
                  id: "checkout",
                  name: "Checkout",
                  __anvia_key: 'Product:{"id":"checkout"}',
                  __anvia_source_chunk_ids: [],
                },
              },
            }),
          ],
        };
      }

      return { records: [] };
    });
    const nodeOnlySchema = defineGraphSchema({
      nodes: {
        Product: {
          description: "Product",
          identity: ["id"],
          properties: z.object({ id: z.string(), name: z.string() }),
        },
      },
    });
    const client = new MemgraphClient({ driver: driver.value });
    const graph = client.managedKnowledgeGraph({
      name: "support",
      schema: nodeOnlySchema,
      dimensions: 2,
      similarity: "dotProduct",
      fulltext: true,
    });
    expect(graph.resources).toEqual({
      labels: {
        document: "SupportDocument",
        chunk: "SupportChunk",
        entity: "SupportEntity",
      },
      indexes: {
        chunks: {
          vector: { name: "support_chunks_vector", dimensions: 2, similarity: "dotProduct" },
          text: { name: "support_chunks_text" },
        },
        entities: {
          vector: { name: "support_entities_vector", dimensions: 2, similarity: "dotProduct" },
          text: { name: "support_entities_text", properties: ["id", "name"] },
        },
      },
    });

    const dashed = client.managedKnowledgeGraph({
      name: "my-graph",
      schema: nodeOnlySchema,
      dimensions: 2,
    });
    const underscored = client.managedKnowledgeGraph({
      name: "my_graph",
      schema: nodeOnlySchema,
      dimensions: 2,
    });
    expect(dashed.resources.labels.document).not.toBe(underscored.resources.labels.document);
    expect(dashed.resources.indexes.chunks.vector.name).not.toBe(
      underscored.resources.indexes.chunks.vector.name,
    );

    const emptyPropsSchema = {
      kind: "graph-schema" as const,
      nodes: {},
      relationships: {},
    };
    const emptyWithObjectShorthand = client.managedKnowledgeGraph({
      name: "empty",
      schema: emptyPropsSchema,
      dimensions: 2,
      text: { chunks: true, entities: true },
    });
    expect(emptyWithObjectShorthand.resources.indexes.entities.text).toBeUndefined();
    expect(emptyWithObjectShorthand.resources.indexes.chunks.text).toBeDefined();

    const context = await graph.retrieve({
      model: {
        provider: "test",
        modelId: "embed-without-declared-dimensions",
        async embedTexts(texts: string[]) {
          return texts.map((document) => ({ document, vector: [1, 0] }));
        },
      },
      query: "checkout",
    });
    expect(context.seeds).toHaveLength(1);
    expect(context.nodes).toHaveLength(1);
    expect(context.relationships).toEqual([]);
    expect(context.evidence).toEqual([]);
    expect(queries.some((query) => query.includes("MATCH path ="))).toBe(false);
  });
});

describe("Memgraph search index", () => {
  const embeddingModel: EmbeddingModel = {
    provider: "test",
    modelId: "embed",
    defaultDimensions: 2,
    embedTexts: async (texts) => texts.map((document) => ({ document, vector: [1, 0] })),
  };

  it("turns keywords on by default and leaves them out on request", () => {
    const client = new MemgraphClient({ driver: fakeDriver().value });
    const options = { name: "docs", schema, embeddingModel };
    const hybrid = client.searchIndex(options).graph.resources.indexes;
    expect(hybrid.chunks.vector.dimensions).toBe(2);
    expect(hybrid.chunks.text).toBeDefined();
    expect(hybrid.entities.text).toBeDefined();
    const dense = client.searchIndex({ ...options, keywords: false }).graph.resources.indexes;
    expect(dense.chunks.text).toBeUndefined();
  });

  it("quotes every word of a question and skips questions without words", async () => {
    const queries: unknown[] = [];
    const driver = fakeDriver(async (query, parameters) => {
      if (query.includes("text_search.search_all")) queries.push(parameters.query);

      return { records: [] };
    });
    const index = new MemgraphClient({ driver: driver.value }).searchIndex({
      name: "docs",
      schema,
      embeddingModel,
    });
    await index.retrieve('it\'s "broken": why NOT PAY-4021 ?');
    expect(queries).toEqual(Array(2).fill('("it\'s" "\\"broken\\":" "why" "NOT" "PAY-4021")'));
    await index.retrieve("???");
    expect(queries).toHaveLength(2);
  });

  it("explains a missing index", async () => {
    const driver = fakeDriver(async () => {
      throw new Error("vector_search.search: Vector index docs_chunks_vector does not exist.");
    });
    const index = new MemgraphClient({ driver: driver.value }).searchIndex({
      name: "docs",
      schema,
      embeddingModel,
    });
    await expect(index.retrieve("checkout")).rejects.toThrow(
      "Ingest documents or call ensure() first",
    );
  });

  it("retries a write that lost a conflict, but not other failures", async () => {
    const failures = [new Error("Cannot resolve conflicting transactions.")];
    const driver = fakeDriver(async (query) => {
      const failure = failures.shift();

      if (failure !== undefined) throw failure;

      return { records: query.includes("AS chunkIds") ? [record({ chunkIds: [] })] : [] };
    });
    const graph = managed(new MemgraphClient({ driver: driver.value }));
    const options = { documentIds: ["one"], orphanEntities: "delete" as const };
    await expect(graph.deleteDocuments(options)).resolves.toBeDefined();
    expect(driver.rollback).toHaveBeenCalledTimes(1);

    failures.push(new Error("offline"));
    await expect(graph.deleteDocuments(options)).rejects.toThrow("offline");
    expect(driver.commit).toHaveBeenCalledTimes(1);
  });
});

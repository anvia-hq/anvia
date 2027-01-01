import { type CompletionModel, Usage } from "@anvia/core";
import type { EmbeddingModel } from "@anvia/core/embeddings";
import { defineGraphSchema } from "@anvia/graph";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MemgraphClient } from "../src/index.js";

const enabled = process.env.ANVIA_MEMGRAPH_DOCKER_TESTS === "1";

describe.skipIf(!enabled)("Memgraph integration", () => {
  it("provisions, writes, retrieves, and deletes a managed knowledge graph", async () => {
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
    await using client = new MemgraphClient({
      uri: process.env.MEMGRAPH_URI ?? "bolt://localhost:17687",
    });
    const graph = client.managedKnowledgeGraph({
      name: "integration",
      schema,
      resources: {
        labels: {
          document: "AnviaIntegrationDocument",
          chunk: "AnviaIntegrationChunk",
          entity: "AnviaIntegrationEntity",
        },
        indexes: {
          chunks: {
            vector: {
              name: "anvia_integration_chunks_vector",
              dimensions: 2,
              similarity: "cosine",
              capacity: 100,
            },
            text: { name: "anvia_integration_chunks_text" },
          },
          entities: {
            vector: {
              name: "anvia_integration_entities_vector",
              dimensions: 2,
              similarity: "cosine",
              capacity: 100,
            },
            text: {
              name: "anvia_integration_entities_text",
              properties: ["name", "title"],
            },
          },
        },
      },
    });
    await graph.ensure();
    await graph.deleteDocuments({ documentIds: ["doc-1"], orphanEntities: "delete" });
    const incident = 'Incident:{"id":"INC-1"}';
    const product = 'Product:{"id":"checkout"}';
    const write = await graph.replaceDocuments({
      documents: [{ id: "doc-1", properties: { source: "integration" } }],
      chunks: [
        {
          id: "chunk-1",
          document: {
            id: "chunk-1",
            documentId: "doc-1",
            index: 0,
            text: "Checkout is affected by incident INC-1.",
          },
          embeddings: [{ document: "Checkout is affected by incident INC-1.", vector: [1, 0] }],
        },
      ],
      entities: [
        {
          id: incident,
          document: {
            key: incident,
            type: "Incident",
            identity: { id: "INC-1" },
            properties: { id: "INC-1", title: "Checkout unavailable" },
            sourceChunkIds: ["chunk-1"],
          },
          embeddings: [{ document: "Checkout unavailable", vector: [1, 0] }],
        },
        {
          id: product,
          document: {
            key: product,
            type: "Product",
            identity: { id: "checkout" },
            properties: { id: "checkout", name: "Checkout" },
            sourceChunkIds: ["chunk-1"],
          },
          embeddings: [{ document: "Checkout", vector: [0.9, 0.1] }],
        },
      ],
      relationships: [
        {
          key: `AFFECTS:${incident}->${product}:{}`,
          type: "AFFECTS",
          from: incident,
          to: product,
          properties: { severity: "high" },
          sourceChunkIds: ["chunk-1"],
        },
      ],
      mentions: [
        { chunkId: "chunk-1", entityKey: incident },
        { chunkId: "chunk-1", entityKey: product },
      ],
      conflict: "error",
      orphanEntities: "delete",
    });
    expect(write.documents.created).toBe(1);
    expect(write.entities.created).toBe(2);

    const model: EmbeddingModel = {
      provider: "integration",
      modelId: "fixed",
      dimensions: 2,
      async embedTexts(texts) {
        return texts.map((document) => ({ document, vector: [1, 0] }));
      },
    };
    const context = await graph.retrieve({
      model,
      query: "checkout incident",
      search: { type: "vector", seeds: ["entities"], topK: 2 },
      traversal: {
        relationships: ["AFFECTS"],
        direction: "both",
        maxDepth: 1,
        maxNodes: 10,
        maxRelationships: 10,
      },
      evidence: { type: "chunks", maxChunks: 1 },
    });
    expect(context.seeds.length).toBeGreaterThan(0);
    expect(context.evidence[0]?.chunkId).toBe("chunk-1");

    const overview = await graph.explore({ mode: "overview", maxNodes: 10 });
    expect(overview.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "Incident",
          properties: { id: "INC-1", title: "Checkout unavailable" },
        }),
        expect.objectContaining({
          type: "Product",
          properties: { id: "checkout", name: "Checkout" },
        }),
      ]),
    );
    expect(overview.nodes[0]?.properties).not.toHaveProperty("__anvia_embedding");
    expect(overview.relationships).toEqual([
      expect.objectContaining({ type: "AFFECTS", properties: { severity: "high" } }),
    ]);
    const incidentNode = overview.nodes.find((node) => node.type === "Incident");

    if (incidentNode === undefined) throw new Error("Expected an incident explorer node");

    const expanded = await graph.explore({
      mode: "expand",
      nodeIds: [incidentNode.id],
      maxDepth: 1,
    });
    expect(expanded.nodes.map((node) => node.type).sort()).toEqual(["Incident", "Product"]);
    expect(expanded.relationships).toHaveLength(1);

    const deleted = await graph.deleteDocuments({
      documentIds: ["doc-1"],
      orphanEntities: "delete",
    });
    expect(deleted.documents.deleted).toBe(1);
    expect(deleted.entities.deleted).toBe(2);
  }, 30_000);

  it("sets up search indexes from concurrent workers and keeps graphs apart", async () => {
    const schema = defineGraphSchema({
      nodes: {
        SearchService: {
          description: "A service.",
          identity: ["id"],
          properties: z.strictObject({ id: z.string() }),
        },
      },
      relationships: {
        NEEDS: {
          description: "A service needs another.",
          from: "SearchService",
          to: "SearchService",
          properties: z.strictObject({}),
        },
      },
    });
    const embeddingModel: EmbeddingModel = {
      provider: "test",
      modelId: "test",
      defaultDimensions: 2,
      embedTexts: async (texts) =>
        texts.map((document) => ({
          document,
          vector: document.toLowerCase().includes("checkout") ? [1, 0] : [0, 1],
        })),
    };
    const extractionModel: CompletionModel = {
      provider: "test",
      modelId: "test",
      capabilities: {
        streaming: false,
        tools: true,
        toolChoice: true,
        imageInput: false,
        documentInput: true,
        outputSchema: true,
        reasoning: false,
      },
      completion: async (request) => {
        const service = (id: string) => ({ ref: id, type: "SearchService", properties: { id } });
        const isCheckout = JSON.stringify(request.chatHistory).includes("Checkout");
        return {
          choice: [
            {
              type: "tool-call",
              toolCallId: "1",
              toolName: "submit",
              input: isCheckout
                ? {
                    entities: [service("checkout"), service("ledger")],
                    relationships: [
                      { type: "NEEDS", from: "checkout", to: "ledger", properties: {} },
                    ],
                  }
                : { entities: [service("ledger")], relationships: [] },
            },
          ],
          usage: Usage.empty(),
          rawResponse: {},
        };
      },
    };
    const client = new MemgraphClient({
      uri: process.env.MEMGRAPH_URI ?? "bolt://localhost:17687",
    });
    const run = Date.now().toString(36);
    const options = (name: string) => ({
      name: `${name}${run}`,
      schema,
      embeddingModel,
      extractionModel,
    });
    const checkout = { id: "checkout", text: "Checkout needs the ledger." };
    const ledger = { id: "ledger", text: "The ledger is run by Falcon." };

    try {
      await expect(client.searchIndex(options("main")).retrieve("checkout")).rejects.toThrow(
        "call ensure() first",
      );
      await Promise.all(
        [checkout, ledger, checkout, ledger].map((document) =>
          client.searchIndex(options("main")).ingest(document),
        ),
      );
      const index = client.searchIndex(options("main"));
      const connected = await index.retrieve("AND why is checkout NOT working?", {
        search: { topK: 1 },
      });
      expect(connected.relationships).toHaveLength(1);
      expect(connected.evidence.map((chunk) => chunk.documentId).sort()).toEqual([
        "checkout",
        "ledger",
      ]);

      const other = client.searchIndex(options("other"));
      await other.ingest(ledger);
      expect((await other.retrieve("checkout")).evidence).toHaveLength(1);

      const nested = client.searchIndex(options("amain"));
      await nested.ingest(ledger);
      expect((await nested.retrieve("it's (broken): why NOT")).evidence).toHaveLength(1);

      for (let round = 0; round < 3; round += 1) {
        await index.ingest(checkout);
        expect((await index.retrieve("checkout")).evidence).toHaveLength(2);
      }

      await index.delete("ledger");
      const remaining = (await index.retrieve("ledger")).evidence;
      expect(remaining.map((chunk) => chunk.documentId)).toEqual(["checkout"]);
    } finally {
      await client.close();
    }
  }, 90_000);
});

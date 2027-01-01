---
name: anvia-rag
description: Build Anvia retrieval and RAG with incremental ingestion, chunking, embeddings, dense and hybrid search, knowledge graphs, filters, and agent tools.
disable-model-invocation: true
---

# Anvia RAG Skill

Use this skill to index application data, update an existing corpus, or expose
retrieval to an agent.

## Process

1. Check the installed Anvia versions and the existing store, schema, and model.
   For local tests use `createVectorIndex({ model })`. For persistence prefer the
   client's `searchIndex()`. See `references/stores.md` for dense and hybrid
   search and `references/graph-rag.md` for relationship traversal.
2. Identify stable source IDs and decide who owns chunk boundaries. Use
   `ingest()` for additions and edits. Only use `sync()` for a complete,
   authoritative scope. Read `references/pipeline.md` before managing updates,
   snapshots, or deletions.
3. Check retrieval directly with representative queries, including an exact
   identifier for hybrid search and a multi-hop question for graphs. Then attach
   a tool or context using `references/rag-tool.md`.
4. Verify that replaying the same source skips model work and shortening it
   removes obsolete evidence. Run the app's tests and typecheck. From the app
   root run `sh <skill-dir>/scripts/check-rag.sh` as a supplementary check.

## Minimal slice

```ts
import { chunk } from "@anvia/core/documents";
import { createVectorIndex } from "@anvia/core/vector-store";
import { loadTransformersEmbeddingModel } from "@anvia/transformers";

const model = await loadTransformersEmbeddingModel();
const kb = createVectorIndex({ model, chunking: chunk.markdown() });
const note = {
  id: "risk.md",
  text: "# Market risk\nReview exposure daily.",
  metadata: { topic: "finance" },
};
await kb.ingest(note);
const results = await kb.retrieve("market risk", { topK: 3, filter: { topic: "finance" } });
```

## Output

Explain how document IDs, persistence, and deletion work in the chosen setup.
Report the retrieval and update checks performed. Link the relevant reference
instead of pasting its contents into chat.

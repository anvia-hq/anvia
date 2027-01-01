---
"@anvia/core": minor
"@anvia/openai": minor
"@anvia/azure": minor
"@anvia/gemini": minor
"@anvia/mistral": minor
"@anvia/transformers": minor
---

Embedding models report their usual vector size as `defaultDimensions`, so you no longer need to look it up when creating a search index. `resolveEmbeddingDimensions()` from `@anvia/core/embeddings` returns the size to use. Requests and embedding checks still use only the `dimensions` you set.

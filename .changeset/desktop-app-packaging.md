---
"@anvia/anthropic": patch
"@anvia/azure": patch
"@anvia/chroma": patch
"@anvia/cli": patch
"@anvia/client": patch
"@anvia/extensions": patch
"@anvia/gemini": patch
"@anvia/graph": patch
"@anvia/grok": patch
"@anvia/lancedb": patch
"@anvia/langfuse": patch
"@anvia/lens": patch
"@anvia/logger": patch
"@anvia/mcp": patch
"@anvia/memgraph": patch
"@anvia/memory-drizzle": patch
"@anvia/memory-postgres": patch
"@anvia/memory-prisma": patch
"@anvia/memory-sqlite": patch
"@anvia/milvus": patch
"@anvia/mistral": patch
"@anvia/openai": patch
"@anvia/otel": patch
"@anvia/pgvector": patch
"@anvia/pinecone": patch
"@anvia/qdrant": patch
"@anvia/react": patch
"@anvia/redis": patch
"@anvia/rsi": patch
"@anvia/sandbox": patch
"@anvia/server": patch
"@anvia/studio": patch
"@anvia/transformers": patch
"@anvia/weaviate": patch
---

Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

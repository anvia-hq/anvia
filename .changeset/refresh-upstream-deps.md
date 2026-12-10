---
"@anvia/anthropic": patch
"@anvia/azure": patch
"@anvia/cli": patch
"@anvia/core": patch
"@anvia/durable": patch
"@anvia/grok": patch
"@anvia/lancedb": patch
"@anvia/lens": patch
"@anvia/mcp": patch
"@anvia/memory-drizzle": patch
"@anvia/memory-prisma": patch
"@anvia/milvus": patch
"@anvia/openai": patch
"@anvia/react": patch
"@anvia/redis": patch
"@anvia/rsi": patch
"@anvia/sandbox": patch
"@anvia/studio": patch
"@anvia/weaviate": patch
---

Update upstream runtime dependencies within their current major versions:

- Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
- `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
- `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
- `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
- Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

`@anvia/memory-prisma` targets `@prisma/orm-postgres` `8.0.0-rc.28`, which requires the `prisma@8.0.0-rc.42` CLI to emit a contract and renames the client's `verifyMarker` option to `verifyContractSignature`. Pass `verifyContractSignature: false` where the Prisma 7 migration-ownership flow previously passed `verifyMarker: false`. Because rc.28 also raises its `temporal-polyfill` peer to `^1.0.8`, that peer is now optional-but-declared on `/v8`.

`@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

Nothing else changes at the API surface; the remainder are dependency-only refreshes.

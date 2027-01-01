# @anvia/mcp

## 1.2.12

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 1.2.11

### Patch Changes

- 5a0f4f2: Preserve both connection and cleanup failures when rolling back a partially connected MCP client group.

## 1.2.10

### Patch Changes

- d24a897: Refresh runtime dependencies, including Pinecone 10, Qdrant 1.21, Milvus 3.0.13, MCP client 2.6, Tiptap 3.35.3 and ws 8.23.4. Update Langfuse's OpenTelemetry packages within the supported 2.x SDK and 0.223.x exporter lines.

## 1.2.9

### Patch Changes

- d9de736: Update upstream runtime dependencies within their current major versions:

  - Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
  - `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
  - `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
  - `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
  - Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

  `@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

## 1.2.8

### Patch Changes

- 59b308b: Update runtime dependencies to their latest compatible minor and patch releases.

## 1.2.7

### Patch Changes

- cae22f9: Update runtime dependencies to their latest compatible minor and patch releases.

## 1.2.6

### Patch Changes

- 46e6f4f: Update upstream runtime dependencies to their latest releases, including `@anthropic-ai/sdk` and `@anthropic-ai/vertex-sdk` 1.x, `@mistralai/mistralai` 3.x and `@langfuse/otel` and `@langfuse/tracing` 6.x. The `zod` peer range is now `^4.6.7`. `@anvia/jev` adapts to `@typesafe-ai/sdk` 0.7, which no longer accepts a `null` state.

## 1.2.5

### Patch Changes

- 8b1bd1a: Update runtime dependencies to the latest compatible minor and patch releases.

## 1.2.4

### Patch Changes

- c905486: Close retained transports when discovery is cancelled during protocol negotiation, before the SDK
  attaches the transport. Add opt-in `transport.terminateSessionOnClose` for best-effort legacy
  session DELETE with a two-second cleanup bound, including failed initialization and cancellation.
  Persistent sessions retain their existing behavior by default.

  Add `tools.discoveryLimits: { maxTools, maxBytes }` to check cumulative tool counts and UTF-8
  serialized tool-page bytes before SDK aggregation. Reject the first over-budget page without
  fetching later pages; retrying discovery starts a fresh budget.

## 1.2.3

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.2.2

### Patch Changes

- 8edf7f2: Update `@modelcontextprotocol/client` to ^2.1.0 and `undici` to ^8.11.2.

## 1.2.1

### Patch Changes

- a8a830b: Update `undici` to ^8.11.0.

## 1.2.0

### Minor Changes

- 743e0a8: Bound Streamable HTTP responses per JSON-RPC message in `McpClient`. The new
  `transport.maxBufferSize` option caps the JSON body of a regular response and each SSE event of an
  event stream (default 10 MiB, matching the stdio transport's buffer default), so an untrusted MCP
  server can no longer stream unbounded data into the agent process. The bound applies to both SSRF
  protection modes; `custom` transports remain caller-owned.

## 1.1.3

### Patch Changes

- 0d9bce0: Declare compatible workspace peer ranges so additive internal dependency releases do not force major releases of dependents.

## 1.1.2

### Patch Changes

- Updated dependencies [f998fd6]
  - @anvia/core@1.1.2

## 1.1.1

### Patch Changes

- f48bb95: Bump upstream runtime dependencies to their latest versions and align zod to 4.5.4 across all packages and workspaces.
- Updated dependencies [f48bb95]
  - @anvia/core@1.1.1

## 1.0.11

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10

## 1.0.10

### Patch Changes

- 57cf393: Allow MCP clients to configure protocol version negotiation so they can connect to 2025-era servers
  using automatic fallback or the legacy initialization handshake. Preserve the strict `2026-07-28`
  pin as the default.

## 1.0.9

### Patch Changes

- Updated dependencies [68953da]
  - @anvia/core@1.0.9

## 1.0.8

### Patch Changes

- Updated dependencies [18344a2]
  - @anvia/core@1.0.8

## 1.0.7

### Patch Changes

- Updated dependencies [9e5e068]
  - @anvia/core@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [32cffc0]
  - @anvia/core@1.0.6

## 1.0.5

### Patch Changes

- c7fb0f8: Declare and verify Bun 1.3.14 runtime compatibility for the built packages, public Core exports,
  Client and Server streaming, OpenAI SDK transport and media paths, and MCP HTTP/SSE and stdio
  transports. Make structured tool output branding stable across multiple Core module instances.
- Updated dependencies [c7fb0f8]
  - @anvia/core@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [7973ddc]
  - @anvia/core@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [3113e9a]
  - @anvia/core@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [c7c45a9]
  - @anvia/core@1.0.2

## 1.0.1

### Patch Changes

- @anvia/core@1.0.1

## 1.0.0

### Patch Changes

- 07a1e6c: Move MCP clients, transports, tool discovery, result mapping, and URL safety into the dedicated
  `@anvia/mcp` package. Core keeps only the lightweight MCP registration contracts consumed by Agent;
  applications now import `McpClient` and `McpClientGroup` from `@anvia/mcp`.
- 07a1e6c: Migrate the MCP client integration to the split Model Context Protocol TypeScript SDK v2 packages
  and require the modern MCP `2026-07-28` protocol without legacy fallback.
- Updated dependencies [4564d2f]
- Updated dependencies [9ae0893]
- Updated dependencies [07a1e6c]
- Updated dependencies [0292ede]
- Updated dependencies [007b132]
- Updated dependencies [c0c6cb8]
- Updated dependencies [a90416c]
- Updated dependencies [1dfb4f3]
- Updated dependencies [07a1e6c]
- Updated dependencies [8dc2dfb]
- Updated dependencies [6354116]
- Updated dependencies [475ae22]
- Updated dependencies [c7f4bbc]
- Updated dependencies [45882ab]
- Updated dependencies [9cb661c]
- Updated dependencies [1f6db5c]
- Updated dependencies [5ec61e3]
- Updated dependencies [5476f98]
- Updated dependencies [45882ab]
- Updated dependencies [640dd3c]
- Updated dependencies [593c725]
- Updated dependencies [a4bf9d2]
- Updated dependencies [3d2fd23]
- Updated dependencies [927f81b]
- Updated dependencies [0292ede]
- Updated dependencies [4ab25bb]
- Updated dependencies [809d3b0]
- Updated dependencies [b363c93]
  - @anvia/core@1.0.0

## 1.0.0-rc.11

### Patch Changes

- Updated dependencies [995add8]
- Updated dependencies [9e6df68]
  - @anvia/core@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- ef7ad39: Move MCP clients, transports, tool discovery, result mapping, and URL safety into the dedicated
  `@anvia/mcp` package. Core keeps only the lightweight MCP registration contracts consumed by Agent;
  applications now import `McpClient` and `McpClientGroup` from `@anvia/mcp`.
- 46bedb8: Migrate the MCP client integration to the split Model Context Protocol TypeScript SDK v2 packages
  and require the modern MCP `2026-07-28` protocol without legacy fallback.
- Updated dependencies [ef7ad39]
- Updated dependencies [9b9fe04]
  - @anvia/core@1.0.0-rc.10

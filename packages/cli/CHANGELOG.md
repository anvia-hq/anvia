# @anvia/cli

## 1.10.2

### Patch Changes

- afebec1: Update the bundled RAG skill and checker for incremental ingestion, scoped sync, hybrid search, and graph recovery.

## 1.10.1

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 1.10.0

### Minor Changes

- 130b483: Upgrade Anvia's generative UI stack with A2UI-inspired capabilities while preserving end-to-end TypeScript/Zod type safety:

  - **@anvia/core**: Add `formatModelOutput` (model-vs-UI payload split), `context.emitData` / `emitUISurface` for live tool surface streaming, RFC 6901 JSON Pointer data bindings (`$path`, `$refToolCallId`), declarative field validation (`evaluateFieldChecks`), streaming partial-JSON extraction (`parsePartialComposedUITree`), expanded `compose_ui` primitives (`metric`, `badge`, `divider`, `tabs`, `list`, `button`, `input`, `select`, `checkbox`) with default worked examples and `requiresResponse` support, mutable UI surfaces (`anvia.ui.surface`), client catalog negotiation (`createUICatalogMetadata`, `filterToolsForUICatalog`), and a bidirectional A2UI v1.0 adapter.
  - **@anvia/client**: Auto-forward agent `data` events through `agentToClientStream`, and add UI surface state reduction (`extractUISurfacesFromMessages`, `extractLiveUISurfaces`, `applyClientStreamEventToSurfaces`), `extractToolOutputsFromMessages`, and catalog metadata helpers.
  - **@anvia/react**: Add `ToolUIErrorBoundary`, overridable `layouts` in `ComposedUITree` / `createComposedUIRenderer`, progressive partial-JSON streaming, interactive form controls with declarative validation, `useToolUIResponse`, chat-wired `useComposedUIRenderer` / `useChatUISurfaces` / `useGenerativeUI` hooks, `HumanInputPrimitive.Responses`, `useUISurfaces`, `UISurfaceRenderer`, and `A2UISurfaceRenderer`.
  - **@anvia/cli**: Add `generative-ui` registry item (`anvia ui add generative-ui`) scaffolding editable Tailwind/shadcn `generativeUILayouts` and `<GenerativeUISurfaces />`.
  - **@anvia/extensions**: Preserve `formatModelOutput` across tool wrappers and add `compose: true` option to the `ui()` toolkit.
  - **@anvia/studio**: Render `compose_ui` tool calls in Playground with Studio layout overrides and support interactive JSON submission for `tool-response` team interactions.

## 1.9.0

### Minor Changes

- 25b615e: Support `bun:sqlite` automatically under Bun in `@anvia/durable` (including SQLite backup/restore via `VACUUM INTO`), `@anvia/rsi/sqlite`, and `@anvia/studio`, and default `@anvia/cli` package manager detection to `bun` when no lockfile or user agent is present.

## 1.8.2

### Patch Changes

- d9de736: Update upstream runtime dependencies within their current major versions:

  - Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
  - `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
  - `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
  - `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
  - Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

  `@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

## 1.8.1

### Patch Changes

- f1909d1: List the `desktop-shell` image feature in `anvia sandbox create-image` help.

## 1.8.0

### Minor Changes

- 8dba92e: Add editable RSI UI components (`rsi-feedback`, `rsi-diff`, `rsi-rollout`, `rsi-approvals`, and `rsi-console`) to the `@anvia/cli ui` shadcn registry, built on `@anvia/rsi/client` and `@anvia/rsi/protocol`.

## 1.7.0

### Minor Changes

- ad7469a: Add the `anvia sandbox` domain (`init`, `create-image`, `check`) with interactive `@clack/prompts` wizards and scriptable flags for local Docker (`DockerSandboxClient`) and remote daemon (`RemoteSandboxHub` + optional `desktopToolkit`) sandboxes, delegated `@anvia/sandbox` image generation, and Docker/remote environment diagnostics.

## 1.6.0

### Minor Changes

- addfe33: Migrate `@anvia/cli` onto a modular ecosystem CLI foundation powered by `@clack/prompts`, with project context detection, a unified plan/preview/apply engine, JSONC + `tsconfig` `extends` resolution, interactive wizards, `--json`/`--version`, `ui list`, multi-item `ui add`, selective `skills init`, and automatic skill adapter detection on `skills update`.
- d482d3f: Add the `anvia memory` domain (`list`, `init`, `check`) with an interactive `@clack/prompts` wizard and scriptable CLI flags for SQLite, PostgreSQL, Drizzle, and Prisma (v7 and v8) session memory, including helper file scaffolding, `.gitignore`/`.env.example` marker patching, delegated Drizzle/Prisma schema generation, and setup diagnostics.

## 1.5.8

### Patch Changes

- 6a7e4c3: Make the bundled `anvia-*` Agent Skills manual-only: `disable-model-invocation: true` in each `SKILL.md` (Claude Code) and `agents/openai.yaml` with `allow_implicit_invocation: false` (Codex). Invoke them explicitly with `/anvia-agent` or `$anvia-agent`.

## 1.5.7

### Patch Changes

- 4391550: Merge headless React UI primitives from `@anvia/react-ui` into `@anvia/react` and remove the separate `@anvia/react-ui` package.

  - `@anvia/react` now exports all headless UI primitives, providers, and subpaths (`./attachment`, `./chat`, `./completion`, `./graph-explorer`, `./human-input`, `./image`, `./message`, `./sandbox-terminal`, `./sandbox-desktop`, `./selection-toolbar`, `./stream`, `./shared`, `./thread-list`) alongside `useChat`, `useCompletion`, `useGraphExplorer`, and stream smoothing hooks, with `"sideEffects": false` so hooks-only imports tree-shake UI dependencies.
  - `@anvia/cli` component registry templates and installer now target `@anvia/react`.
  - `@anvia/studio` imports graph explorer and stream markdown primitives directly from `@anvia/react`.

## 1.5.6

### Patch Changes

- cae22f9: Update runtime dependencies to their latest compatible minor and patch releases.

## 1.5.5

### Patch Changes

- 2ab41f5: Update the bundled `anvia-durable` skill for recorded memory: where it is not available and how to settle a blocked write.
- 7bd64bf: Correct the recorded memory docs. The README no longer says durable session history always replaces agent memory, and the bundled `anvia-durable` skill names the `memory: { mode: "recorded" }` marker. No behaviour changes.

## 1.5.4

### Patch Changes

- 46e6f4f: Update upstream runtime dependencies to their latest releases, including `@anthropic-ai/sdk` and `@anthropic-ai/vertex-sdk` 1.x, `@mistralai/mistralai` 3.x and `@langfuse/otel` and `@langfuse/tracing` 6.x. The `zod` peer range is now `^4.6.7`. `@anvia/jev` adapts to `@typesafe-ai/sdk` 0.7, which no longer accepts a `null` state.

## 1.5.3

### Patch Changes

- 85d6cf4: Add richer vector metadata filters. `VectorFilter` now supports `ne`, `in`, `gte`, and `lte`, and `and`/`or` accept any non-empty list of child filters (existing two-element filters keep working). `vectorFilter` gains matching builders, and `and(...)`/`or(...)` are variadic. The in-memory store and LanceDB post-filtering evaluate the new operators, and the Chroma, Milvus, PgVector, Pinecone, Qdrant, Redis, and Weaviate adapters translate them to native operators, throwing a descriptive error for combinations a backend cannot express. The bundled `anvia-rag` skill documents the new operators.

## 1.5.2

### Patch Changes

- 8b1bd1a: Update runtime dependencies to the latest compatible minor and patch releases.

## 1.5.1

### Patch Changes

- 676050a: Add durable goals that continue across bounded agent sessions with persisted handoffs,
  application-verified completion, cumulative model-turn budgets, admission token/deadline limits,
  stall detection, and explicit signal-based resumption. Preserve typed turn exhaustion and partial
  messages, and expose capped owned-agent spawning and direct child run inspection.

  SQLite journals upgrade to schema 7; older engines reject upgraded databases.
  Allow the new durable minor line in client/server peer dependencies.
  Document goal orchestration in the bundled durable skill.

## 1.5.0

### Minor Changes

- a1c7b45: Bundle the anvia-durable skill with guidance for durable main agents, owned subagents,
  replay-safe tool/effect execution, approvals, persisted waits, task graphs, remote controls,
  and operations. Include a local no-network restart smoke check and expose the skill through
  CLI discovery and skills initialization.

## 1.4.1

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.4.0

### Minor Changes

- 34dc2a2: Group UI commands under `anvia ui init`, `anvia ui add`, and `anvia ui update`, retaining root UI commands as compatibility aliases. Both UI and skills updates preview changes without writing any files, including AGENTS.md, and accept `--apply` to write changes. Legacy `ui update --overwrite` and `skills update --force` remain supported. Reject unknown commands and options and show grouped help.

  Generate registry dependencies from the matching React UI package version instead of the independently versioned CLI package.

## 1.3.0

### Minor Changes

- f7e754b: Add `anvia skills init|update|list`: scaffold the Anvia Agent Skills — `SKILL.md` +
  `references/` + `scripts/` folders of verified Anvia-building knowledge (agents, chat,
  RAG, MCP, pipelines, Studio, evals, channels) — into an app's `./skills` folder so the
  developer's coding agent writes correct Anvia code. `skills update` refreshes installed
  skills behind the same preview-then-`--force` contract as component `update`;
  `skills list` shows the bundled skills. Skill scripts keep their executable bit.

  Target flags deliver the knowledge to the developer's agent: `--claude` copies the
  skills into `.claude/skills/` for native Claude Code loading, `--cursor` writes
  on-demand `.cursor/rules/` pointers per skill, and `--agents` (alias `--codex`)
  maintains a marker-managed `AGENTS.md` section listing every skill.

## 1.2.0

### Minor Changes

- 3f71955: Add `anvia update` command that compares installed Anvia UI components against the current
  registry. It previews out-of-date, modified, and missing files by default and writes updates
  to installed components with `--overwrite` (it never installs new items; use `add`). Also adds `closestRegistryItemName`, `inspectInstalledItems`, and
  `updateInstalledItems` exports with did-you-mean suggestions for unknown item names.

## 1.1.1

### Patch Changes

- f48bb95: Bump upstream runtime dependencies to their latest versions and align zod to 4.5.4 across all packages and workspaces.

## 1.0.2

## 1.0.1

## 1.0.0

### Patch Changes

- 07a1e6c: Make React UI a strictly headless behavior layer with explicit `*Primitive` namespaces and a small
  ARIA, `data-state`, and `data-role` DOM contract. Add `@anvia/cli` to install editable Tailwind and
  shadcn-based chat components into applications, and move Studio's stream reveal styling into Studio.

## 1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- 928315b: Make React UI a strictly headless behavior layer with explicit `*Primitive` namespaces and a small
  ARIA, `data-state`, and `data-role` DOM contract. Add `@anvia/cli` to install editable Tailwind and
  shadcn-based chat components into applications, and move Studio's stream reveal styling into Studio.

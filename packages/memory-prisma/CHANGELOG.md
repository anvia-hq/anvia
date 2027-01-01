# @anvia/memory-prisma

## 1.5.3

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 1.5.2

### Patch Changes

- d24a897: Update the Prisma 8 PostgreSQL adapter and CLI to 8.0.1. New contracts include the required PostgreSQL 17 and driver capabilities. Existing contracts retain their own configuration.

## 1.5.1

### Patch Changes

- 14b4c43: Update upstream dependencies and provider model lists:

  - Bump `@anthropic-ai/sdk`, `@anthropic-ai/vertex-sdk`, `openai`, `@langfuse/otel`, `@langfuse/tracing`, OpenTelemetry 0.303/3.2 packages for Lens, `marked`, `ws`, `temporal-polyfill`, `@hono/node-server`, and Studio's Radix UI packages and `highlight.js` to their latest compatible minor/patch releases.
  - `@anvia/openai`: add `gpt-6.3-astra` with a 1M/128K context limit (reasoning-effort controls apply through the existing `gpt-6*` handling).
  - `@anvia/grok`: add `grok-imagine-image-2.0` and the `GROK_IMAGINE_IMAGE_2_0` constant.

## 1.5.0

### Minor Changes

- ade438d: The Prisma 8 (`@anvia/memory-prisma/v8`) integration now targets `@prisma/orm-postgres` `8.0.0-rc.28`, which requires the `prisma@8.0.0-rc.42` CLI to emit a contract — the previous `8.0.0-rc.27` CLI fails on an rc.28 contract with `CLI.UNEXPECTED: Cannot use 'in' operator to search for 'kind' in typeChoice`.

  rc.28 also renames the client's contract-verification option from `verifyMarker` to `verifyContractSignature` (`'onFirstUse' | false`). Existing Prisma 8 callers should rename `verifyMarker: false` to `verifyContractSignature: false`; the behavior is unchanged, so the Prisma 7 migration-ownership flow still works the same way. rc.28 additionally raises its `temporal-polyfill` peer from `^1.0.4` to `^1.0.8`, which `/v8` now declares as an optional peer.

  The tested CLI ships Composer `0.42.0`, which pins Alchemy `2.0.0-beta.87` and Effect `4.1.4` together, so the `alchemy@2.0.0-beta.83>@effect/*` overrides that earlier Prisma 8 CLIs needed are no longer required.

## 1.4.1

### Patch Changes

- 901f5bb: Reject a conversation list limit that is not a positive safe integer, so a negative limit can no longer read every conversation on SQLite or fail differently on the other stores.

## 1.4.0

### Minor Changes

- 2ab41f5: Implement core's versioned, idempotent memory store contract. `loadVersioned()` returns the history with a version, and `append()` accepts `idempotencyKey` and `expectedVersion` and returns `committed`, `duplicate` or `conflict`. Keys live in a new `AgentMemoryWrite` model (generated for Prisma 7 and Prisma 8) that survives `clear()`; add it and run a migration to use keyed appends. Plain load, append and `validate()` keep working on schemas without it, and a keyed append then throws an error naming the model.

### Patch Changes

- bf0a3bc: Serialize keyed and versioned appends on the session row. Writers racing on one `expectedVersion` could all commit, and a keyed write racing itself could fail with a unique-constraint error. They now get one `committed` and the rest `conflict` or `duplicate`. Plain appends are unchanged.

## 1.3.0

### Minor Changes

- 46e6f4f: The Prisma 8 (`@anvia/memory-prisma/v8`) integration now targets `@prisma/orm-postgres` `8.0.0-rc.20` with the `prisma@8.0.0-rc.27` CLI. The generated contract uses `@onCreate(cuid(2))` for new IDs instead of `@default(cuid(2))`, and `anvia-memory-prisma init --prisma-version 8` starts a new contract with the `// use prisma-8` directive that this CLI requires. When appending to an existing contract that lacks the directive, `init` warns instead of editing it. On the runtime side, create the client with `contract: contractFromJson<Contract>(contractJson)` from `@prisma/orm-postgres/static` instead of `contractJson`. Existing Prisma 8 users should update their contract's ID defaults and re-run `prisma contract emit`.

## 1.2.2

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.2.1

### Patch Changes

- 31af2a0: Fix the memory schema CLI silently exiting when invoked through package-manager symlinks. Support Prisma 7 and Prisma 8 initialization from paths containing spaces or URL-special characters.

## 1.2.0

### Minor Changes

- 0b91eaf: Add a `/v8` entrypoint for Prisma 8 PostgreSQL memory, including Studio inspection,
  transactional compaction, and custom model mappings. Preserve Prisma 7 support at
  the root entrypoint and make each Prisma runtime peer optional independently.
  Write UTC creation timestamps independently of PostgreSQL's session timezone.

  Add explicit Prisma 8 contract setup to the init CLI and document reuse of existing
  Prisma 7 memory tables. Prisma 7 CLI guidance now pins its major version and
  recognizes `prisma7.config` files for side-by-side installations.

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

## 1.0.10

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10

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

- 9e5e068: Preserve canonical memory messages during compaction and store the latest summary as a separate
  model-context checkpoint. Memory loads and inspection now remain fully replayable, while compacted
  model requests receive the summary plus only the unsummarized tail.
- Updated dependencies [9e5e068]
  - @anvia/core@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [32cffc0]
  - @anvia/core@1.0.6

## 1.0.5

### Patch Changes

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

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

- 475ae22: Replace process-local approval continuations and Studio-only questions with JSON-safe Agent
  interactions resumed through `generate()` or `stream()`. Add first-class question tools, explicit
  interaction response message parts, linked phase-local runs, suspension-aware nested composition,
  queued steering receipts, and eval responders. Upgrade the Client protocol to v3, unify React and
  Studio interaction handling, preserve suspensions through memory, traces, and resumable streams,
  and reject unresolved interaction parts at provider boundaries.
- c7f4bbc: Move durable memory selection onto the object-only Agent generate and stream boundaries, remove
  AgentSession and positional execution signatures, and distinguish stateful prompts from stateless
  transcripts. Replace implicit compaction summaries with explicit MemoryScope, store capability,
  typed compaction-message, result metadata, and stream-event contracts. Persist compaction messages
  atomically in every memory adapter and carry compaction events through Client, React, resumable
  server streams, and Studio logs without creating synthetic chat messages.
- 5476f98: Redesign durable memory adapter construction, provisioning, validation, scope keys, and native
  connection ownership around explicit application lifecycle boundaries.
- 3d2fd23: Replace message factories with strict JSON-safe structural messages, add canonical Core and UI
  parsers, move custom data validation to typed transports, and adopt the `anvia.client.v2` framed
  protocol. Make Client and Server calls object-only, make React transport-only with standalone
  completion state, and require canonical structural message requests in Studio.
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

- Updated dependencies [ef7ad39]
- Updated dependencies [9b9fe04]
  - @anvia/core@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Updated dependencies [c0c6cb8]
  - @anvia/core@1.0.0-rc.9

## 1.0.0-rc.8

### Patch Changes

- Updated dependencies [8dc2dfb]
  - @anvia/core@1.0.0-rc.8

## 1.0.0-rc.7

### Patch Changes

- Updated dependencies [6341fd8]
  - @anvia/core@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- Updated dependencies [706b321]
  - @anvia/core@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

- Updated dependencies [e96d038]
- Updated dependencies [e96d038]
  - @anvia/core@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [007b132]
  - @anvia/core@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- 475ae22: Replace process-local approval continuations and Studio-only questions with JSON-safe Agent
  interactions resumed through `generate()` or `stream()`. Add first-class question tools, explicit
  interaction response message parts, linked phase-local runs, suspension-aware nested composition,
  queued steering receipts, and eval responders. Upgrade the Client protocol to v3, unify React and
  Studio interaction handling, preserve suspensions through memory, traces, and resumable streams,
  and reject unresolved interaction parts at provider boundaries.
- Updated dependencies [475ae22]
- Updated dependencies [9cb661c]
- Updated dependencies [5ec61e3]
  - @anvia/core@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- c7f4bbc: Move durable memory selection onto the object-only Agent generate and stream boundaries, remove
  AgentSession and positional execution signatures, and distinguish stateful prompts from stateless
  transcripts. Replace implicit compaction summaries with explicit MemoryScope, store capability,
  typed compaction-message, result metadata, and stream-event contracts. Persist compaction messages
  atomically in every memory adapter and carry compaction events through Client, React, resumable
  server streams, and Studio logs without creating synthetic chat messages.
- 5476f98: Redesign durable memory adapter construction, provisioning, validation, scope keys, and native
  connection ownership around explicit application lifecycle boundaries.
- 3d2fd23: Replace message factories with strict JSON-safe structural messages, add canonical Core and UI
  parsers, move custom data validation to typed transports, and adopt the `anvia.client.v2` framed
  protocol. Make Client and Server calls object-only, make React transport-only with standalone
  completion state, and require canonical structural message requests in Studio.
- Updated dependencies [9ae0893]
- Updated dependencies [c7f4bbc]
- Updated dependencies [1f6db5c]
- Updated dependencies [5476f98]
- Updated dependencies [640dd3c]
- Updated dependencies [593c725]
- Updated dependencies [a4bf9d2]
- Updated dependencies [3d2fd23]
- Updated dependencies [927f81b]
- Updated dependencies [809d3b0]
- Updated dependencies [b363c93]
  - @anvia/core@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Updated dependencies
  - @anvia/core@1.0.0-rc.1

## 1.0.0-rc.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

- Updated dependencies [4564d2f]
- Updated dependencies [4ab25bb]
  - @anvia/core@1.0.0-rc.0

## 0.3.1

### Patch Changes

- 615b767: Publish the updated upstream runtime dependencies.

## 0.3.0

### Minor Changes

- eff30fb: Add opt-in, model-generated durable memory compaction with atomic conflict detection, official
  database-adapter support, aggregate usage accounting, and React hydration that hides synthetic
  summary messages by default.

## 0.2.4

### Patch Changes

- ede828b: Add optional read-only memory inspection, implement it across the database memory adapters, and let
  Studio discover persisted agent conversations before falling back to Studio session storage.

## 0.2.3

### Patch Changes

- 433f642: Simplify optional memory record construction while preserving persistence behavior.

## 0.2.2

### Patch Changes

- 83b36e2: Preserve strict JSON message metadata in durable memory adapters and Studio's normalized SQLite session storage.

## 0.2.1

### Patch Changes

- 384c8f0: Preserve tool result names when rehydrating persisted UI messages from core messages.

## 0.2.0

### Minor Changes

- 8d880dd: Add durable session memory adapters for Prisma, Drizzle, SQLite, and Postgres.

Initial changelog. Release entries are generated by Changesets.

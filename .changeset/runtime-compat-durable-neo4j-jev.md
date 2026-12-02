---
"@anvia/core": patch
"@anvia/durable": patch
"@anvia/neo4j": patch
"@anvia/jev": minor
---

Fix runtime and gateway compatibility across `@anvia/core`, `@anvia/durable`, `@anvia/neo4j`, and `@anvia/jev`:

- Add `"default"` export conditions to `@anvia/core`, `@anvia/durable`, `@anvia/neo4j`, and `@anvia/jev` so `require(esm)` and CJS loaders such as `drizzle-kit` can resolve package entrypoints.
- Cast `$3` via `$3::text::jsonb` in `SqlDurableStore.claim()` so strict Postgres drivers (such as `bun-sql` with Drizzle) handle `agentIds` filters consistently with other `jsonb` queries.
- Accept Neo4j 2026's `NODE_PROPERTY_UNIQUENESS` constraint type alongside `UNIQUENESS` during managed graph constraint validation in `@anvia/neo4j`.
- Add `decisionEndpoint`, `compression`, and `fetch` options to `JevClientOptions` in `@anvia/jev` for custom gateways such as OpenRouter.

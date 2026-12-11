---
"@anvia/cli": minor
"@anvia/durable": minor
"@anvia/rsi": minor
"@anvia/studio": minor
---

Support `bun:sqlite` automatically under Bun in `@anvia/durable` (including SQLite backup/restore via `VACUUM INTO`), `@anvia/rsi/sqlite`, and `@anvia/studio`, and default `@anvia/cli` package manager detection to `bun` when no lockfile or user agent is present.

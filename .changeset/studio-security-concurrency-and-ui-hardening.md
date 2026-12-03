---
"@anvia/studio": patch
---

Harden `@anvia/studio` security, streaming lifecycle, storage consistency, and UI concurrency:

- Prevent provider API key leakage in `GET /agents/:agentId/runtime` by projecting only safe model metadata, default server bind hostname to `127.0.0.1`, normalize IPv6 host validation, and enforce strict UI asset filename validation against path traversal.
- Fix streaming run/pipeline/tool/eval lifecycle leases, abort underlying agent streams on cancel, reject concurrent runs on the same session with `409 Conflict`, validate interaction agent ownership, and harden sandbox view WebSocket/lease concurrency.
- Wrap SQLite store multi-step operations and migrations in transactions, add monotonic compaction revisions and composite `(session_id, run_id)` / `(pipeline_id, run_id)` keys, align in-memory and SQLite store semantics, and preserve child trace observations across suspend.
- Fix Playground streaming paint stalls and stale async UI races across Sessions, Teams, BrowserView, SchemaArgumentEditor, Pipelines, Traces, Tools, Sandboxes, Memory, and Knowledge views, surface runtime errors in the UI shell, and remove dead internal modules.

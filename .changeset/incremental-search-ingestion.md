---
"@anvia/core": minor
"@anvia/graph": minor
---

Search indexes now reconcile documents by stable ID, reuse embeddings and extracted facts,
and remove obsolete chunk records. Add composable chunkers, typed source mapping, scoped
sync, structured chunk edits, dry runs, bounded batches and optional local snapshots.
High-level auto-provisioned indexes split long text recursively by default. Pass
`chunking: false` to keep one passage per document.

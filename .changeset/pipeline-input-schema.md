---
"@anvia/core": minor
"@anvia/studio": minor
---

Expose `Pipeline.inputSchema` (kept through every derived stage) and let Studio render typed input fields for a pipeline from its JSON Schema instead of a raw JSON box. Pipeline run `stage_started` and `stage_completed` events now carry the stage `input` and `output`, and Studio persists a record per stage for each pipeline run.

Studio's run streams now report the underlying error name and message to the Studio UI instead of a generic failure message, so provider and tool errors are visible while debugging.

---
"@anvia/core": minor
"@anvia/extensions": minor
---

Keep to-do lists and notes separate for each session. `todo()` and `scratchpad()` kept one list for the whole agent, so users of the same agent could read each other's data. They now keep one for each session, or for each run without a session. To share one list across runs as before, pass a store object as `store`. To separate users in a custom store, pass a function that returns the store for a tool call.

Tools now receive the run's session as `context.session`, and `context.originRunId`, which stays the same when a run resumes after an approval or question.

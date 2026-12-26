---
"@anvia/core": minor
---

Link Agent runs to their Pipeline trace in more cases. Pipeline stage callbacks now receive `trace`, so a `.step()` can pass it to `agent.generate({ trace })`. When `primaryTrace` is omitted and only one observer is configured, Agent stages link through that observer.

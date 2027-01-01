---
"@anvia/core": minor
---

Add `recallAtK()` and `reciprocalRank()` to `@anvia/core/evals`, which score search results against the document ids you expect. They need no model, and work with `compareEvalTargets()` to compare search settings such as vector-only and hybrid.

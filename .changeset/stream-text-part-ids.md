---
"@anvia/core": patch
---

Accept streams whose terminal response splits text into several parts. `text_delta` events may now carry an `id`; deltas with different ids become separate text parts, and a single streamed text part may match consecutive terminal text parts. Previously a model that sent two messages in one turn failed with "Completion provider returned an invalid stream event."

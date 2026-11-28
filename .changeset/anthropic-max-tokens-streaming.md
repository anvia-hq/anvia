---
"@anvia/anthropic": patch
---

Raise the default Anthropic `max_tokens` from `1024` to a model-aware `16384` (capped by each model's `maxOutputTokens` and non-streaming threshold, with a `4096` fallback for unknown models), preserve `providerOptions.max_tokens` when `maxTokens` is omitted, strip `providerOptions.stream` from normalized request params, and transparently stream `completion()` calls through the strict SSE collector when `max_tokens` exceeds `@anthropic-ai/sdk`'s non-streaming threshold.

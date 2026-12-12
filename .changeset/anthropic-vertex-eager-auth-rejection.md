---
"@anvia/anthropic": patch
---

Prevent `AnthropicVertexClient` and `createAnthropicVertex` from emitting an unhandled promise rejection when `@anthropic-ai/vertex-sdk`'s eager Google ADC lookup fails before any request is made.

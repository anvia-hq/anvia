---
"@anvia/anthropic": patch
"@anvia/azure": patch
"@anvia/grok": minor
"@anvia/openai": minor
"@anvia/langfuse": patch
"@anvia/lens": patch
"@anvia/memory-prisma": patch
"@anvia/react": patch
"@anvia/sandbox": patch
"@anvia/studio": patch
---

Update upstream dependencies and provider model lists:

- Bump `@anthropic-ai/sdk`, `@anthropic-ai/vertex-sdk`, `openai`, `@langfuse/otel`, `@langfuse/tracing`, OpenTelemetry 0.303/3.2 packages for Lens, `marked`, `ws`, `temporal-polyfill`, `@hono/node-server`, and Studio's Radix UI packages and `highlight.js` to their latest compatible minor/patch releases.
- `@anvia/openai`: add `gpt-6.3-astra` with a 1M/128K context limit (reasoning-effort controls apply through the existing `gpt-6*` handling).
- `@anvia/grok`: add `grok-imagine-image-2.0` and the `GROK_IMAGINE_IMAGE_2_0` constant.

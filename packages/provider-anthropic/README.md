# @anvia/anthropic

Run Anvia agents on Claude through Anthropic, Vertex AI, or an Anthropic-compatible
endpoint. Keep your tools and agent workflow while changing the model provider.

## Install

```sh
pnpm add @anvia/anthropic @anvia/core
```

## Quickstart

Set `ANTHROPIC_API_KEY` before running this example.

```ts
import { Agent } from "@anvia/core";
import { anthropic } from "@anvia/anthropic";

const agent = new Agent({
  id: "assistant",
  model: anthropic("claude-opus-5"),
  instructions: "Answer clearly and concisely.",
});

const result = await agent.generate({
  prompt: "What should I check before launching a new product?",
});

if (result.type === "response") {
  console.log(result.output);
}
```

Use `createAnthropic({ apiKey, baseUrl })` or `createAnthropicVertex(...)` for explicit
configuration. `AnthropicClient` and `AnthropicVertexClient` remain available for class-based usage.

## What you can build

- Streaming completions, tool calls, image inputs, and document inputs.
- Typed reasoning controls for supported Claude models.
- Prompt caching with `promptCache: true`, or `{ ttl: "1h" }` for the extended cache.
- `createAnthropicVertex(...)` and `AnthropicVertexClient` for Google Cloud authentication and routing.
- Custom endpoints through `baseUrl`; model listing via `anthropic.listModels()` and `AnthropicClient`.

For Vertex AI, use `createAnthropicVertex(...)` or `AnthropicVertexClient` with your Google Cloud project and region.
The usage guide covers Application Default Credentials and custom authentication.

## Learn more

- [Usage guide](https://github.com/anvia-hq/anvia/blob/main/docs/packages/provider-anthropic.md)
- [Anvia overview](https://github.com/anvia-hq/anvia/blob/main/README.md)
- [Contributing](https://github.com/anvia-hq/anvia/blob/main/CONTRIBUTING.md)

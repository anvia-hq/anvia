# @anvia/grok

Bring xAI models, live search, and server-executed tools to Anvia agents. Combine
Grok tools with your own application tools in one agent.

## Install

```sh
pnpm add @anvia/grok @anvia/core
```

## Quickstart

Set `XAI_API_KEY` before running this example.

```ts
import { Agent } from "@anvia/core";
import { grok } from "@anvia/grok";

const agent = new Agent({
  id: "assistant",
  model: grok("grok-4.6"),
  instructions: "Answer clearly and concisely.",
});

const result = await agent.generate({
  prompt: "What should I check before launching a new product?",
});

if (result.type === "response") {
  console.log(result.output);
}
```

Use `createGrok({ apiKey, baseUrl })` for explicit configuration and `grok.chat(...)` /
`grok.responses(...)` to pick a wire API (`grok(...)` defaults to the Responses API).
`GrokClient` remains available for class-based usage.

## What you can build

- Chat Completions and Responses APIs with streaming.
- Responses tools for web search, X search, code execution, collections, and remote MCP.
- Typed reasoning controls, image generation, batch speech, and transcription.
- Model listing and custom transport configuration.

`grok(...)` and `createGrok()(...)` default to the Responses API, so provider tools work out of the
box when passed through the Agent constructor `tools` option alongside local tools.
`GrokClient.completionModel()` defaults to Chat Completions; pass `api: "responses"` when using
provider tools with `GrokClient`.

## Learn more

- [Usage guide](https://github.com/anvia-hq/anvia/blob/main/docs/packages/provider-grok.md)
- [Anvia overview](https://github.com/anvia-hq/anvia/blob/main/README.md)
- [Contributing](https://github.com/anvia-hq/anvia/blob/main/CONTRIBUTING.md)

# @anvia/openai

Connect Anvia agents to OpenAI or an OpenAI-compatible endpoint. Use one client for
chat, typed decisions, embeddings, images, speech, and transcription.

For Azure OpenAI and Azure AI Foundry, use
[`@anvia/azure`](../provider-azure/README.md) for Azure endpoint and authentication configuration.

## Install

```sh
pnpm add @anvia/openai @anvia/core
```

## Quickstart

Set `OPENAI_API_KEY` before running this example.

```ts
import { Agent } from "@anvia/core";
import { openai } from "@anvia/openai";

const agent = new Agent({
  id: "assistant",
  model: openai("gpt-6-luna"),
  instructions: "Answer clearly and concisely.",
});

const result = await agent.generate({
  prompt: "What should I check before launching a new product?",
});

if (result.type === "response") {
  console.log(result.output);
}
```

Use `createOpenAI({ apiKey, baseUrl, headers })` for explicit credentials or custom proxies, and
`openai.chat(...)` / `openai.responses(...)` to pick a wire API explicitly (`openai(...)` defaults
to the Responses API). `OpenAIClient` remains available for class-based usage.

## OpenAI-compatible endpoints

Connect to OpenRouter, Ollama, LM Studio, DeepSeek, Groq, vLLM, or any OpenAI-compatible server
with `createOpenAICompatible`:

```ts
import { Agent } from "@anvia/core";
import { createOpenAICompatible } from "@anvia/openai";

const openrouter = createOpenAICompatible({
  name: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  apiKey: process.env.OPENROUTER_API_KEY,
});

const ollama = createOpenAICompatible({
  name: "ollama",
  baseUrl: "http://localhost:11434/v1",
});

const agent = new Agent({
  id: "assistant",
  model: openrouter("openai/gpt-6-luna"),
});
```

## Typed decisions

```ts
import { OpenAIClient, GPT_6_LUNA } from "@anvia/openai";
import { check, decide } from "@anvia/core/decision";

const model = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY! }).decisionModel({
  modelId: GPT_6_LUNA,
});
const result = await decide({
  model,
  state: { message: "Please refund my duplicate charge." },
  questions: { refund: check({ instructions: "Is a refund requested?" }) },
});
console.log(result.answers.refund.probability);
```

Uses the dedicated Decisions API with OpenAI SDK 7.30.0+. Text and structured JSON are supported;
structured state is serialized into text. Refusals throw `DecisionRefusalError` from Core.
See the usage guide for mapping, limits, batches, and refusal handling.

## What you can build

- Chat Completions and Responses APIs, streaming, tools, and structured output.
- Typed reasoning controls for supported models.
- Typed classification, multi-label checks, and rubric scoring through `decisionModel()` and `decide()`.
- Embeddings, image generation, speech generation, transcription, and model listing.
- Custom endpoints through `baseUrl`.

`openai(...)` and `createOpenAI()(...)` default to the Responses API, while
`OpenAIClient.completionModel()` and `createOpenAICompatible()` default to Chat Completions.
Bun users can install the same packages with `bun add`.

## Learn more

- [Usage guide](https://github.com/anvia-hq/anvia/blob/main/docs/packages/provider-openai.md)
- [Anvia overview](https://github.com/anvia-hq/anvia/blob/main/README.md)
- [Contributing](https://github.com/anvia-hq/anvia/blob/main/CONTRIBUTING.md)

## Compatible model metadata

`listModels()` preserves advertised `supported_parameters` as `supportedParameters`
when it is an array of strings, and object-valued `reasoning` as provider-specific
metadata. Validate reasoning fields before using them; their schema varies by service.
Object-valued `pricing` is preserved the same way; validate its fields before using them.

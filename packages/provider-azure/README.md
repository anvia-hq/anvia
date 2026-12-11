# @anvia/azure

Connect Anvia agents to Azure OpenAI and Azure AI Foundry endpoints. Azure configuration
lives here; request and response mapping is shared with `@anvia/openai`.

## Install

```sh
pnpm add @anvia/azure @anvia/core
```

## Quickstart

```ts
import { Agent } from "@anvia/core";
import { azure } from "@anvia/azure";

const agent = new Agent({
  id: "assistant",
  model: azure(process.env.AZURE_OPENAI_DEPLOYMENT!),
});

const result = await agent.generate({ prompt: "Hello!" });
if (result.type === "response") console.log(result.output);
```

Set `AZURE_OPENAI_ENDPOINT` (or `AZURE_OPENAI_BASE_URL`) and `AZURE_OPENAI_API_KEY`, or use
`createAzureOpenAI({ endpoint, apiKey })` / `createAzureOpenAI({ endpoint, azureADTokenProvider })`
for explicit configuration. `azure(...)` defaults to the Responses API; use `azure.chat(...)` for
Chat Completions. `AzureOpenAIClient` remains available for class-based usage.

`endpoint` is the resource origin, such as `https://example.openai.azure.com`.
Use `baseUrl` instead for a full API URL, including Foundry project endpoints.
`modelId` is your Azure deployment name. `azure(...)` and `createAzureOpenAI()(...)` default to the
Responses API; `AzureOpenAIClient.completionModel()` defaults to Chat Completions.

Supports API keys, Microsoft Entra token providers, injected SDK clients, streaming,
tools, structured output, embeddings, and media models where available on your deployment.

## Learn more

- [Usage and migration guide](https://github.com/anvia-hq/anvia/blob/main/docs/packages/provider-azure.md)
- [Anvia overview](https://github.com/anvia-hq/anvia/blob/main/README.md)

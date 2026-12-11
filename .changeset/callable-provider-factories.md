---
"@anvia/openai": minor
"@anvia/anthropic": minor
"@anvia/gemini": minor
"@anvia/grok": minor
"@anvia/mistral": minor
"@anvia/azure": minor
---

Add callable provider factories (`openai`, `createOpenAI`, `createOpenAICompatible`, `anthropic`,
`createAnthropic`, `createAnthropicVertex`, `gemini`, `createGemini`, `grok`, `createGrok`,
`mistral`, `createMistral`, `azure`, and `createAzureOpenAI`) across all six provider packages while
preserving existing `<Provider>Client` classes and namespace exports.

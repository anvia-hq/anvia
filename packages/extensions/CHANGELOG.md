# @anvia/extensions

## 0.4.0

### Minor Changes

- 846198c: Add the `email()` toolkit (`send_email`, approval-gated by default, with a Resend adapter, a custom `EmailProvider` interface, recipient allowlists, and size limits) and the `webCrawl()` toolkit (`crawl`, `map_site`, `extract` with Firecrawl and Jina adapters, SSRF-checked URLs, page/depth/size limits, and a custom `WebCrawlProvider` interface).
- 26e427c: Add `reasoning()` (`think`, `analyze`, optional vector-store `search_knowledge`) and `userFeedback()` (`ask_user` structured question interaction built on core's question tool) toolkits.
- 65f8cee: Add `sql()` (`@anvia/extensions/tools/sql`) with read-only-by-default `sql_query`, `list_tables`, `describe_table` over an injected driver and an approval-gated `sql_execute`, and `codeInterpreter()` (`@anvia/extensions/tools/code-interpreter`) to run Python/JavaScript in an injected sandbox such as `@anvia/sandbox`.

## 0.3.0

### Minor Changes

- 56366b9: Expand `@anvia/extensions` with `shell`, `git`, `datetime`, `scratchpad`, and `math` toolkits, `serper`/`perplexity`/`firecrawl`/`jina` web-search providers, `withToolTimeout`/`withToolRetry`/`withToolRateLimit`/`withToolSummary` wrappers, `patternGuardrail`/`promptInjectionGuardrail`/`topicGuardrail` guardrails, `sanitizeToolErrors`/`historyWindow` middlewares, and `costHook`/`jsonlHook` lifecycle hooks.

## 0.2.0

### Minor Changes

- 60f6709: Add `Toolkit` support (`createToolkit`, `isToolkit`) to `Agent.tools` and `createToolIndex`, add array composition support to `Agent.lifecycle`, and introduce the `@anvia/extensions` package with standard toolkits (`web-search`, `web-fetch`, `fs`, `http`, `todo`), `withToolCache`, guardrails, middlewares, and lifecycle hooks.

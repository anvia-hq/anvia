# @anvia/extensions

## 0.12.0

### Minor Changes

- 2afbfdc: Keep to-do lists and notes separate for each session. `todo()` and `scratchpad()` kept one list for the whole agent, so users of the same agent could read each other's data. They now keep one for each session, or for each run without a session. To share one list across runs as before, pass a store object as `store`. To separate users in a custom store, pass a function that returns the store for a tool call.

  Tools now receive the run's session as `context.session`, and `context.originRunId`, which stays the same when a run resumes after an approval or question.

### Patch Changes

- 63ed9dc: Fix file, shell, SQL, and retry tools:

  - `grep` runs regular expressions in a worker with a time limit, so a slow pattern cannot freeze the process.
  - `edit_file` edits CRLF files and keeps their line endings, `read_file` reads files over `maxFileBytes` in parts with `offset` and `limit`, and recursive `list_files` no longer fills up with the contents of `.git` and `node_modules`.
  - `run_command` keeps the end of long output as well as the start, and a timeout also stops the processes the command started. On Windows it runs batch files such as `npm`, and shell mode handles quoted arguments.
  - The read-only SQL guard rejects blocked functions written as quoted identifiers, such as `"pg_sleep"(10)`.
  - `withToolRetry` no longer repeats calls that could take effect twice, such as `send_email`, unless you pass `retryOn`.

## 0.11.0

### Minor Changes

- 9ed424a: Add a `searchapi()` provider to `webSearch`, backed by SearchApi's Google engine.

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 0.10.0

### Minor Changes

- fcc4ece: Add a keenable() web search provider beside tavily().

## 0.9.0

### Minor Changes

- 130b483: Upgrade Anvia's generative UI stack with A2UI-inspired capabilities while preserving end-to-end TypeScript/Zod type safety:

  - **@anvia/core**: Add `formatModelOutput` (model-vs-UI payload split), `context.emitData` / `emitUISurface` for live tool surface streaming, RFC 6901 JSON Pointer data bindings (`$path`, `$refToolCallId`), declarative field validation (`evaluateFieldChecks`), streaming partial-JSON extraction (`parsePartialComposedUITree`), expanded `compose_ui` primitives (`metric`, `badge`, `divider`, `tabs`, `list`, `button`, `input`, `select`, `checkbox`) with default worked examples and `requiresResponse` support, mutable UI surfaces (`anvia.ui.surface`), client catalog negotiation (`createUICatalogMetadata`, `filterToolsForUICatalog`), and a bidirectional A2UI v1.0 adapter.
  - **@anvia/client**: Auto-forward agent `data` events through `agentToClientStream`, and add UI surface state reduction (`extractUISurfacesFromMessages`, `extractLiveUISurfaces`, `applyClientStreamEventToSurfaces`), `extractToolOutputsFromMessages`, and catalog metadata helpers.
  - **@anvia/react**: Add `ToolUIErrorBoundary`, overridable `layouts` in `ComposedUITree` / `createComposedUIRenderer`, progressive partial-JSON streaming, interactive form controls with declarative validation, `useToolUIResponse`, chat-wired `useComposedUIRenderer` / `useChatUISurfaces` / `useGenerativeUI` hooks, `HumanInputPrimitive.Responses`, `useUISurfaces`, `UISurfaceRenderer`, and `A2UISurfaceRenderer`.
  - **@anvia/cli**: Add `generative-ui` registry item (`anvia ui add generative-ui`) scaffolding editable Tailwind/shadcn `generativeUILayouts` and `<GenerativeUISurfaces />`.
  - **@anvia/extensions**: Preserve `formatModelOutput` across tool wrappers and add `compose: true` option to the `ui()` toolkit.
  - **@anvia/studio**: Render `compose_ui` tool calls in Playground with Studio layout overrides and support interactive JSON submission for `tool-response` team interactions.

## 0.8.0

### Minor Changes

- 52b34d5: Add Code Mode toolkit (`@anvia/extensions/tools/code-mode`) and optional QuickJS WebAssembly executor (`@anvia/extensions/tools/code-mode/quickjs`) for programmatic MCP and tool orchestration inside an isolated sandbox.

## 0.7.0

### Minor Changes

- a54a110: Add the `arxiv` toolkit (`@anvia/extensions/tools/arxiv`): `arxiv_search` and `arxiv_paper` over the arXiv Atom API, with a targeted Atom feed parser, arXiv-id normalization (bare ids, versions, and URLs), and per-abstract length bounds.
- 0aac9e9: Add the `weather` toolkit (`@anvia/extensions/tools/weather`): `weather_geocode`, `weather_current`, and `weather_forecast` over Open-Meteo with no API key, WMO weather-code descriptions, place-name geocoding, metric and imperial units, and 1–16 day forecasts.
- 2e685f0: Add the `wikipedia` toolkit (`@anvia/extensions/tools/wikipedia`): `wikipedia_search` and `wikipedia_page` over the Wikimedia Action API, with a configurable language edition, bounded article text, HTML-stripped snippets, and plain-text extracts.
- b7aab6a: Add the `youtube` toolkit (`@anvia/extensions/tools/youtube`): `youtube_search`, `youtube_video`, and `youtube_channel_videos` over the YouTube Data API v3, with video-id and channel-reference normalization, ISO 8601 duration parsing, API-key scrubbing, and bounded results. Transcripts and captions are not available: they need OAuth or a proof-of-origin token.

## 0.6.0

### Minor Changes

- 19811d8: Add the `@anvia/extensions/tools/ui` toolkit (`show_chart`, `show_table`) and Studio transcript UI rendering with a Rendered/Raw toggle.

## 0.5.0

### Minor Changes

- af30bef: Add `exaTools({ apiKey, baseUrl? })` at `@anvia/extensions/tools/exa`, a dedicated Exa toolkit with one tool per API endpoint named after docs.exa.ai: Search, Contents, Answer, Find Similar, Monitors, Agent runs, Batches, and the full Websets API (items, searches, enrichments, imports, monitors, webhooks, events), plus opt-in Team Management. The shared `webSearch` `exa()` adapter is unchanged.
- 8a02f7f: Add the `alphaVantage({ apiKey, baseUrl? })` toolkit at `@anvia/extensions/tools/alpha-vantage`: one read-only, pure-`fetch` tool per Alpha Vantage API function with the parameter names from the Alpha Vantage docs. This release covers core stock time series, quotes, symbol search, market status, index data, options, Alpha Intelligence (news sentiment, transcripts, insider/congress/institutional data, analytics), and fundamentals. Alpha Vantage's 200-OK error, rate-limit, and premium notices become errors, the API key is scrubbed from errors, and responses are bounded with `maxPoints`, `maxItems`, `maxRows`, and `maxChars`.
- ab05d6e: Add the `tavilyTools()` toolkit at `@anvia/extensions/tools/tavily`: one tool per Tavily API endpoint (search, extract, crawl, map, research, research task results, streamed research, feedback, usage, logs, and the Enterprise key endpoints) with parameters that follow docs.tavily.com, SSRF-checked URLs, bounded responses, and the API key scrubbed from errors and results. The existing `webSearch` `tavily()` adapter is unchanged.
- 61c94bf: Add the `twelveData({ apiKey, baseUrl? })` toolkit (`@anvia/extensions/tools/twelve-data`): one read-only tool per Twelve Data REST endpoint for reference data, market data, fundamentals, analysis, regulatory data, ETFs, mutual funds, and money market funds, plus one tool per technical indicator, a `batch` tool, and `api_usage`. The `batch` tool honors the toolkit's `include`/`exclude` per sub-request and asks for approval when any sub-request's tool requires it. Pure `fetch` with the key sent in a header and scrubbed from errors, request timeouts, byte and character caps, `maxPoints`/`outputsize` trimming, and clear errors for API error payloads and per-minute credit limits.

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

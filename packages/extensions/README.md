# `@anvia/extensions`

Batteries-included standard toolkits, guardrails, middlewares, and lifecycle hooks for Anvia agents — zero heavy vendor SDK dependencies, tree-shakeable via subpath exports, and safe by default.

## Installation

```sh
pnpm add @anvia/core @anvia/extensions zod
```

## Quickstart

```ts
import { Agent } from "@anvia/core";
import { OpenAIClient } from "@anvia/openai";
import { webSearch, tavily } from "@anvia/extensions/tools/web-search";
import { webFetch } from "@anvia/extensions/tools/web-fetch";
import { filesystem } from "@anvia/extensions/tools/fs";
import { shell } from "@anvia/extensions/tools/shell";
import { withToolSummary } from "@anvia/extensions/tools";
import { piiGuardrail, secretLeakGuardrail } from "@anvia/extensions/guardrails";
import { redactToolOutput, toolOutputLimit } from "@anvia/extensions/middlewares";
import { auditHook, usageHook } from "@anvia/extensions/hooks";

const openai = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY! });

const agent = new Agent({
  id: "research-coder",
  model: openai.completionModel({ modelId: "gpt-4.1" }),
  instructions: "You are a pragmatic research and coding assistant.",
  tools: [
    webSearch({ provider: tavily({ apiKey: process.env.TAVILY_API_KEY! }) }),
    webFetch({ allowedHosts: ["docs.anvia.dev"] }),
    filesystem({ rootDir: "./workspace" }),
    withToolSummary(shell({ rootDir: "./workspace" })),
  ],
  guardrails: [
    piiGuardrail({ boundary: "both", action: "redact" }),
    secretLeakGuardrail({ boundary: "output", action: "block" }),
  ],
  middlewares: [redactToolOutput(), toolOutputLimit({ maxChars: 16_000 })],
  lifecycle: [
    usageHook({ onReport: (report) => console.log(report) }),
    auditHook({ onEvent: (event) => console.log(event) }),
  ],
});
```

## Subpaths

### Tools (`@anvia/extensions/tools/*`)

Every toolkit accepts `@anvia/core`'s `ToolkitOptions` (`include`, `exclude`, `prefix`, `requiresApproval`, `timeoutMs`, `instructions`) and plugs directly into `Agent({ tools: [...] })`.

- `@anvia/extensions/tools/web-search` — `webSearch({ provider })` with pure-`fetch` adapters for `tavily`, `exa`, `brave`, `searxng`, `serper`, `searchapi`, `perplexity`, `firecrawl`, and `jina` (plus custom `WebSearchProvider`).
- `@anvia/extensions/tools/tavily` — `tavilyTools({ apiKey, baseUrl? })`: Tavily's own API, one tool per endpoint, named and parameterized after [docs.tavily.com](https://docs.tavily.com) (snake_case parameters, same bounds and enums, raw response shapes). Pure `fetch`, no Tavily SDK. Tools: `tavily_search`, `tavily_extract`, `tavily_crawl`, `tavily_map`, `tavily_research` (create task), `tavily_research_get` (status and result by `request_id`), `tavily_research_stream` (`stream: true`, folded into one result), `tavily_feedback`, `tavily_usage`, `tavily_logs`, plus the Enterprise key API: `tavily_generate_keys`, `tavily_deactivate_keys` (both approval-gated by default), `tavily_key_info`, and `tavily_org_usage`. `extract`, `crawl`, and `map` URLs go through the same SSRF policy as `web_fetch` (`allowedHosts`, `blockedHosts`, `allowedOrigins`, private-address blocking); URLs Tavily returns are filtered by the static policy. The API key is sent only in the `Authorization` header, scrubbed from errors and results, and `tavily_deactivate_keys` only accepts a `request_id`, so it can never deactivate the configured key. `tavily_generate_keys` returns the newly minted keys in its result (so they reach model context and traces); it is approval-gated by default, and you can exclude it with `exclude`. Limits: `maxCharsPerResult`, `maxTotalChars`, `maxLimit` (crawl/map `limit`), `maxOutputChars`, `maxResponseBytes`, per-endpoint request timeouts (`timeoutMs` overrides them), optional `projectId`/`sessionId`/`humanId` tracking headers, and `baseUrl`/`enterpriseBaseUrl` overrides. This is separate from the shared-interface `tavily()` adapter in `web-search`, which stays available for provider-swappable search.
- `@anvia/extensions/tools/arxiv` — `arxiv({ baseUrl? })` over the arXiv Atom API: `arxiv_search({ query, maxResults?, sortBy?, start? })` takes arXiv search syntax (`all:"graph neural networks"`, `ti:`, `au:`, `cat:`) and returns title, authors, abstract, categories, dates, and abs/pdf links; `arxiv_paper({ id })` reads one paper by bare id, versioned id, old-style id, or `arxiv.org` URL. Pure `fetch`, no key. The feed is read by a targeted Atom parser (entities, CDATA, `arxiv:` elements, primary category, journal ref, DOI) that rejects a non-Atom body instead of returning empty results; ids are validated so the model cannot send an arbitrary path; abstracts are bounded by `maxAbstractChars`, and calls by `maxResults`/`maxResultsLimit`, `maxBytes`, and `timeoutMs`. arXiv asks for at most one request every three seconds, which the toolkit instructions state.
- `@anvia/extensions/tools/web-crawl` — `webCrawl({ provider })` with `crawl`, `map_site`, and `extract` (structured extraction by prompt and/or JSON Schema). Pure-`fetch` adapters: `firecrawlCrawl` (all three tools) and `jinaCrawl` (`crawl` only, same-origin breadth-first via Jina Reader). Tools appear only when the provider implements them, so a custom `WebCrawlProvider` can implement any subset. Start/extract URLs go through the same SSRF checks as `web_fetch` (`allowedHosts`, `blockedHosts`, `allowedOrigins`, private-address blocking); URLs returned by the provider are filtered by the static policy. Limits: `maxPages`/`maxPagesLimit`, `maxDepth`/`maxDepthLimit`, `mapLimit`, `maxExtractUrls`, `maxCharsPerPage`, `maxTotalChars`, and bounded provider responses.
- `@anvia/extensions/tools/youtube` — `youtube({ apiKey, baseUrl? })` over the YouTube Data API v3: `youtube_search({ query, maxResults?, order?, channelId? })` (search.list, videos only), `youtube_video({ video })` (videos.list with snippet, statistics, and contentDetails: title, description, tags, ISO 8601 duration plus `durationSeconds`, definition, caption availability, and view/like/comment counts), and `youtube_channel_videos({ channel, maxResults? })` (channels.list for the uploads playlist, then playlistItems.list). `youtube_video` and `youtube_channel_videos` accept a bare id or a URL: 11-character video ids, youtube.com `watch`/`shorts`/`embed`/`live` links, `youtu.be`, channel ids (`UC…`), `@handles`, and youtube.com channel URLs. Pure `fetch`, no Google SDK; a YouTube Data API key is required. The key travels only in the `key` query parameter, is scrubbed from every error, and never appears in results; Google error payloads become thrown errors with the message and the first `reason` (`quotaExceeded`, `keyInvalid`, …). Results are bounded by `maxResults`/`maxResultsLimit` (default 5, at most 50, the API page size) and descriptions by `maxChars`; `maxBytes`, `timeoutMs`, `baseUrl`, and `fetch` are configurable. Transcripts and captions are deliberately not included: the public `timedtext` endpoint needs a proof-of-origin token and `captions.download` requires owner OAuth, and this toolkit does not scrape.
- `@anvia/extensions/tools/email` — `email({ provider, from })` (`send_email`) with `requiresApproval: true` by default. Ships a pure-`fetch` `resend()` adapter; SES, SMTP, SendGrid, etc. are implemented as a custom `EmailProvider` (`send(request)`) so the package stays dependency-free. The sender is fixed by config; the model can't set it. Restrict recipients with `allowedRecipients` / `allowedDomains` (`example.com` or `*.example.com`), and cap `maxRecipients`, `maxSubjectChars`, `maxBodyBytes`. Subjects with line breaks are rejected, provider errors have the API key scrubbed, and the tool result never echoes the body.
- `@anvia/extensions/tools/web-fetch` — `webFetch()` with SSRF private-IP/redirect protection, HTML-to-text conversion, and byte/char limits.
- `@anvia/extensions/tools/exa` — `exaTools({ apiKey, baseUrl? })`, Exa's own API with one tool per endpoint, named and parameterised after [docs.exa.ai](https://docs.exa.ai) (the shared `webSearch` `exa()` adapter is unchanged). Pure `fetch`, no Exa SDK.
  - Search: `search` (all search types, `category`, domain/date filters, `userLocation`, `outputSchema`, and the `contents` options `text`, `highlights`, `summary`, `extras`, `maxAgeHours`), `get_contents`, `answer`, `find_similar` (deprecated by Exa, still offered).
  - Monitors (`/monitors`): `create_monitor`, `list_monitors`, `get_monitor`, `update_monitor`, `delete_monitor`, `trigger_monitor`, `batch_monitors`, `list_monitor_runs`, `get_monitor_run`.
  - Agent runs (`/agent/runs`, poll with `get_agent_run`): `create_agent_run`, `list_agent_runs`, `get_agent_run`, `cancel_agent_run`, `stop_agent_run`, `delete_agent_run`, `list_agent_run_events`. Batches: `create_batch`, `list_batches`, `get_batch`, `cancel_batch`, `delete_batch`.
  - Websets (`/websets/v0`): webset, item, search, enrichment, import, monitor, webhook, event, and team tools (`create_webset`, `list_webset_items`, `create_webset_search`, `create_webset_enrichment`, `create_import`, `create_websets_monitor`, `create_webhook`, `list_events`, `get_team_info`, and the rest of the get/list/update/delete/cancel set).
  - Team Management (API keys, usage, credits) is opt-in with `teamManagement: { onSecret }`. Keys created or rotated by the model are delivered only to `onSecret`; secrets never appear in tool results, and `create_api_key`/`rotate_api_key` are not registered without it. Likewise the one-time signing secrets of webhooks and monitors created by the model go only to `onWebhookSecret` (discarded when unset), never into a tool result.
  - Exa's retired Research API (`/research`, HTTP 410) and the deprecated `/context` endpoint are not included. Streaming (SSE) responses are not supported; Exa's `stream` option is not exposed.
  - `get_contents` URLs and `ids` (Exa document ids are page URLs, so every id is checked as a URL, `https://` assumed when scheme-less), `find_similar` URLs, and webhook targets, go through the same SSRF checks as `web_fetch` (`allowedHosts`, `blockedHosts`, `allowedOrigins`, private-address blocking). Destructive and data-egress tools (`delete_*`, `create_monitor`, `create_webhook`, `batch_monitors`, key management) require approval by default; override with `requiresApproval`. The API key is sent as `x-api-key` and scrubbed from errors and results. Responses are bounded by `maxBytes`, `maxFieldChars`, and `maxChars`, and calls time out after `timeoutMs` (default 60s). `baseUrl` overrides `https://api.exa.ai` (for proxies and tests).
- `@anvia/extensions/tools/fs` — `filesystem({ rootDir })` with `read_file`, `list_files`, `grep`, `write_file`, `edit_file`, `delete_file` (`delete_file` requires approval by default), `readOnly` mode, and `realpath` root containment. `read_file` reads files over `maxFileBytes` in parts with `offset` and `limit`, `list_files` and `grep` skip the contents of `.git` and `node_modules`, and a `grep` regular expression may spend at most 5 seconds matching.
- `@anvia/extensions/tools/shell` — `shell({ rootDir })` (`run_command`) for local workspace execution with `requiresApproval: true` by default, `execFile` (default, no shell interpolation) or `shell` mode, minimal sanitized `env`, `allowedCommands`/`deniedCommands`, timeout + process-tree cleanup (on Windows, background processes left by a command that already exited keep running), and output caps that keep the start and the end. On Windows, `execFile` mode also runs batch files such as `npm`, but rejects arguments with double quotes, percent signs, or line breaks for them. For untrusted code or prompts, use `@anvia/sandbox` instead.
- `@anvia/extensions/tools/git` — `git({ rootDir })` with read-only repo inspection (`git_status`, `git_diff`, `git_log`, `git_show`, `git_branch`) by default, plus opt-in `git_stage` and approval-gated `git_commit` when `readOnly: false`.
- `@anvia/extensions/tools/http` — `httpClient({ baseUrl | allowedHosts })` with fail-closed host allowlists, SSRF protection, and protected config-level auth headers.
- `@anvia/extensions/tools/sql` — `sql({ driver })` (`list_tables`, `describe_table`, `sql_query`) over an injected `SqlDriver` (no database SDK dependency). Read-only by default: statements are tokenized (strings, quoted identifiers, and comments are masked) and must be a single `SELECT`/`WITH`/`VALUES`/`SHOW`/`DESCRIBE`/`EXPLAIN` with no write keywords; the driver also receives `readOnly: true`. `readOnly: false` adds the approval-gated `sql_execute`. Row (`maxRows`), character (`maxChars`, `maxCellChars`), and `timeoutMs` limits apply. The guard is defense in depth: also connect with a read-only database role.
- `@anvia/extensions/tools/twelve-data` — `twelveData({ apiKey, baseUrl? })`: read-only market data with one tool per Twelve Data REST endpoint, named after the endpoint path (`time_series`, `quote`, `price`, `eod`, `exchange_rate`, `income_statement`, `balance_sheet_consolidated`, `etfs_world_composition`, `mutual_funds_list`, `sanctions`, ...) and taking the documented parameters. Covers reference data (symbol catalogs, exchanges, market state, symbol search), core market data, fundamentals, analyst estimates and ratings, regulatory data (insider, institutional, and fund holders, EDGAR filings, sanctions), ETFs, mutual funds, and money market funds, plus one tool per technical indicator (`sma`, `rsi`, `macd`, `bbands`, ... 102 in all, named after the endpoint), a `batch` tool for up to 20 GET requests in one call (it honors the toolkit's `include`/`exclude` per sub-request and asks for approval when any sub-request's tool requires it), and `api_usage` for the credits used this minute. Pure `fetch`, no SDK. The key goes in the `Authorization` header and is scrubbed from errors and results. API error payloads (`status: "error"` with `code` and `message`) become tool errors; `429` credit limits say how long to wait. Responses are bounded: `maxPoints` (per call, capped by `maxPointsLimit`), `maxChars`, `maxResponseBytes`, and `timeoutMs`; cut lists are reported under `truncated`, and symbol catalogs request at most `maxPoints` records. `format=CSV` and WebSocket streaming are not supported.
- `@anvia/extensions/tools/code-interpreter` — `codeInterpreter({ sandbox })` (`run_code`) runs Python/JavaScript (configurable `languages`) in an injected `CodeSandbox`. `@anvia/sandbox`'s `sandbox.runtime` satisfies it structurally, so extensions takes no Docker dependency: `codeInterpreter({ sandbox: dockerSandbox.runtime })`. Returns stdout/stderr/exit code with timeout and output caps. Never pass a host-executing implementation.
- `@anvia/extensions/tools/code-mode` — `codeMode({ executor, servers?, tools? })` exposes MCP servers (`mcp.<server>.<tool>(args)`) and regular tools/toolkits (`tools.<name>(args)`) to a single `execute_code` tool (plus deferred `search_tools` in `"search"` or `"auto"` mode above `inlineThreshold`) with auto-generated TypeScript declarations, MCP JSON result unpacking, fail-closed `approvalPolicy` (`"reject"` default, or `"exclude"` / `"require_execution_approval"`), `maxToolCalls`, `timeoutMs`, `maxCodeChars`, `maxOutputChars`, `maxLogs`, and `onToolCall` telemetry. Zero runtime dependencies behind the structural `CodeModeExecutor` interface.
- `@anvia/extensions/tools/code-mode/quickjs` — `quickJsExecutor({ memoryLimitBytes?, maxStackSizeBytes?, isolatePerExecution? })` provides an isolated QuickJS WebAssembly `CodeModeExecutor` via the optional peer dependency `quickjs-emscripten` (install `pnpm add quickjs-emscripten`), supporting async `Promise.all` host tool calls with hard memory, stack, timeout, and `AbortSignal` limits and no direct filesystem or network access.
- `@anvia/extensions/tools/alpha-vantage` — `alphaVantage({ apiKey, baseUrl? })` mirrors the [Alpha Vantage documentation](https://www.alphavantage.co/documentation/): one read-only tool per API `function`, named after it in lowercase (`time_series_daily`, `global_quote`, `news_sentiment`, `overview`, `income_statement`, `earnings_calendar`, …) and taking the documented parameter names (`symbol`, `interval`, `outputsize: "compact" | "full"`, `extended_hours`, `time_from`, `RANGE`, …). Covers core stock time series, quotes, symbol search, market status, index data, options (realtime and historical), Alpha Intelligence (news sentiment, transcripts, top gainers/losers, insider transactions, congress trades, institutional holdings, fixed/sliding-window analytics), fundamentals (overview, ETF profile, dividends, splits, statements, earnings, estimates, listing status, earnings and IPO calendars), FX and crypto, commodities and precious metals, US economic indicators, and technical indicators. Pure `fetch`, no vendor SDK. Tools always request JSON; the CSV-only endpoints (`listing_status`, `earnings_calendar`, `ipo_calendar`) return `{ columns, rows }`. Alpha Vantage reports errors, rate limits, and premium-only access as HTTP 200 JSON (`Error Message`, `Note`, `Information`); these become thrown errors. The API key is scrubbed from every error and never appears in results. Responses are bounded: trim with `maxPoints` (time series, newest first), `maxItems` (lists), or `maxRows` (CSV tables) — a `trimmed` field reports what was dropped — and `maxChars` (default 24_000) caps what any call returns (`truncated: true`). `timeoutMs`, `maxBytes`, `baseUrl`, and `fetch` are configurable.
- `@anvia/extensions/tools/todo` — `todo()` (`todo_read`, `todo_write`) for structured multi-step task tracking.
- `@anvia/extensions/tools/scratchpad` — `scratchpad()` (`note_get`, `note_set`, `note_delete`, `note_list`) backed by `InMemoryScratchpadStore` or a custom `ScratchpadStore`.
- `@anvia/extensions/tools/reasoning` — `reasoning()` (`think`, `analyze`) lets the model record planning and analysis notes during the tool loop (Agno `ReasoningTools` equivalent). Pass `knowledge: { store, model }` (core vector-store contract) to also expose `search_knowledge`.
- `@anvia/extensions/tools/user-feedback` — `userFeedback()` (`ask_user`) pauses the run with a structured `tool-question` interaction (predefined choices, optional free text) built on core's question tool; resume with the user's answers. Works with `@anvia/durable` persisted interactions.
- `@anvia/extensions/tools/datetime` — `datetime()` (`current_time`, `convert_timezone`, `date_math`) with IANA timezone support.
- `@anvia/extensions/tools/math` — `math()` (`calculate`) with a safe recursive-descent parser (no `eval`).
- `@anvia/extensions/tools/weather` — `weather({ units?, days?, baseUrl?, geocodingBaseUrl? })` over [Open-Meteo](https://open-meteo.com/), no API key: `weather_geocode({ name, count?, language? })` turns a place name into coordinates, country, region, time zone, and population (for disambiguating two Springfields); `weather_current({ location? | latitude+longitude, units? })` reads temperature, feels-like, humidity, precipitation, cloud cover, pressure, wind speed/direction/gusts, and day/night; `weather_forecast({ location? | latitude+longitude, days?, units? })` returns 1–16 days of highs and lows, precipitation sum and probability, max wind, and sunrise/sunset. WMO weather codes are mapped to short descriptions (`61` → `"Slight rain"`), so the model never sees a bare number; when `location` is given it is resolved through Open-Meteo geocoding and returned next to the reading, and passing both a name and coordinates (or neither) is rejected. `units: "imperial"` switches to °F, mph, and inches; requests use `timezone=auto` and report the local time zone. Pure `fetch`, no SDK; responses are bounded by `maxBytes`, place names by `maxChars`, calls by `timeoutMs`, and `baseUrl`/`geocodingBaseUrl`/`fetch` are configurable. Attributing Open-Meteo is required when you present the data, which the toolkit instructions state.
- `@anvia/extensions/tools/wikipedia` — `wikipedia({ language?, baseUrl? })` over the Wikimedia Action API: `wikipedia_search` (matching titles with a plain-text snippet, page id, word count, timestamp, and URL) and `wikipedia_page` (plain-text extract of one article, lead section only with `intro: true`). Pure `fetch`, no key. A `User-Agent` identifies the client as the Wikimedia API asks, snippets and extracts are HTML-stripped and entity-decoded, the language edition (`en`, `id`, `de`, …) sets both the API host and article URLs, and calls are bounded by `maxResults`/`maxResultsLimit`, `maxChars`, `maxBytes`, and `timeoutMs`. A missing, invalid, or special page, a title containing `|` (which the API would read as several titles), and a page with no plain-text extract all throw instead of returning empty text, so the model never mistakes an unreadable page for an empty article.
- `@anvia/extensions/tools` — barrel export plus composable tool/toolkit wrappers:
  - `withToolCache(toolOrToolkit, { ttlMs, maxEntries })`
  - `withToolTimeout(toolOrToolkit, { timeoutMs })`
  - `withToolRetry(toolOrToolkit, { maxAttempts, backoffMs, retryOn })` — by default it does not repeat calls that could take effect twice: tools that require approval, `send_email`, `run_command`, `sql_execute`, `git_commit`, and `http_request` with `POST` or `PATCH`. Pass `retryOn` to decide yourself.
  - `withToolRateLimit(toolOrToolkit, { maxCalls, windowMs })`
  - `withToolSummary(toolOrToolkit, { field, description, required, onSummary })` — injects an LLM-generated human-readable label parameter into tool schemas for UIs/approval dialogs and strips it before invoking the inner tool.

### Guardrails (`@anvia/extensions/guardrails`)

- `piiGuardrail()` — detect, redact, or block PII (`email`, `creditCard`, `phone`, `ipv4`).
- `secretLeakGuardrail()` — block or redact leaked API keys, tokens, JWTs, and private keys.
- `patternGuardrail({ patterns })` — custom regex block or redact guardrail.
- `promptInjectionGuardrail()` — heuristic prompt-injection screening with optional second-stage `CompletionModel` judge.
- `topicGuardrail({ allowedTopics, blockedTopics, model? })` — keyword/regex or LLM-judged topic boundaries.
- `lengthGuardrail({ maxChars })` — block or truncate oversized inputs/outputs.
- `llmGuardrail({ model, policy })` — LLM-based policy classifier using any `CompletionModel`.

### Middlewares (`@anvia/extensions/middlewares`)

- `toolOutputLimit({ maxChars })` — cap oversized tool outputs (plain text or structured parts).
- `redactToolOutput()` — redact sensitive patterns from tool results before returning to the model.
- `redactCompletionRequest()` — redact outbound instructions, history, and documents.
- `sanitizeToolErrors()` — strip stack traces and absolute paths from tool error outputs sent back to the model.
- `historyWindow({ maxMessages?, maxChars? })` — trim older `chatHistory` turns while preserving leading system messages and keeping tool-call/tool-result groups intact.

### Lifecycle Hooks (`@anvia/extensions/hooks`)

- `usageHook({ onReport })` — per-run steps, tool calls, failures, duration, and token totals.
- `costHook({ pricing, onCost, budget?, onBudgetExceeded? })` (and `calculateUsageCost`) — token-aware run cost calculation (accounting for cached/cache-creation subsets of `inputTokens`) and optional budget alerts.
- `auditHook({ onEvent })` — normalized, timestamped audit records across lifecycle events.
- `jsonlHook({ filePath | write })` — append-only NDJSON lifecycle event logger with optional redaction.
- `consoleHook()` — readable developer lifecycle logger.

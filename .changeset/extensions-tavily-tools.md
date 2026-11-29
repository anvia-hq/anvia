---
"@anvia/extensions": minor
---

Add the `tavilyTools()` toolkit at `@anvia/extensions/tools/tavily`: one tool per Tavily API endpoint (search, extract, crawl, map, research, research task results, streamed research, feedback, usage, logs, and the Enterprise key endpoints) with parameters that follow docs.tavily.com, SSRF-checked URLs, bounded responses, and the API key scrubbed from errors and results. The existing `webSearch` `tavily()` adapter is unchanged.

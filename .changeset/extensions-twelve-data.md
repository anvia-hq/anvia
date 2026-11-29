---
"@anvia/extensions": minor
---

Add the `twelveData({ apiKey, baseUrl? })` toolkit (`@anvia/extensions/tools/twelve-data`): one read-only tool per Twelve Data REST endpoint for reference data, market data, fundamentals, analysis, regulatory data, ETFs, mutual funds, and money market funds. Pure `fetch` with the key sent in a header and scrubbed from errors, request timeouts, byte and character caps, `maxPoints`/`outputsize` trimming, and clear errors for API error payloads and per-minute credit limits.

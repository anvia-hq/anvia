---
"@anvia/extensions": minor
---

Add the `alphaVantage({ apiKey, baseUrl? })` toolkit at `@anvia/extensions/tools/alpha-vantage`: one read-only, pure-`fetch` tool per Alpha Vantage API function with the parameter names from the Alpha Vantage docs. This release covers core stock time series, quotes, symbol search, market status, index data, options, Alpha Intelligence (news sentiment, transcripts, insider/congress/institutional data, analytics), and fundamentals. Alpha Vantage's 200-OK error, rate-limit, and premium notices become errors, the API key is scrubbed from errors, and responses are bounded with `maxPoints`, `maxItems`, `maxRows`, and `maxChars`.

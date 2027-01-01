# RAG Search Tool

Prefer the configured index handle. This keeps hybrid retrieval and graph
search defaults in effect. For retrieval on every turn, attach
`search.asContext()` to the agent's context.

```ts
import { Agent } from "@anvia/core/agent";

const searchRunbooks = search.asTool({
  name: "search_runbooks",
  description: "Search incident runbooks for relevant operational guidance.",
  topK: 2,
});

const agent = new Agent({
  id: "agent",
  model: agentModel,
  instructions: "Use the runbook search tool before answering incident questions.",
  maxTurns: 2,
  tools: [searchRunbooks],
});
```

For graph handles use `search: { topK: 2 }` inside `asTool()` in place of
the vector tool's top-level `topK`. Use `format: formatGraphContext` from
`@anvia/graph` for concise text. When managing a store directly, use
`createVectorSearchTool` from `@anvia/core/vector-store` with the matching
`model` or hybrid `models` and `store`.

## Rules

- The tool `description` is routing text: say when to call it, not how vectors
  work. It is optional (a generic default exists), but always set it — the
  default cannot route when several corpora exist. One tool per corpus with a
  distinct description beats one generic `search_docs` tool.
- Keep `topK` small (2–5). The agent reads what the tool returns — large `topK`
  burns context and degrades answers.
- Instruct the agent to call search _before_ answering, and to cite `source`
  metadata from the results. Retrieval without citation requirements produces
  confident paraphrases of nothing.
- For static context that always applies (system rules, tiny glossaries), use
  `Agent.context` (`Document` / `VectorContext`) instead of a tool — tools are
  for corpora too large to fit the prompt.
- Close vector clients (`vectorClient.close()`) when the process ends;
  in-memory stores need no lifecycle.

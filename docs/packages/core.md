# @anvia/core guide

[Package overview](../../packages/core/README.md)

Small, explicit, embeddable runtime contracts for Anvia agents, tools, structured extraction, pipelines, streaming, RAG, MCP, skills, and observability.

This package is provider-neutral. Pair it with a provider adapter such as `@anvia/openai`, `@anvia/anthropic`, or `@anvia/gemini` to create runnable model objects, then pass those objects into agents, extractors, pipelines, or direct completion helpers.

## Design Philosophy

`@anvia/core` owns the model/tool loop and the runtime contracts around it. Your application owns provider client construction, credentials, product data access, permissions, storage, deployment, observability backends, and response shape.

The package is dependency-injection oriented: create provider models, typed tools, memory stores, vector indexes, observers, and services in application code, then pass the relevant objects into agents, prompt requests, runners, or adapters. Core receives those objects and coordinates the run without taking over product architecture.

## Installation

Install the stable package. Anvia packages version independently; use compatible versions of Core
and its adapters.

```sh
pnpm add @anvia/core
```

### Bun

Bun 1.3.14 or newer is tested and supported. Install Core on the same
release channel as the rest of your Anvia packages:

```sh
bun add @anvia/core
```

See the repository's [package release policy](../releases/v1.md) for channel and support
details.

In this monorepo, the package is available through the workspace:

```sh
bun --filter @anvia/core build
```

## Usage

```ts
import { z } from "zod";
import { Agent, createTool } from "@anvia/core";
import { OpenAIClient } from "@anvia/openai";

const client = new OpenAIClient({
  apiKey,
});

const model = client.completionModel({ modelId: "gpt-5", api: "responses" });

const lookupOrder = createTool({
  name: "lookup_order",
  description: "Look up an order by id.",
  inputSchema: z.object({ orderId: z.string() }),
  handler: async ({ orderId }) => ({ orderId, status: "processing" }),
});

const agent = new Agent({
  id: "support",
  model,
  instructions: "Help customers with order questions.",
  maxTurns: 4,
  tools: [lookupOrder],
});

const result = await agent.generate({ prompt: "What is happening with order A123?" });
if (result.type === "response") console.log(result.output);
```

`createTool` takes its implementation as `handler`. The older `execute` option has the same
signature and still works, but it is deprecated and will be removed in the next major release.
Migrating is a rename. Setting both, or neither, throws a `TypeError`.

## Typed decisions

Use `@anvia/core/decision` for choice, multiple labels, rubric scores, and boolean probabilities.
Create a `DecisionModel` through an adapter such as `@anvia/jev` or `@anvia/openai`, then call
`decide()` or `decideBatch()` directly. See the [decision guide](./decision.md) for the public API, validation,
capabilities, retries, and cancellation.

## Agent teams

`AgentTeam` coordinates ordinary `Agent` definitions and gives each spawned instance its own
conversation and inbox. The coordinator chooses when to spawn members and can create multiple
instances of the same definition. Tools keep the usual `tools: []` shape; members receive only their
own configured tools and the runtime's communication tools.

```ts
import { Agent, AgentTeam } from "@anvia/core/agent";

// model, readFileTool, and searchTool are application-owned objects.
const researcher = new Agent({
  id: "researcher",
  model,
  description: "Research a specific question and report evidence.",
  instructions: "Ask your parent for clarification when needed.",
  tools: [readFileTool, searchTool],
});

const reviewer = new Agent({
  id: "reviewer",
  model,
  description: "Review findings for errors and unsupported claims.",
  tools: [readFileTool],
});

const team = new AgentTeam({
  id: "research-team",
  model,
  instructions: [
    "Delegate research to researcher instances.",
    "Send their findings to a reviewer and incorporate its feedback.",
    "Answer the user after the work is complete.",
  ].join("\n"),
  members: [researcher, reviewer],
  limits: {
    maxDepth: 3,
    maxConcurrentAgents: 4,
    maxAgentInstances: 12,
    maxTotalTurns: 100,
    maxBufferedEvents: 1024,
  },
});

const result = await team.generate({ prompt: "Investigate the proposed architecture." });
if (result.type === "response") console.log(result.output);
console.log(result.teamRunId, result.usage, result.members);
```

The coordinator supports normal Agent configuration, including `outputSchema`, context, tools,
guardrails, middleware, and lifecycle callbacks. Its schema determines the team's output type.
Each member preserves its own configuration. Run-level options apply to the coordinator; the
abort signal, interaction resolver, and team limits apply to the whole execution.

The runtime adds these model-callable tools:

| Tool                | Available to                      | Input                         |
| ------------------- | --------------------------------- | ----------------------------- |
| `spawn_<member.id>` | Coordinator and permitted parents | `{ prompt, name? }`           |
| `send_message`      | All instances                     | `{ to, content, replyTo? }`   |
| `wait_for_agent`    | All instances                     | `{ instanceId?, timeoutMs? }` |
| `list_agents`       | All instances                     | `{}`                          |
| `cancel_agent`      | Instances with spawn permissions  | `{ instanceId, reason? }`     |

Spawning returns an `instanceId` immediately. A definition's `agentId` stays the same across its
instances; each assignment or resumed interaction has a distinct `runId`. Member IDs must contain
1–58 letters, digits, underscores, or hyphens so generated tool names are valid. Configured tools
must not use reserved coordination names.

Routing is between a parent and its children by default. A member can use `to: "parent"`;
parents address children by instance ID. Enable sibling communication and recursive spawning
with explicit permissions:

```ts
const team = new AgentTeam({
  id: "research-team",
  model,
  members: [researcher, reviewer],
  communication: { siblings: true },
  spawning: [{ from: researcher, to: [researcher, reviewer] }],
  limits: { maxDepth: 3, maxConcurrentAgents: 4, maxAgentInstances: 12, maxTotalTurns: 100 },
});
```

`members` is the definition catalog available to the coordinator. A spawn rule allows every
instance of `from` to create only the definitions in `to`, using their generated spawn tools.
Use the same Agent objects registered in `members`; duplicate rules or targets are rejected.
Rules and communication options are snapshotted at construction. Without rules, only the
coordinator can spawn. A self-reference enables recursion; each child has its own conversation
and its definition's tools, without inheriting the parent's tools.

With `communication.siblings: true`, instances sharing the same parent instance can discover,
message, and wait for one another. Cousins and other branches remain inaccessible. `list_agents`
includes self, parent, direct children, and enabled siblings, with `parentInstanceId` and `depth`.
Sibling access does not grant cancellation or approval authority. Only a parent can cancel its
direct child; cancellation also stops that child's entire subtree, including idle descendants.

`send_message` returns a queued receipt, not a reply. Messages arrive at safe turn/tool boundaries,
are explicitly attributed to their sender, and cannot satisfy a tool approval. Sending to an idle
member starts a follow-up run with its retained conversation. Failed or cancelled members cannot
receive follow-ups. Each inbox accepts at most 128 pending inputs.

`wait_for_agent` wakes on a relevant message, outcome, cancellation, or timeout (default 30 seconds,
maximum 5 minutes). Waiting agents and agents awaiting application input release their concurrency
slot. Every parent waits automatically for its own children before finalizing and receives their
outcomes as attributed messages. A member failure is reported to its immediate parent; failure or
blocking cancels its descendants. A coordinator error or team cancellation rejects the execution.
Guardrail blocking remains a `blocked` outcome. The final `members` array includes all descendants,
with `parentInstanceId` and `depth` to reconstruct the tree.

The limits in the first example are the defaults. `maxDepth` is a positive integer; the coordinator
is depth 0 and direct children are depth 1. Concurrent and total instance limits include the coordinator.
The instance limit counts all instances created during this execution, including completed or
cancelled ones. The turn budget covers all instances and follow-ups; provider retries remain
governed by normal retry settings. Reaching the turn budget fails the team. Reaching the instance
or depth limit rejects the spawn tool call so the parent can use existing members. All budgets are
shared across the whole tree; spawning does not reset them. Tools within one
instance execute sequentially; different instances can execute concurrently.

### Team streaming and steering

```ts
const stream = team.stream({ prompt: "Investigate the proposed architecture." });

// Call from the application's user-input handler while the team is running:
// stream.steer({ prompt: "Also consider deployment complexity." });
// stream.cancel("User cancelled.");

for await (const event of stream.events) {
  if (event.type === "agent_event" && event.event.type === "text_delta") {
    console.log(event.instanceId, event.event.delta);
  }
}
const outcome = await stream.result;
```

`events` is an attributed union of agent events, member state changes, queued/delivered messages,
interactions, and the terminal team outcome. New members emit `agent_queued` before acquiring a
concurrency slot. `textStream` yields coordinator text only, including
provisional turns before its final answer. `text` resolves to the final text. Choose one event or text
consumer; final promises can be read alongside it. Reading only a final promise consumes the run
without buffering unused events. Non-streaming models also work and emit complete response text
instead of provider deltas. Closing the event iterator cancels unfinished work.

Streaming buffers at most `limits.maxBufferedEvents` unread events (default 1,024). If a consumer
falls behind and fills that buffer, the team cancels its running work, discards unread events, and
rejects both the iterator and final promises with `AgentTeamLimitError` whose `limit` is
`"maxBufferedEvents"`. This bounds queued event count, not the byte size of individual events.
Increase the limit when your application needs to tolerate longer pauses between reads.
Result-only consumption does not buffer events and is unaffected by this limit.

### Team approvals and questions

Only the application resolves interactions. A coordinator or reviewer cannot approve another
member's protected tool through a message. Existing tool `requiresApproval` and question tools use
the same interaction contracts as `Agent`:

```ts
import type { AgentTeamInteraction } from "@anvia/core/agent";
import type { AgentInteractionResponse } from "@anvia/core/agent/interactions";

// Implement this with your application's authenticated approval/question UI.
declare function askUser(request: AgentTeamInteraction): Promise<AgentInteractionResponse>;

const result = await team.generate({
  prompt: "Investigate and propose changes.",
  resolveInteraction: (request) => askUser(request),
});
```

The resolver receives `teamRunId`, `instanceId`, `runId`, the interaction request, and an abort
signal. A missing, throwing, or invalid resolver fails the team with `AgentTeamInteractionError`
before the protected action executes. Approval denial follows the ordinary Agent behavior: the
tool is skipped and its member can continue. Other members may continue while an interaction is
pending. The application must decide who may approve; agent-generated content is not authorization.

Teams currently live in one process for one execution. Each `generate` or `stream` call creates
fresh instances. Pass `messages` instead of `prompt` to supply coordinator history. Member
conversations are retained only within that execution; team session persistence and durable
checkpoint/resume are not provided. Cancellation signals reach running models, tools, and
resolvers; work owned by the application must honor its signal to stop external activity.
Studio provides a team playground with member activity, messages, and approval/question controls.

## Direct Completions

Use `generateCompletion` for one provider call without Agent turns, memory, or local tool
execution. The model and input are part of one options object:

```ts
import { generateCompletion } from "@anvia/core";
import { OpenAIClient } from "@anvia/openai";

const model = new OpenAIClient({ apiKey }).completionModel({ modelId: "gpt-5", api: "responses" });

const result = await generateCompletion({
  model,
  prompt: "Summarize Anvia in one sentence.",
  instructions: "Answer clearly and concisely.",
});

console.log(result.output); // string
```

Use `messages` when the application already owns the transcript. Exactly one of `prompt` or
`messages` is required:

```ts
import { generateCompletion, type Message } from "@anvia/core";

const result = await generateCompletion({
  model,
  messages: [
    { role: "system", content: "You are concise." },
    { role: "user", content: "Explain Anvia." },
  ] satisfies readonly Message[],
  maxTokens: 300,
  providerOptions: {
    reasoning: { effort: "low" },
  },
});
```

Messages are plain, readonly `{ role, content }` objects. Use structural literals with
`satisfies Message` or `satisfies readonly Message[]`; there is no message factory namespace.
Multimodal user content uses `text`, `image`, and `file` parts, while assistant tool calls use
`{ type: "tool-call", toolCallId, toolName, input }`. At external boundaries, validate with
`parseMessage`, `parseMessages`, `messageSchema`, or an application-specific
`createMessageSchema({ metadataSchema })`.

Add `outputSchema` to the same function for typed, schema-validated output:

```ts
import { generateCompletion } from "@anvia/core";
import { z } from "zod";

const result = await generateCompletion({
  model,
  prompt: "Extract: Acme reports a high-priority checkout failure.",
  outputSchema: z.object({
    customer: z.string(),
    priority: z.enum(["low", "medium", "high"]),
  }),
});

console.log(result.output.priority); // fully typed
```

`outputSchema` accepts any [Standard Schema](https://standardschema.dev) — Zod, Valibot, ArkType, and
other implementing libraries, including transformed schemas whose validation input and output
differ (for example `string -> number`). Zod uses its built-in JSON Schema conversion. Valibot
requires the optional converter `@valibot/to-json-schema` (install it alongside `valibot`);
unsupported Valibot actions surface as conversion errors before any model call. Other libraries
must either implement the Standard JSON Schema interface (`~standard.jsonSchema`) or convert to a
supported library. Providers receive the schema's input representation — the raw response is what
`~standard.validate` accepts — while the validated, possibly transformed value becomes
`result.output`. For Zod, the output representation is used only when it describes the same
accepted values as the input side, so its strict-object refinements (`additionalProperties:
false`, required by provider strict modes such as OpenAI structured outputs) are preserved;
otherwise the input representation is sent. Object nodes without an explicit
`additionalProperties` are completed with `false` in every provider payload for the same reason.
Core copies converter data before refinement, so cached and deeply frozen schemas remain reusable.
Refinement follows schema-bearing keywords only. Literal objects under `const`, `enum`, `default`,
`examples`, and extensions retain their values, even when the converter shares them with schema nodes.
Explicit `additionalProperties` values remain intact, with schema-valued entries refined recursively.

Converter output must have a plain or null-prototype record root and contain finite JSON data.
Core copies own enumerable record data and dense array elements. It ignores non-enumerable metadata
and removes root `$schema` without reading its value. Nested `$schema` values remain intact.
Cycles, accessors in copied positions, sparse arrays, custom instances, and unsupported JSON values
cause a `TypeError` before a model call. Core does not stringify-coerce converter data.
Schema validation of the provider output is synchronous; asynchronous schemas are rejected with a
`CompletionStructuredOutputError` in the `schema` phase.

`CompletionResult` consistently contains `output`, the original `text`, normalized `content`,
`usage`, and `rawResponse`, plus optional message, context, source, provider-tool, and finish-reason
metadata. First-party adapters normalize provider termination into `finishReason` (`stop`, `length`,
`content-filter`, `tool-calls`, or `other`) while preserving the provider value separately as
`providerFinishReason`.

Schema-backed completion checks termination before JSON parsing. `finishReason: "length"` throws
`CompletionStructuredOutputError` with `phase: "truncated"`; `finishReason: "content-filter"`
throws it with `phase: "content-filter"` and is not retried by the default policy. Ordinary text
completion remains intentional: partial text is returned unchanged with its finish reason so the
application decides whether to display, continue, or discard it. A direct structured stream can
similarly end with one typed error event after any already-emitted deltas; it does not silently
retract public stream progress.

Use `streamCompletion` for the streaming form:

```ts
import { streamCompletion } from "@anvia/core";

for await (const event of streamCompletion({
  model,
  prompt: "Write a short launch note.",
})) {
  if (event.type === "text_delta") process.stdout.write(event.delta);
  if (event.type === "final") console.log(event.result.usage);
  if (event.type === "error") console.error(event.error);
}
```

Tool-call deltas are always emitted when a provider supplies them; there is no opt-in flag. A
high-level stream emits at most one terminal `error` event and then closes. Provider model adapters
use the lower-level `CompletionModelStreamEvent`, whose terminal event is `{ type: "final",
response }`; `streamCompletion` normalizes it to `{ type: "final", result }`.

The terminal response owns completion metadata, including `contextUsage`, finish reasons, and
`rawResponse`. An empty terminal choice uses accumulated content without replacing that metadata.
A nonempty terminal choice must agree with streamed content. A terminal message ID takes precedence.
If absent, the streamed ID supplies the fallback. Sources merge by URL and text offsets, and
provider-tool calls merge by ID. Terminal duplicates replace streamed entries without duplication.
Retry usage includes failed attempts, but context usage and the raw response remain those of the
successful terminal response.

Client requests carry core `Message[]`, so an endpoint can validate and pass them directly:

```ts
import { completionToClientStream, parseClientStreamRequest } from "@anvia/client";
import { streamCompletion } from "@anvia/core";
import { createClientStreamResponse } from "@anvia/server";

const body = parseClientStreamRequest(await request.json());
if (body.type !== "messages") throw new Error("This endpoint accepts messages only.");
const events = completionToClientStream({
  events: streamCompletion({ model, messages: body.messages }),
});
return createClientStreamResponse({ events });
```

Core does not own UI messages, HTTP transports, or the public wire protocol. Those boundaries live
in `@anvia/client`, `@anvia/server`, and framework packages such as `@anvia/react`.

## Retries, Provider Options, and Cancellation

Direct completion and media calls accept `retries?: RetryOptions | false`. An omitted or `false`
value makes one provider attempt; `{}` enables the default retry policy. Only retry-safe provider
calls are repeated.

```ts
const controller = new AbortController();

const result = await generateCompletion({
  model,
  prompt: "Summarize this incident.",
  retries: { maxAttempts: 3, initialDelayMs: 100, maxDelayMs: 1_000 },
  abortSignal: controller.signal,
  controls: { reasoningEffort: "medium" },
});
```

Completion models can advertise typed, provider-neutral `controls`. Reasoning-capable adapters use
the `reasoningEffort` select control, so supported values are inferred from the model returned by
`completionModel()`. An Agent can set control defaults, and a generate or stream call can override
them for that run:

```ts
const agent = new Agent({ id: "assistant", model, controls: { reasoningEffort: "medium" } });
await agent.generate({ prompt: "Solve this.", controls: { reasoningEffort: "high" } });
```

Omitting a control means “Default”: the Agent default applies when configured, otherwise the
provider chooses. Invalid control names and values are rejected before the provider call.

`providerOptions` remains the escape hatch for a strict JSON object passed to an adapter. Runtime values such as
`undefined`, non-finite numbers, cycles, a top-level array, and class instances are rejected rather
than coerced. Nested arrays are valid JSON. Canonical Anvia fields such as model, input,
temperature, tools, controls, dimensions, text, and voice take precedence over conflicting provider keys.
Cancellation is forwarded to provider SDK calls and is never retried.

## Terminal error JSONL serialization

`toReadableStream` from `@anvia/core/streaming` converts an async iterable to JSONL.
By default, yielded values use ordinary `JSON.stringify`, so a yielded `Error` becomes `{}`.
The existing generic serialization and thrown-error behavior remain the default.

```ts
import { toReadableStream } from "@anvia/core/streaming";

const body = toReadableStream(events, { errorSerialization: "anvia" });
```

The opt-in `"anvia"` policy projects top-level `type: "error"` events and iterator failures
into a fresh terminal envelope containing `type`, `error`, and optional `usage`.
It preserves string `name` and `message` diagnostics and finite scalar `code` values,
including data properties inherited from an error prototype. Recognized completion-provider-output
errors also retain their `kind`, `toolCallId`, and normalized `finishReason`.
It omits stack, cause, arbitrary details, raw provider payloads, and extra envelope fields.
It does not call diagnostic getters, `toJSON`, or object coercion methods.

Strings, finite numbers, booleans, and `null` remain primitive error values.
A BigInt becomes a message object, so `42n` becomes `{ message: "42" }`.
Other values without supported diagnostics become `{ message: "Unknown error" }`.
Valid usage preserves all five token counters and optional finite numeric `details` fields.
Invalid or inaccessible usage is omitted without replacing the error diagnostic.

An opt-in terminal error emits one line, closes the stream, and requests iterator cleanup once.
Cancellation suppresses pending iterator results and requests cleanup once.
A noncooperative iterator can still retain its own pending work or delay cleanup.
Nested data and successful events retain their ordinary JSON serialization.
In-process events and errors are not mutated.

This policy minimizes exposed fields. It does not redact secrets from allowed messages or diagnostics.

## Agents

Agents own their default retry policy. A run with no `retries` value inherits the Agent setting;
`false` disables it for that run; an object replaces it for that run. Retries apply to the current
completion only, so completed tools and earlier turns are never replayed. `maxAttempts` is the
total number of model attempts for that completion, including the initial attempt; it is not the
number of additional retries.

```ts
const agent = new Agent({
  id: "support",
  model,
  retries: { maxAttempts: 3 },
});

await agent.generate({ prompt: "Try normally." });
await agent.generate({ prompt: "Do not retry this run.", retries: false });
await agent.generate({
  prompt: "Use one custom policy.",
  retries: { maxAttempts: 2, initialDelayMs: 0, maxDelayMs: 0 },
});
```

When an Agent has `outputSchema`, truncation, JSON parsing, and schema-validation failures use the
same retry budget when retries are explicitly enabled. Each retry starts from the original request
rather than recursively accumulating failed attempts. Truncated output and reasoning are omitted;
parse and schema repairs include only a bounded, text-only preview of the latest failed response.
The correction asks for shorter raw JSON matching the schema, without Markdown or commentary.
Transport failures and structured-output failures therefore cannot exceed `maxAttempts` in total.
Agent response outcomes expose the last generation's `finishReason` and `providerFinishReason`, and
the same fields remain attached to each assistant message's Anvia generation metadata.

Malformed, incomplete, or non-JSON provider tool arguments fail with
`CompletionProviderOutputError`. The default policy retries only explicitly retry-safe provider
output failures when retries are enabled; it does not make arbitrary `SyntaxError` instances
retryable. Tool calls are validated as a complete set before any tool executes, and filtered tool
calls are never retried by default. Raw provider arguments are not retained in the error or retry
metadata. A no-argument tool call must still contain the JSON value `{}`; blank argument text is
malformed provider output and is never replaced with invented input.

Streaming attempts are retried only before any provider event has been exposed. Once progress has
been emitted, Anvia returns the failure without starting another provider attempt, because replaying
the stream could duplicate text, tool-call deltas, or other observable events. Applications that
want post-progress recovery must buffer attempts and define their own reset or resume protocol.

Structured output remains strict: Core trims surrounding whitespace, parses JSON, and validates the
result with the configured Standard Schema. As a compatibility fallback for OpenAI-compatible providers
that violate strict JSON mode, Core also accepts a response consisting entirely of one lowercase
`json` Markdown fence or one unlabeled Markdown fence. It does not search prose for JSON, accept
content before or after a fence, or bypass schema validation. `AgentStructuredOutputError` reports
the `truncated`, `content-filter`, `parse`, or `schema` phase, attempt counts, output length/format
metadata, per-attempt and cumulative usage, finish reasons, and the original `cause` when one
exists; its message never contains the rejected model response. The `completion.retry` observer
event records the same safe diagnostics and whether failed output was omitted or previewed, never
the model output itself.

Agent outcomes are discriminated by `type`. Successful responses include typed `output` and `text`;
guardrail blocks return `type: "blocked"`, `stage`, `reason`, and an optional `message`; tool
approvals and first-class questions return a JSON-safe `type: "interaction"` outcome.

```ts
const outcome = await agent.generate({ prompt: "Help with this request." });

switch (outcome.type) {
  case "response":
    console.log(outcome.output);
    break;
  case "blocked":
    console.log(outcome.stage, outcome.reason);
    break;
  case "interaction": {
    const response =
      outcome.interaction.type === "tool-approval"
        ? { type: "tool-approval" as const, approved: true }
        : {
            type: "tool-question" as const,
            answers: outcome.interaction.questions.map((question) => ({
              questionId: question.id,
              value: "application-provided answer",
            })),
          };
    const resumed = await agent.resume(outcome.continuation, response);
    console.log(resumed.type, resumed.resumedFrom);
    break;
  }
}
```

Keep continuations server-side. A resumed phase receives a new `runId`; Core validates the
continuation and current Agent/tool registration but does not provide a durable continuation store
or exactly-once execution. Use `createQuestionTool()` when a model must ask for structured free-text
or choice answers. It defaults to the name `ask_user` and instructions for asking only necessary
questions. Override `name` and/or `description` as needed; both defaults are exported as
`DEFAULT_QUESTION_TOOL_NAME` and `DEFAULT_QUESTION_TOOL_DESCRIPTION` from `@anvia/core/tool` and
`@anvia/core`. Supply nonblank overrides; defaults apply only to omitted options, and explicit
strings (including blanks) retain their existing behavior.

The tool's input accepts 1–4 questions with unique, nonblank `id`s and nonblank `text`. When present,
`choices` must have 2–4 entries with nonblank `label`s and unique, nonblank `value`s. Strings are
trimmed before validation, including uniqueness checks. The model-facing schema includes the
array limits, and invalid calls return a tool error for correction rather than suspending the run.
These limits do not change parsing of stored interaction requests or continuations.

Every question requires exactly one nonblank answer: unknown or duplicate question IDs and missing
answers are rejected. Choice answers must use a configured value unless `allowCustom: true`;
questions without choices accept free text and cannot set `allowCustom: false`.
Do not tell users they can leave answers blank.
On resume, the model receives `{ answers: [{ questionId, value }] }` as the question tool's JSON
result. The host application owns the question UI; the tool itself pauses the agent.

Import JSON-safe interaction contracts and parsers from their browser-safe subpath. This entrypoint
does not load the Agent runtime, MCP clients, or Node infrastructure:

```ts
import {
  type AgentInteractionResponse,
  parseAgentInteractionRequest,
  parseAgentInteractionResponse,
} from "@anvia/core/agent/interactions";
```

An Agent with `outputSchema` carries that output type through `generate`, `stream`, `asTool`, and
Pipeline Agent stages. `stream()` returns a handle with one event consumer plus final-value
promises, steering, and cancellation. Terminal agent events are the flattened outcomes themselves;
there is no extra `final.result` wrapper:

```ts
const stream = agent.stream({ prompt: "Help with this request." });

for await (const event of stream.events) {
  if (event.type === "text_delta") process.stdout.write(event.delta);
  if (event.type === "response") console.log(event.output);
  if (event.type === "interaction") console.log(event.interaction);
  if (event.type === "blocked") console.log(event.reason);
}

const outcome = await stream.result;
console.log(outcome.type, await stream.text);
```

Use `stream.textStream` instead of `stream.events` when only text deltas are needed. Event and text
iteration share one underlying stream and therefore cannot be consumed independently.

Pass `abortSignal` on a run to cancel the active provider call, tools, and nested Agent tools.
Run observers receive terminal errors with `status: "cancelled"` for cancellation and
`status: "failed"` for other failures.

### Prompt attribution

Set `trace.promptRef` on `generate()` or `stream()` to identify the prompt used by a run and
default its generation attribution. The core `AgentRunPromptRef` contract is
`{ readonly name: string; readonly version?: number }`; use the registry's resolved numeric version
when available, not the requested label. This identity does not contain templates or variables.

For runs that change prompts between turns, completion-request middleware is the explicit
generation override boundary:

```ts
await agent.generate({
  prompt: "Summarize the ticket",
  trace: { promptRef: { name: "support", version: 7 } },
  middlewares: [
    {
      onCompletionRequest: ({ request, turn }) => {
        if (turn === 0) {
          return { request, promptRef: { name: "planner", version: 3 } };
        }
        return { request, promptRef: null };
      },
    },
  ],
});
```

The middleware receives the current `promptRef`. Returning a reference overrides that generation;
`null` clears it, while omission preserves it. Each turn starts again with the run default, and
later middleware sees earlier overrides. Set attribution alongside any request changes that select
another prompt: attribution itself does not change the model input. It is a runtime side channel,
not a provider request field or global current-prompt setting.

### Observer failures

Agent observers fail through `observability.errorPolicy`, which accepts `"ignore"` (default) or
`"throw"`. Under `"throw"`, the run rejects with an `AgentObserverDispatchError` carrying the phase
and per-observer failures. Under `"ignore"`, the run does not reject, but Anvia still reports each
failure through `onObserverError`, so a flaky observer cannot silently drop traces:

```ts
const agent = new Agent({
  name: "support",
  model,
  observability: {
    observers: { langfuse: langfuse.observer() },
    errorPolicy: "ignore",
    onObserverError: ({ phase, observer, error }) => {
      logger.warn("observer failed", { phase, observer, error });
    },
  },
});
```

Reports cover startup (`startRun`, `startGeneration`, `startTool`) and terminal phases. Each report
carries the phase, the observer name, and the original error. The default handler writes one line per
failure to `console.error`; pass a no-op to keep ignored failures silent, or route them into your
logger as above. Handlers may return a promise, but agent execution does not wait for it. Synchronous
throws and promise rejections are ignored, so a faulty sink cannot fail the run or produce an
unhandled rejection.

Pipelines accept the same `errorPolicy` values, but this reporting is agent-only; pipeline observer
dispatch keeps its existing behavior.

## Context breakdown

Providers report one input token count per request, not what it was spent on. `@anvia/core/context`
splits an assembled request into the parts that spend input tokens, so a large context can be traced
back to a system prompt, a growing conversation, tool results, retrieved documents, or hundreds of
MCP tool definitions:

```ts
import {
  CONTEXT_SEGMENT_IDS,
  estimateContextBreakdown,
  isContextBreakdown,
  scaleContextBreakdown,
} from "@anvia/core/context";

const breakdown = estimateContextBreakdown(request, {
  mcpToolNames: ["search_issues", "create_pull_request"],
  skillInstructions: skills.instructions,
  skillToolNames: skills.tools.map((tool) => tool.name),
});
```

Segments are `instructions`, `skills`, `messages`, `toolResults`, `documents`, `tools`, `mcpTools`,
`providerTools`, and `outputSchema` (also exported in order as `CONTEXT_SEGMENT_IDS`, with
`isContextBreakdown` for validating serialized payloads). Each segment reports estimated `tokens`,
`characters`, and the number of `items` counted. The `skills` segment combines the skill catalog
instructions, skill tool definitions, and loaded skill tool results (such as
`get_skill_instructions` and `get_skill_reference`).

Segment splits come from a provider-neutral estimate of about four characters per token, with inline
image and file payloads bounded. When the provider's reported input tokens are known, scale the split
so its segments add up to that exact total; the proportions stay local, the total becomes provider
truth:

```ts
const scaled = scaleContextBreakdown(breakdown, response.usage.inputTokens);
```

Agent runs do this for you automatically (including MCP tools from `mcpServers` and skills from
`skills`). `AgentGenerationStartArgs.context` carries the estimate, and
`AgentGenerationEndArgs.context`, streaming `turn_end.contextBreakdown`,
`AssistantGenerationMetadata.contextBreakdown`, and `AgentOutcome.contextBreakdown` carry the same
split scaled to `response.usage.inputTokens` (`AgentGenerationErrorArgs.context` carries the
estimate when no usage was reported). Inspect it from an observer or the run outcome:

```ts
startGeneration: (args) => ({
  end: ({ context }) => {
    for (const segment of context?.segments ?? []) {
      logger.info("context", { segment: segment.id, tokens: segment.tokens });
    }
  },
});
```

Studio records the split in each generation observation and shows it in the trace inspector's
**Context** panel and in the playground's response metrics, so a turn's input tokens are broken down
without extra instrumentation.

## Memory

Configure conversation memory on the Agent, then run through a session. This minimal example uses
a process-local map; use a durable memory adapter for persistence across restarts:

```ts
import { Agent, type MemoryStore, type Message } from "@anvia/core";
import type { MemoryAppendOptions, MemoryScope } from "@anvia/core/memory";

class AppMemoryStore implements MemoryStore {
  private readonly sessions = new Map<string, Message[]>();

  async load({ scope }: { scope: MemoryScope }): Promise<Message[]> {
    return [...(this.sessions.get(scope.sessionId) ?? [])];
  }

  async append(input: MemoryAppendOptions): Promise<void> {
    const current = this.sessions.get(input.scope.sessionId) ?? [];
    this.sessions.set(input.scope.sessionId, [...current, ...input.messages]);
  }

  async clear({ scope }: { scope: MemoryScope }): Promise<void> {
    this.sessions.delete(scope.sessionId);
  }
}

const memory = new AppMemoryStore();
const agent = new Agent({
  id: "support",
  model: model,
  memory: { store: memory },
});

const session = { sessionId: "thread_123", userId: "user_456" };
await agent.generate({ prompt: "Remember my plan.", session });
await agent.generate({ prompt: "What is my plan?", session });
```

Memory defaults to `savePolicy: "message"`, which saves the user prompt, each completed assistant message, and each completed tool result as soon as they are ready. You can choose `"turn"` or `"run"` at configuration time:

```ts
new Agent({
  id: "support",
  model,
  memory: { store: memory, savePolicy: "turn" },
});
```

Without `session`, the same Agent is stateless. Pass `{ messages }` when the caller already owns a
complete transcript; transcripts cannot be combined with persisted sessions.

Tool handlers receive the run's session as `context.session`. One Agent can serve many users, so a
tool that keeps state should separate it by session. Without a session, use `context.originRunId`,
which stays the same when a run resumes after an approval or question. `createMemoryScopeKey` from
`@anvia/core/memory` combines the session and user IDs:

```ts
createTool({
  name: "save_draft",
  description: "Save the current draft",
  inputSchema: z.object({ text: z.string() }),
  handler: async ({ text }, { session, originRunId }) => {
    const key = session === undefined ? originRunId : createMemoryScopeKey({ scope: session });
    await drafts.set(key, text);
    return "Saved";
  },
});
```

Stores that need safe retries or version checks can opt in to two additions. Both are optional, so
a store that returns `void` from `append()` keeps working:

- `loadVersioned({ scope })` returns the same messages as `load()` plus a `version` string. The
  version changes on every committed append and on `clear()`.
- `append()` accepts `idempotencyKey` and `expectedVersion`, and returns a `MemoryAppendResult`:
  - `committed`: the messages were written.
  - `duplicate`: the key was already committed with the same content, so nothing was written. This
    is checked before the version, so a retry after a successful write is not a conflict.
  - `conflict`: the key was committed with different content, or `expectedVersion` is not the
    current version. Nothing was written.

The key is supplied by the caller and must be stable across retries of the same write. Keys are
scoped to the memory scope and survive `clear()`. `InMemoryMemoryStore` implements the full
contract in process for tests and prototypes; it does not persist data. The core runtime does not
yet send keys or versions, so the default save path behaves as before.

Compaction is an explicit Agent policy over a store capability. The store preserves the canonical
message history for `load()` and inspectors, and persists one latest compaction checkpoint
separately. Future model calls receive the checkpoint summary (a system message tagged with
`metadata.anvia.memoryCompaction`) plus the unsummarized tail, not the individual messages already
covered by that summary:

```ts
import {
  createSummaryMemoryCompactor,
  type MemoryCompactionCapability,
  type MemoryStore,
} from "@anvia/core/memory";

// Supply a durable adapter with compaction support; the map example above has none.
declare const compactionMemory: MemoryStore & { compaction: MemoryCompactionCapability };

const compactor = createSummaryMemoryCompactor({
  model: summaryModel,
  temperature: 0, // Optional: omit it (the default) for models that do not support temperature.
  maxTokens: 1024,
  retries: { maxAttempts: 2 },
});

const agent = new Agent({
  id: "support",
  model,
  memory: {
    store: compactionMemory,
    savePolicy: "message",
    compaction: {
      trigger: { afterTokens: 32_000 },
      retention: { recentTurns: 4 },
      compactor,
      conflictRetries: false,
    },
  },
});

for await (const event of agent.stream({ prompt: "What did we decide?", session })) {
  if (event.type === "memory_compaction") {
    console.log({
      messages: event.compactedMessageCount,
      beforeTokens: event.originalTokenCount,
      afterTokens: event.resultTokenCount,
      usage: event.usage,
    });
  }
}
```

The summary compactor sends no `temperature` unless you set one, so models that reject the
parameter work by default. `undefined` and `null` both omit it; set `temperature: 0` for more
deterministic summaries. Explicit numeric values are forwarded
unchanged and still validated as finite numbers; provider rejections are not silently suppressed.
This option applies to the summary model independently of the main agent's sampling settings,
including when the compactor is used by `@anvia/durable`.

### Retention API design

- **Public option:** `retention: { recentTurns: N }`.
- **Counting unit:** a user-led turn, not an individual message. Each `user` message starts a turn;
  every following `assistant`, `tool`, or `system` message belongs to it until the next `user`
  message. Tool calls and results therefore cannot be split at the compaction boundary.
- **Default:** omitting `retention` keeps one stored user-led turn and one live tool round.
- **Validation:** `N` must be a nonnegative safe integer. Fractions, negative values, infinity, and
  specifying both retention modes are rejected.
- **Boundaries:** exactly the last `N` complete stored turns remain unsummarized. `N = 0` summarizes
  the whole stored transcript when it contains a user-led turn. If at most `N` turns exist,
  compaction is a no-op.
- **Leading messages:** messages before the first `user` do not count as a turn. When older turns
  are summarized, this leading prefix is summarized with them.
- **Trigger interaction:** the stored transcript plus incoming user message is compared with
  `afterTokens`, but the incoming message is not part of the stored-turn retention count.
  `afterTokens` remains only the automatic trigger threshold and does not cap retained turns.
- **Compatibility:** deprecated `{ recentTokens: N }` remains supported with its previous
  whole-turn semantics. It is mutually exclusive with `recentTurns`.

The built-in token counter is a lightweight provider-neutral estimate. Pass `tokenCounter` when you
have a model-specific tokenizer or counting service. A custom counter may be async, can be called
multiple times, and must return deterministic, monotonic, nonnegative safe integers:

```ts
compaction: {
  trigger: { afterTokens: 32_000 },
  retention: { recentTurns: 4 },
  tokenCounter: (messages) => tokenizer.count(messages),
  compactor,
}
```

For migration, the deprecated `retention: { recentTokens: N }` form remains supported with its
previous semantics: it keeps as many complete recent user-led turns as fit the token budget and
always keeps the newest turn. `recentTokens` must be positive and less than `afterTokens`.
`recentTurns` and `recentTokens` are mutually exclusive; use `recentTurns` for deterministic
count-based retention. Omitting `retention` previously used
`Math.floor(afterTokens / 4)` as a token budget and now retains one turn. To preserve the old
implicit behavior during migration, set that value explicitly as `recentTokens`.

You can force the configured policy without starting an Agent run. The result makes a no-op
explicit rather than throwing:

```ts
const result = await agent.compactMemory({ session });

if (result.type === "compacted") {
  console.log(result.originalTokenCount, result.resultTokenCount);
} else {
  console.log(result.reason); // "nothing_to_compact"
}
```

The automatic trigger is a threshold, not a hard storage limit. Omitting `compaction` keeps the
full canonical history model-facing. Summary-provider retries belong to the compactor; full
snapshot-to-checkpoint conflict retries are separately opt-in. At run start, a streamed
`memory_compaction` event follows the store's atomic checkpoint commit.

### Compaction inside a tool loop

With a session compaction policy, the agent also checks context before subsequent model calls in
`generate()` and streaming runs. A long previous run or an approval continuation is checked before
its first model call too. `retention.recentToolTurns` controls how many completed tool rounds remain
verbatim (default `1`, nonnegative safe integer). Set it to `0` to allow summarizing even the latest
large tool result:

```ts
compaction: {
  trigger: { afterTokens: 32_000 },
  retention: { recentTurns: 3, recentToolTurns: 0 },
  compactor,
}
```

The active user request stays verbatim. Document retrieval and tool selection still use the latest
canonical prompt or tool output. Compaction only cuts at completed exchanges, including all
results for parallel tool calls. Earlier summaries participate in later summaries. The model-facing
projection is local to the run and carried in approval continuations; canonical outcomes and memory
appends remain unchanged for every save policy. Store projections are still prepared separately at
session boundaries. `memory_compaction` events report each completed live projection, and summary
usage contributes to the run total. `memoryCompaction` on the result describes the latest compaction.

The counter measures conversation messages, not instructions, retrieved documents, tool schemas, or
reserved output tokens. Leave room for those in the threshold. A large pinned user request, an
explicitly retained tool round, or a poor summary can still exceed the provider window. This is
proactive compaction, not an automatic retry of arbitrary provider context-limit errors.

## Structured Extraction

```ts
import { extract } from "@anvia/core/extractor";
import { z } from "zod";

const ticketSchema = z.object({
  customer: z.string(),
  priority: z.enum(["low", "medium", "high"]),
  summary: z.string(),
});

const { output: ticket } = await extract({
  model,
  text: "Acme Co. reports checkout failures. Priority is high.",
  outputSchema: ticketSchema,
  retries: { maxAttempts: 2 },
});
```

## Pipelines

```ts
import { Pipeline } from "@anvia/core/pipeline";
import { z } from "zod";

const pipeline = new Pipeline({ id: "support-flow", inputSchema: z.string() })
  .agent({
    id: "draft",
    agent,
    suspension: "reject",
    request: ({ input }) => ({ prompt: `Draft a reply for this ticket:\n\n${input}` }),
  })
  .extract({
    id: "parse",
    model,
    outputSchema: ticketSchema,
    text: ({ input }) => input,
  });

const { runId, output } = await pipeline.run({
  input: "Customer cannot complete checkout.",
});
```

### Decision and route stages

`.decide()` maps the current value to decision `state` and returns the typed `DecisionResult` from
[`decide()`](./decision.md). `.route()` asks one `choice` question and runs only the branch
Pipeline keyed by the selected option:

```ts
import { check, choice } from "@anvia/core/decision";

const triage = new Pipeline({ id: "triage", inputSchema: z.string() })
  .decide({
    id: "assess",
    model: decisionModel,
    state: ({ input }) => ({ message: input }),
    questions: { urgent: check({ instructions: "Is this urgent?" }) },
  })
  .step({ id: "flag", run: ({ input }) => input.answers.urgent.probability >= 0.8 });

const router = new Pipeline({ id: "support-router", inputSchema: z.string() }).route({
  id: "department",
  model: decisionModel,
  state: ({ input }) => input,
  question: choice({
    instructions: "Which department should handle this?",
    options: { billing: "Payments and refunds", technical: "Bugs and outages" },
  }),
  branches: { billing: billingPipeline, technical: technicalPipeline },
});

const { output: routed } = await router.run({ input: "I was charged twice." });
if (routed.branch === "billing") routed.output; // typed as billingPipeline's output
routed.answer.confidence; // provider-reported confidence, when available
routed.usage; // routing decision usage, when reported
```

Route questions are validated, and branches must match the question options exactly; missing or
extra branches throw when the stage is added. Both stages accept `retries` and `providerOptions`
and receive the run's `abortSignal`. Graphs use the `decision` and `route` stage kinds. Route
branches are `branch` nodes with `branchOf: "route"` whose incoming edges are labelled with the
option key; parallel branches carry `branchOf: "parallel"`. Only the selected branch emits stage
events.

### Observability

Pipelines use the same named observability configuration as Agents. Pipeline observers receive the
root run and every composed, parallel, route, Agent, extraction, decision, and custom stage. A primary stage trace is
propagated into an Agent stage so its generations and tools become children of that stage. This
requires the Pipeline and Agent `primaryTrace` names to match. When `primaryTrace` is omitted and only
one observer is configured, that observer's name is used. When the names differ, Anvia leaves the Agent
trace unchanged without raising an error:

```ts
const pipeline = new Pipeline({
  id: "support-flow",
  inputSchema: z.string(),
  observability: {
    observers: { telemetry: pipelineObserver },
    primaryTrace: "telemetry",
  },
}).agent({
  id: "draft",
  agent,
  suspension: "reject",
  request: ({ input }) => ({ prompt: input }),
});

const result = await pipeline.run({
  input: "Customer cannot complete checkout.",
  trace: { sessionId: "support-session" },
});

console.log(result.trace);
```

An Agent called inside a `.step()` links only when you pass it the step's `trace`. Without it, the
Agent is exported as a separate trace and the pipeline shows no token usage or cost:

```ts
const pipeline = base.step({
  id: "draft",
  run: async ({ input, trace, abortSignal }) => {
    const result = await agent.generate({ prompt: input, trace, abortSignal });
    return result.type === "response" ? result.output : "";
  },
});
```

The `observer` passed to `pipeline.run()` remains a separate stage-event sink intended for Studio,
logging, and other operational consumers. Its errors are isolated unless `failOnObserverError` is
enabled.

`observability.errorPolicy` controls named observer failures instead. It accepts `"ignore"` or
`"throw"` and defaults to `"ignore"`. With `"throw"`, the run rejects with a
`PipelineObserverDispatchError` containing the failed phase and per-observer failures.

Pipeline run and batch options also accept `trace.promptRef`. This identifies the pipeline root;
it does not stamp every stage or Agent with that prompt. Select each Agent's relevant prompt with
`request: ({ input }) => ({ prompt: input, trace: { promptRef } })`, especially when a pipeline uses
multiple prompts. Trace parent propagation and prompt identity are independent.

## Documents

Applications own file discovery, file reads, document parsing, source metadata, and per-file error
policy. Use core to split text in memory:

```ts
import { readFile } from "node:fs/promises";
import { chunkText } from "@anvia/core/documents";

const text = await readFile("guide.txt", "utf8");
const chunks = chunkText({
  text,
  strategy: "recursive",
  maxSize: 1_000,
  overlap: 100,
  separators: ["\n\n", "\n", " "],
});
```

Use `strategy: "fixed"` for deterministic sliding windows. Recursive chunking requires an explicit
separator order and falls back to fixed-size splitting when none of those separators can divide an
oversized section. Chunk offsets use JavaScript string indices and always identify the exact source
slice.

### Incremental ingestion

Use a stable source ID for editable documents. Plain strings and objects without an ID use a
content-derived ID, so editing them creates a new document. IDs beginning with `@anvia/` or
containing `:chunk:` are reserved by the high-level index.

```ts
import { chunk, defineSource } from "@anvia/core/documents";
import { createVectorIndex } from "@anvia/core/vector-store";

const index = createVectorIndex({
  store,
  model: embeddingModel,
  chunking: chunk.markdown({ split: chunk.recursive({ maxSize: 1200 }) }),
  embeddingText: ({ text, metadata }) => [metadata?.heading, text].filter(Boolean).join("\n"),
  ingestion: { path: "./private/docs.json", version: "1" },
});

const preview = await index.ingest({ id: "guide", text }, { dryRun: true });
console.log(preview.summary);
await index.ingest({ id: "guide", text });
const matches = await index.retrieve("installation", { neighbors: 1 });
```

The shared `summary` counts added, updated, unchanged and deleted documents, added, updated,
reused and removed chunk occurrences, actual generated and reused model inputs, and elapsed
milliseconds. Dry runs split and compare inputs without setup, model calls or writes. Computation
counters are zero during previews. Detailed results contain work performed in this call.
Use `force: true` to regenerate model outputs and rewrite the supplied documents.

Auto-provisioned indexes use recursive 1,000-character splitting with zero overlap by default.
Pass `chunking: false` for whole documents. Lower-level indexes without auto-setup retain the
whole-document default. Use `chunk.fixed()`, `chunk.recursive()`, `chunk.markdown()`,
`chunk.sentences()`, `chunk.none()` or `chunk.contentDefined({ minSize, targetSize, maxSize })`.
Markdown uses ATX headings outside fenced blocks. `chunk.tokens({ maxTokens, overlap, tokenizer })`
takes a tokenizer returning lossless string segments. A custom sync or async function may return
chunks with text, optional IDs, metadata and exact source offsets. Use pure callbacks. The index
matches repeated passages individually and keeps ordering separate from identity. Use
`index.document(id).chunks()` to inspect IDs, hashes, metadata and available offsets.
Vector `granularity: "chunk"` stores independent records. Use this layout for neighbors
on adapters that omit matched text. Grouped hits return no neighbors when a passage cannot
be identified uniquely. The default groups passage embeddings
by document. Hybrid indexes accept `keywordText` separately from `embeddingText`.

For application-owned boundaries, supply the full ordered list with stable keys. Upserts
preserve existing positions and append new keys. Delete the document to remove the last chunk.

```ts
await index.ingest({
  id: "faq",
  chunks: [
    { id: "install", text: "Install with Bun." },
    { id: "update", text: "Run bun update." },
  ],
});
const faq = index.document("faq");
await faq.upsert({ id: "install", text: "Install with Bun or npm." });
await faq.delete("update");
```

Pass `id`, `text` and optional `metadata` callbacks directly to `ingest(rows, options)` or reuse a
typed source. Both sync and async iterables work.

```ts
const articles = defineSource<{ slug: string; body: string }>({
  id: (row) => row.slug,
  text: (row) => row.body,
  chunking: chunk.markdown(),
});
await index.sync(articles.from(rows), { scope: "blog" });
const summary = await index.ingestBatches(articles.from(stream), {
  scope: "blog",
  sync: true,
  batchSize: 100,
});
```

`sync` requires explicit IDs and a nonempty scope. It deletes missing documents previously
tracked in that scope after enumeration and writes succeed. Empty sync requires
`allowEmpty: true`. A scope namespaces storage IDs. Use the same scope for subsequent
`ingest`, `document`, and `delete` calls, for example `index.delete("post", { scope: "blog" })`. Scope does not restrict retrieval or enforce authorization.
`ingest` and `sync` collect the input. `ingestBatches` commits successive batches and returns
only the summary. Earlier batches survive an interruption. Pruning waits for the final batch.

#### State and recovery

By default each handle owns an in-memory manifest. To resume across restarts, set
`ingestion.path` to a private JSON snapshot in an existing directory. Use a distinct file for
each index and tenant, with one writer and no out-of-band mutations. Anvia serializes mutations
on one handle and replaces the snapshot by rename. It retains the manifest, source text and
up to `maxArtifacts` cached outputs (default 10,000). Protect the file like the source data.
Completed snapshots retain up to 32 MiB of the most recent model outputs. Pending snapshots omit
them, so recovery may require recomputation. Removed content can remain cached until eviction. Set `maxArtifacts: 0` to disable
retention of model outputs between successful calls. The manifest remains proportional to the
corpus. Snapshots are rewritten as a whole and are intended for single-writer workloads.

Sync, neighboring passages, chunk edits and reuse depend on this manifest. Without it a
reopened handle cannot discover past scope membership. Chunk record cleanup can also use
`store.inspect()` when available. Keep the same layout and snapshot for stores without inspection.
Use a fresh snapshot when rebuilding a database. Retry interrupted writes with the same input.
Separate store operations are not atomic. Bump `ingestion.version` when changing custom
processing behavior that cannot be inferred from inputs, or set a model's `cacheKey` to
distinguish encoding settings sharing a model ID.

### Low-level vector ingestion

Embed and upsert raw text with one call:

```ts
import { ingestVectorText } from "@anvia/core/vector-store";

await ingestVectorText({
  store,
  document: {
    id: "incident-42",
    text,
    metadata: { tenant: "acme" },
  },
  embeddingModel,
  chunking: {
    strategy: "recursive",
    maxSize: 1_000,
    overlap: 100,
    separators: ["\n\n", "\n", " "],
  },
});
```

`ingestVectorDocuments()` accepts the same document shape for batches. Without `chunking`, each
source document is embedded as one chunk. Chunk embeddings remain grouped under the source document
ID so re-ingestion replaces its complete vector representation instead of leaving stale chunks.

`InMemoryVectorStore.inspect({ limit, cursor })` returns a page and an optional `nextCursor`.
Pass that cursor unchanged to fetch the next page. Its decimal offset must be a canonical
nonnegative safe integer string: signs, fractions, exponents, whitespace, and leading zeroes
are rejected. An omitted cursor starts at zero. `parseVectorInspectCursor()` and
`VectorInspectCursorError` are exported from `@anvia/core/vector-store`; invalid cursors throw
this `RangeError` subclass, identifiable with `VectorInspectCursorError.isCursorError(error)`.
Other vector-store adapters may use different opaque cursor formats.

`createBm25Model()` from `@anvia/core/embeddings` is a dependency-free `SparseEmbeddingModel` for the
keyword side of hybrid search. Pass it as `models.sparse` with a dense model. It matches whole words
without stemming and ignores common English words. Set `stopwords` or `tokenize` for other languages;
text written without spaces, such as Chinese or Japanese, needs a custom `tokenize`. Custom
tokenizers have a per-instance cache key by default. Set `tokenizerVersion` to reuse cached sparse
vectors across restarts and change the version whenever tokenization changes. Use the same
options for indexing and querying. The vector store must apply inverse document frequency (IDF), which
the model declares with `requiresIdf`. Pass the model to the store too, such as `sparse` in
`@anvia/qdrant`, and it is set up for you. Custom `searchHybrid()` implementations should throw when a
request has `requiresIdf: true` and they do not apply IDF.

`embedTexts()`, `embedSparseTexts()`, and `embedDocuments()` require exactly one embedding per
requested text in every provider batch. Short and long batches reject before results are flattened
or grouped, even when their total counts would match. Successful batches retain input batch order.
Malformed successful responses are not retried, including with a custom retry policy. After a
provider call completes, cancellation takes precedence over vector-shape errors, which take
precedence over batch-count errors. Each channel's concurrency pool waits for its already-started
batches to settle before rejecting. Hybrid `embedDocuments()` rejects when either channel's pool
rejects. Opposite-channel provider calls may still be active, and that channel's queued batches may
continue to run after the hybrid call rejects. Neither sibling cancellation nor global settlement
is guaranteed.

## Media

Media helpers follow the same one-object API and share `providerOptions`, `retries`, and
`abortSignal`:

```ts
import { generateImage, generateSpeech, transcribe } from "@anvia/core";

const image = await generateImage({
  model: client.imageGenerationModel({ modelId: "gpt-image-1" }),
  prompt: "A compact robot drawing an architecture diagram.",
  width: 1024,
  height: 1024,
});
console.log(image.images[0].data);

const speech = await generateSpeech({
  model: client.speechGenerationModel({ modelId: "gpt-4o-mini-tts" }),
  text: "Hello from Anvia.",
  voice: "alloy",
});

const transcript = await transcribe({
  model: client.transcriptionModel({ modelId: "gpt-transcribe" }),
  audio: {
    data: speech.audio.data,
    filename: "speech.mp3",
    mediaType: speech.audio.mediaType,
  },
});
console.log(transcript.text);
```

Note: OpenAI shuts down `/v1/audio/speech` models (`gpt-4o-mini-tts`, `tts-1`, `tts-1-hd`) on
January 6, 2027 (`gpt-realtime-2.1-mini` requires the Realtime API) and legacy transcription
models (`gpt-4o-mini-transcribe`, `whisper-1`) on February 26, 2027 (use `gpt-transcribe`).

## MCP

MCP clients live in the optional `@anvia/mcp` package. Core retains the lightweight registration
contracts that let agents receive immutable MCP server snapshots without owning or closing their
underlying transports:

```sh
pnpm add @anvia/mcp
```

Import `McpClient` and `McpClientGroup` from `@anvia/mcp`, connect them, and pass the resulting
`servers` to `new Agent({ mcpServers })`. See the `@anvia/mcp` README for transport configuration,
connection ownership, URL safety, and cleanup.

## Skill script cancellation

The built-in `run_skill_script` tool uses the invocation's `ToolCallContext.abortSignal`.
A pre-aborted signal prevents process creation. Cancellation rejects with `AbortError` and retains
its reason as the cause. Normal execution preserves the existing stdout and stderr formatting,
nonzero-exit errors, and timeout diagnostic.

Cancellation and timeout send `SIGTERM` to the direct child, then `SIGKILL` after 250 ms if the child
has not exited. The runner waits for confirmed direct-child exit before rejecting. If exit remains
unconfirmed after 1,250 ms, it reports `Skill script termination could not be confirmed` instead.
These intervals depend on event-loop scheduling and operating-system signal support.

Normal completion waits for output pipes to close. Cancellation and timeout destroy the runner's
pipes after direct-child exit, so inherited descendant pipes cannot delay settlement. The runner
does not terminate descendants or provide a sandbox. Each invocation removes its abort listener
and clears its owned timers on settlement. Agent runs keep their existing cancellation errors.
Closing a stream consumer aborts the run's existing cancellation signal before failure cleanup,
so active tools receive cancellation when the consumer returns from a yielded event.
Use `stream.cancel()` to cancel a pending pull blocked on a tool.

## Evaluations

Import evaluation APIs from `@anvia/core/evals`. A suite contains cases, a target, and one or more
metrics. Required metric failures make a case fail; infrastructure or evaluation errors produce an
`invalid` outcome.

```ts
import { contains, exactMatch, runEvalSuite } from "@anvia/core/evals";

const result = await runEvalSuite({
  name: "support answers",
  cases: [
    {
      id: "refund-window",
      input: "When can I request a refund?",
      expected: "Refunds are available for 30 days.",
    },
  ],
  target: async (input) => answerSupportQuestion(input),
  metrics: [exactMatch(), contains({ expected: "30 days" })],
});

console.log(result.cases);
console.log(result.results[0]?.scores.exact_match);
```

`runEvalSuite` infers the case input, target output, expected value, metric names, and score types.
Metrics that implicitly read `case.expected`, `case.context`, or `case.retrievalContext` require
those fields at compile time. Supplying an explicit metric value or selector removes the matching
case requirement.

Set `run: { promptRef: { name: "support", version: 7 } }` on `runEvalSuite()` to attribute the
evaluation run. The reference is preserved in `result.run` and the reporter's run-start, per-metric,
and run-end contexts. It does not automatically attribute the target Agent or judge generations;
configure those runs' `trace.promptRef` separately when relevant.

### Built-in metrics

Text and structural metrics do not call a model:

- `exactMatch`, `contains`, `notContains`, `containsAll`, and `containsAny`
- `matches`, `doesNotMatch`, `maxLength`, and `requiredFields`

`semanticSimilarity` calls an embedding model to compare meanings.

Search metrics score retrieval without calling a model. Set `case.expected` to the document ids that
should be found, and return search results, such as `index.retrieve(query)`, from the target:

- `recallAtK({ k })`: the share of expected documents in the top `k` results
- `reciprocalRank()`: how high the first expected document ranks (`1` for first, `0.5` for second)

Use them with `compareEvalTargets()` to compare search settings on your own questions. When the target
returns something else, pass `retrieved` to select the ids.

Judge metrics call a completion model and record their evaluation token usage:

- `llmJudge` and `llmScore`
- `answerRelevancy`, `promptAlignment`, `jsonCorrectness`, and `summarization`
- `hallucination`, `faithfulness`, and `abstention`
- `gEval`, `turnRelevancy`, and `knowledgeRetention`

Numeric thresholds use values from `0` through `1`. `strictMode` requires a perfect higher-is-better
score or a zero lower-is-better score. Judge metrics default to including a final explanation;
setting `includeReason: false` saves that extra judge call when the explanation is unnecessary.

### Typed custom metrics

Use `createEvalTypes` to bind input, output, and expected types once when defining multiple custom
metrics:

```ts
import { createEvalTypes, EvalOutcome } from "@anvia/core/evals";

const supportEvals = createEvalTypes<string, { answer: string }, string>();

const noHandoff = supportEvals.defineMetric({
  name: "no_handoff",
  dataType: "BOOLEAN",
  evaluate: ({ output, signal }) =>
    signal.aborted || output.answer.includes("contact support")
      ? EvalOutcome.fail(false)
      : EvalOutcome.pass(true),
});
```

Custom metrics return `EvalOutcome.pass`, `EvalOutcome.fail`, or `EvalOutcome.invalid`. Thrown metric
errors are converted to structured invalid outcomes containing the error kind and original error.

### Execution controls

Evaluation targets receive an optional third argument containing the case `AbortSignal`.

```ts
const result = await runEvalSuite({
  // cases, target, and metrics...
  name: "release gate",
  cases,
  target: async (input, testCase, context) =>
    generateAnswer(input, { signal: context?.signal, metadata: testCase.metadata }),
  metrics,
  targetConcurrency: 4,
  metricConcurrency: 2,
  caseTimeoutMs: 30_000,
  signal: deploymentSignal,
  failFast: true,
  caseIds: ["refund-window", "billing-owner"],
  shard: { index: 0, count: 4 },
  onProgress(event) {
    console.log(event.type);
  },
});
```

- `concurrency` remains the shorthand for both target and metric concurrency.
- `targetConcurrency` and `metricConcurrency` can limit them independently.
- `caseTimeoutMs` covers the target and its metrics. Cooperative targets and metrics should observe
  the supplied signal; the runner still stops awaiting work that ignores it.
- Aborting the suite-level `signal` stops scheduling cases and rejects the run with the abort reason,
  preserving explicit `null` through case signals and final rejection.
- `caseIds`, `caseFilter`, and `shard` select cases before execution.
- `failFast` throws `EvalFailFastError` after the first completed required failure or invalid case.
- `onProgress` receives case, target, metric, and case-completion events.

Use `selectEvalCaseIds(previousResult)` to select failed and invalid cases for a rerun.

### Cancellation ownership

`agentEvalTarget` forwards the case signal to initial generation and approval resumes. If the
request also supplies `abortSignal`, either signal cancels that target invocation. The composed
signal preserves the first observed abort reason, including an explicit `null`. The target copies
request settings and removes its composition listeners when it settles. Direct two-argument target
calls remain supported.

Cancellation rejects pending request, interaction responder, and output callbacks without starting
later phases. The callbacks keep their existing signatures. Their application-owned computation
cannot be forcibly stopped, and its eventual rejection is still observed.

Built-in embedding and judge metrics forward the case signal to provider work and retry delays.
Providers must cooperate with cancellation. A settled suite does not by itself prove that a
noncooperative operation has stopped.

`gEval` deduplicates concurrent preparation within each metric instance. Preparation owns a
separate signal, so cancelling one waiter does not cancel other live cases. When the last waiter
leaves, pending preparation is detached and cancelled. Rejected or empty preparation can be retried,
and stale results cannot replace a newer preparation. Successful steps are cached with detached
arrays. Setup usage is attached once to the first case that completes scoring with a valid outcome.
A case cancelled or failing during scoring leaves that usage available to another successful scorer,
including a concurrent waiter. Supplied `evaluationSteps` need no preparation request.

If no case completes scoring, setup usage remains unclaimed. Aggregate evaluation usage is not a
complete provider billing ledger.

### Results, usage, and failures

Every case result includes `targetStatus`, target and total durations, per-case usage and optional
cost. Every metric result includes its duration, optional cost, outcome, and reporter errors. A
successful target that returns `undefined` has `targetStatus: "succeeded"` and retains its `output`
property, so it is distinct from a failed target.

The suite aggregates metric totals, case totals, target and evaluation usage, costs, duration, and
all reporter errors. Invalid outcomes may include these `kind` values: `target`, `metric`,
`configuration`, `provider`, or `timeout`.

### CI output and expectations

`runEvalCli` prints a result and can set `process.exitCode`. Exit code `1` means a required metric
failed; `2` means a required metric was invalid. Use `defineEvalExpectations` with a defined suite to
type-check case and metric names.

```ts
import { defineEvalExpectations, defineEvalSuite, exactMatch, runEvalCli } from "@anvia/core/evals";

const suite = defineEvalSuite({
  name: "release gate",
  cases: [{ id: "refund", input: "refund", expected: "30 days" }],
  target: async () => "30 days",
  metrics: [exactMatch({ name: "correct" })],
});

await runEvalCli({
  ...suite,
  expectations: defineEvalExpectations(suite, {
    outcomes: { refund: { correct: "pass" } },
  }),
  exitCode: true,
  maxValueLength: 2_000,
  redact: (value, context) => (context.kind === "input" ? "[redacted]" : value),
});
```

Use `formatEvalResult` for pure pretty or JSON formatting without writing to stdout. Both
`formatEvalResult` and `runEvalCli` support value truncation and redaction. JSON output otherwise
contains cases, outputs, metadata, and error details, so redact sensitive data before writing it to
shared CI logs.

## Public Areas

- `agent`: typed Agent runtime, retries, and stream events
- `agent/interactions`: browser-safe interaction contracts, schemas, assertions, and parsers
- `tool`: typed tool creation and tool sets
- `completion`: direct completion helpers and provider-neutral model contracts
- `memory`: session memory contracts, compaction, and scope-key helpers
- `extractor`: schema-first structured extraction
- `pipeline`: typed sequential and parallel workflows
- `embeddings`: embedding helpers and document embedding utilities
- `vector-store`: in-memory vector search and vector search tools
- `streaming`: normalized stream helpers
- `mcp`: lightweight MCP tool and server registration contracts used by Agent
- `skills`: local skill loading
- `observability`: observer interfaces for runs, generations, and tool calls
- `context`: input token breakdown of an assembled request
- `evals`: evaluation helpers and reporters
- `redaction`: PII patterns and deep value redaction shared by observability adapters
- `documents`: deterministic in-memory text chunking
- `speech-generation`, `image-generation`, `transcription`: provider-neutral media interfaces
- `ui`: typed generative UI declarations (`defineUITool`, `createUITool` with `formatModelOutput`
  and `requiresResponse`), flat composed layouts (`defineComposeUITool`, `createComposeUITool`),
  data bindings & declarative checks, progressive partial-JSON streaming (`parsePartialComposedUITree`),
  mutable UI surfaces (`applyUISurfaceEvent`), catalog negotiation (`createUICatalogMetadata`,
  `filterToolsForUICatalog`), and A2UI v1.0 interop (`a2uiToAnviaSurfaceEvents`,
  `anviaSurfaceToA2UIMessages`)

## Development

```sh
bun --filter @anvia/core typecheck
bun --filter @anvia/core test
bun --filter @anvia/core build
```

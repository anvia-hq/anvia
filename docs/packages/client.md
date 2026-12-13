# @anvia/client guide

[Package overview](../../packages/client/README.md)

Framework-neutral client protocol, transports, message conversion, and stream state for Anvia.

`@anvia/core` owns native completion and Agent events. `@anvia/client` owns the public wire boundary:

```ts
import { completionToClientStream, parseClientStreamRequest } from "@anvia/client";
import { streamCompletion } from "@anvia/core";

const request = parseClientStreamRequest(await httpRequest.json());
if (request.type !== "messages") throw new Error("This endpoint does not resume interactions.");
const events = completionToClientStream({
  events: streamCompletion({ model, messages: request.messages }),
});
```

The request carries core `Message[]`; client-side `UIMessage[]` never crosses the server boundary.
The response uses `ClientStreamEvent` records inside an always-framed `anvia.client.v3` stream.
Agent endpoints accept either a `messages` request or an `interaction_response` request, while
keeping the matching `AgentContinuation` exclusively on the server.
Agent interaction wire contracts come from the browser-safe `@anvia/core/agent/interactions`
subpath; importing Client does not load the Agent runtime or its infrastructure dependencies.

## Bun

Bun 1.3.14 is the currently tested and supported runtime baseline:

```sh
bun add @anvia/client @anvia/core
```

Compatibility tests cover framed JSONL and SSE consumption, resumable client streams, fetch
cancellation, and installation from packed package artifacts.

## Public API

- `completionToClientStream({ events, ...options })` adapts native completion events.
- `agentToClientStream({ events, ...options })` adapts native Agent events, including nested-agent
  scope.
- `parseClientStreamRequest`, `parseClientStreamEvent`, and `parseClientStreamFrame` validate public
  input at runtime.
- `createHttpClientTransport(options)` consumes framed JSONL or SSE responses and validates the
  protocol header, frame order, stream identity, and event IDs.
- `createDirectClientTransport({ handler })` provides the same framed contract without HTTP.
- `messagesToUIMessages` and `uiMessagesToMessages` explicitly convert server messages and UI
  state.
- `applyClientStreamEvent(messages, event)` applies canonical events to `UIMessage[]` state.
- `parseUIMessage` and `parseUIMessages` validate externally loaded UI state.

Repeated `generation_start` events for an unfinished turn emit `message_reset` with
the existing `messageId`. Apply it before new deltas to discard the failed attempt's
parts and metadata. Completed messages remain intact. Custom reducers must handle this
event, and server and frontend Client packages must be upgraded together.

Tool-call start, delta, and end events are automatic when the provider exposes streamed arguments.
`UIToolMessagePart` states are exact: `input-streaming` carries raw partial text,
`input-available` carries parsed JSON input, and terminal `output-available` or `error` parts retain
that input with their result. `uiMessagesToMessages()` rejects partial calls instead of replaying
incomplete JSON or inventing empty arguments.
Errors are masked by default. Use `mapError` only at the server adapter boundary when an application
intentionally exposes a safe error shape. Non-JSON outputs require an explicit `mapOutput`; returning
`undefined` intentionally omits the output, while returning `null` exposes JSON `null`.

`UIMessage.metadata` remains application-owned and round-trips unchanged. Runtime details such as
run ID, usage, context usage, status, and trace correlation are stored separately in
`UIMessage.generation`. Converting persisted core messages hydrates per-generation usage and context
usage into that UI field and restores persisted sources as UI message parts while preserving the
original metadata.

Application-specific stream data is explicit and schema-validated:

```ts
type AppData = {
  citation_preview: { title: string; url: string };
};

const transport = createHttpClientTransport<ClientStreamRequest, AppData>({
  endpoint: "/api/chat",
  dataSchemas: {
    citation_preview: citationPreviewSchema,
  },
});
```

Low-level generic JSONL/SSE readers and event transports are available from
`@anvia/client/transport`. They do not imply the Anvia client protocol; use them only for endpoints
that intentionally expose a different event contract.

## Generative UI Surfaces & Catalog Negotiation

Mutable UI surfaces ride on `anvia.client.v3` `data` events (`ANVIA_UI_SURFACE_EVENT = "anvia.ui.surface"`
and `A2UI_DATA_EVENT = "a2ui"`):

- `extractUISurfacesFromMessages(messages)` reduces persisted surface and A2UI data parts into live
  `Map<string, UISurfaceState>`.
- `applyClientStreamEventToSurfaces(surfaces, event)` applies transient or persisted `data` events
  incrementally during streaming.
- `extractToolOutputsFromMessages(messages)` indexes completed tool outputs by `toolCallId` for
  `{ $refToolCallId, path? }` composed UI bindings.
- `createUICatalogMetadata(catalog)` / `readUICatalogFromMetadata(metadata)` advertise and read
  supported client UI capabilities in request metadata.

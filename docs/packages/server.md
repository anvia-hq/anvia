# @anvia/server guide

[Package overview](../../packages/server/README.md)

Server response helpers for the Anvia client protocol and explicitly generic event streams.

## Bun

Bun 1.3.14 is the currently tested and supported runtime baseline:

```sh
bun add @anvia/server @anvia/client
```

Compatibility tests run these helpers through `Bun.serve`, covering framed JSONL and SSE,
resumable replay, cancellation cleanup, and installation from packed package artifacts.

## Client protocol responses

Adapt native runtime events at the server boundary, then frame them for the client:

```ts
import { completionToClientStream, parseClientStreamRequest } from "@anvia/client";
import { streamCompletion } from "@anvia/core";
import { createClientStreamResponse } from "@anvia/server";

const body = parseClientStreamRequest(await request.json());
if (body.type !== "messages") throw new Error("This completion endpoint accepts messages only.");
const events = completionToClientStream({
  events: streamCompletion({ model, messages: body.messages }),
});

return createClientStreamResponse({ events }); // JSONL by default
```

`createClientStreamResponse({ events, ...options })` always emits `stream_start`, ordered
`stream_event` frames, and `stream_end`, and sets
`x-anvia-stream-protocol: anvia.client.v3`. Use `format: "sse"` for SSE framing.

For resumable streams, pass `{ resumable: { streamId, store } }` when creating the response and
call `resumeClientStreamResponse({ streamId, after, store })` for a resume request.

Both resume response helpers validate `after` as a nonnegative safe integer, defaulting to zero
when it is omitted. Negative, fractional, non-number, and unsafe values return HTTP 400 JSON
with `error.code: "invalid_resumable_after"` instead of opening a stream. Use the exported
`parseResumableAfter(value)` to apply the same validation in a route. It throws
`InvalidResumableAfterError`, whose `code`, `status`, and `value` describe the failure;
`resumeAfterErrorResponse(error)` formats that error as the same JSON response.
`resumeStreamEvents()` throws the typed error before yielding any envelopes.

Cross-origin pages can read the protocol header only when you also send
`access-control-expose-headers: x-anvia-stream-protocol`. Without it, `createHttpClientTransport`
rejects the response. See [Desktop apps](../guides/desktop.md) for Electron and Electrobun setups.

## Generic event responses

`createEventStreamResponse({ events, ...options })` and `resumeEventStreamResponse(options)` are
separate, generic helpers. They serialize the event type supplied by the application and do not
claim that it is the Anvia client protocol.

The lower-level exports are:

- `createJsonlStream({ events, ...options })`
- `createSseStream({ events, ...options })`
- `createResumableStream({ events, ...options })`
- `resumeStreamEvents(options)`
- `createMemoryResumableStreamStore(options?)`

`MemoryResumableStreamStoreOptions` exposes `closedStreamTtlMs` (default 600000) and
`maxClosedStreams` (default 1000), both clamped to at least 1. Closed streams expire lazily on
the next open, subscribe, status, or close call; the oldest closed streams are removed when
the cap is exceeded. Running streams are never evicted. Resuming an evicted stream reports
`missing`, so configure retention to cover the reconnection window your application needs.

There are no compatibility aliases for the removed ambiguous response APIs.

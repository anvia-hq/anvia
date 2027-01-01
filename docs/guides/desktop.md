# Desktop apps: Electron and Electrobun

`@anvia/server`, `@anvia/client`, and `@anvia/react` run in desktop apps without a desktop-specific
adapter. Run the model in the main process, where provider credentials stay out of the page, and
render `@anvia/react` in the window. What you choose is how the two talk:

| Host                     | Recommended transport                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------- |
| Electron                 | [A custom scheme](#electron-custom-scheme). No port, no CORS, relative endpoints work. |
| Electron, without `app:` | [IPC](#ipc). Works from any page origin, including `file://`.                          |
| Electrobun               | [A loopback server](#electrobun-loopback-server) on `127.0.0.1`.                       |

These recipes were checked on Windows with Electron 45.8.3 and Electrobun 2.0.8 (Bun, WebView2).
Test macOS, Linux, and Electrobun's CEF renderer yourself before you ship on them: each webview
engine applies its own rules to custom schemes.

Keys bundled with a desktop app can be extracted by anyone who installs it. Ask users for their own
key, or keep the key on a server you run and call that server from the main process.

## The chat handler

The custom scheme and the loopback server share one Web `Request` to `Response` handler. `model` is
any completion model from a provider package.

```ts
import { completionToClientStream, parseClientStreamRequest } from "@anvia/client";
import { streamCompletion } from "@anvia/core";
import { createClientStreamResponse } from "@anvia/server";
import { model } from "./model";

export async function handleChat(
  request: Request,
  abortSignal: AbortSignal = request.signal,
): Promise<Response> {
  const body = parseClientStreamRequest(await request.json());
  if (body.type !== "messages") return new Response("Unsupported request.", { status: 400 });

  const events = completionToClientStream({
    events: streamCompletion({ model, messages: body.messages, abortSignal }),
  });
  return createClientStreamResponse({ events });
}
```

## Electron: custom scheme

`protocol.handle` streams the `Response` from `@anvia/server` straight to the page.

```ts
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, net, protocol } from "electron";
import { handleChat } from "./chat";

const rendererDir = join(import.meta.dirname, "renderer");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

app.whenReady().then(async () => {
  protocol.handle("app", async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/chat") {
      const run = new AbortController();
      const response = await handleChat(request, run.signal);
      const abortOnCancel: Transformer & { cancel(): void } = { cancel: () => run.abort() };
      const body = response.body?.pipeThrough(new TransformStream(abortOnCancel));
      return new Response(body, response);
    }

    const file = resolve(rendererDir, `.${decodeURIComponent(pathname)}`);
    const path = relative(rendererDir, file);
    if (path === "" || path.startsWith("..") || isAbsolute(path)) {
      return new Response("Not found", { status: 404 });
    }
    return net.fetch(pathToFileURL(file).href);
  });

  const window = new BrowserWindow();
  await window.loadURL("app://bundle/index.html");
});
```

The renderer is the same as on the web, including the relative endpoint:

```tsx
const transport = createHttpClientTransport({ endpoint: "/api/chat" });
const chat = useChat({ transport });
```

Electron does not abort `request.signal` when the page stops a request; it only cancels the response
body. `abortOnCancel` passes that on, so `stop()` also ends a model that has not produced a token yet.

`registerSchemesAsPrivileged` must run before the app is ready. Without `stream` and
`supportFetchAPI`, the page cannot read the response as a stream.

## Electrobun: loopback server

A `views://` page has no server behind it, so relative endpoints fail. Serve the handler on
`127.0.0.1` and hand the page the address over RPC. Any program or web page on the computer can
reach a loopback port, so require a token that changes on every launch.

Main process:

```ts
import { BrowserView, BrowserWindow, type RPCSchema } from "electrobun/main";
import { handleChat } from "./chat";

export type AppRPC = {
  bun: RPCSchema<{
    requests: { chatServer: { params: {}; response: { endpoint: string; token: string } } };
    messages: {};
  }>;
  webview: RPCSchema<{ requests: {}; messages: {} }>;
};

const token = crypto.randomUUID();
const cors = {
  "access-control-allow-origin": "views://mainview",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "POST",
  "access-control-expose-headers": "x-anvia-stream-protocol",
};

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 0,
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.headers.get("authorization") !== `Bearer ${token}`) {
      return new Response("Unauthorized", { status: 401, headers: cors });
    }

    const response = await handleChat(request);
    for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
    return response;
  },
});

const rpc = BrowserView.defineRPC<AppRPC>({
  handlers: {
    requests: {
      chatServer: () => ({ endpoint: `http://127.0.0.1:${server.port}/api/chat`, token }),
    },
    messages: {},
  },
});

new BrowserWindow({ title: "Chat", url: "views://mainview/index.html", rpc });
```

Page:

```ts
import { createHttpClientTransport } from "@anvia/client";
import { Electroview } from "electrobun/view";
import type { AppRPC } from "../bun/index";

const rpc = Electroview.defineRPC<AppRPC>({ handlers: { requests: {}, messages: {} } });
new Electroview({ rpc });

const { endpoint, token } = await rpc.request.chatServer({});
export const transport = createHttpClientTransport({
  endpoint,
  headers: { authorization: `Bearer ${token}` },
});
```

`idleTimeout: 0` matters: by default Bun closes a connection after 10 seconds without data, which
cuts off a model that is still thinking.

The same server works for Electron. Use the page's own origin, such as `app://bundle`, in
`access-control-allow-origin`.

## IPC

`createDirectClientTransport` runs the client protocol over any channel, so you can skip HTTP. An
async iterable cannot cross Electron's `contextBridge`, so send events through a callback and rebuild
the stream in the page.

Main process:

```ts
import { completionToClientStream, parseClientStreamRequest } from "@anvia/client";
import { streamCompletion } from "@anvia/core";
import { ipcMain } from "electron";
import { model } from "./model";

const runs = new Map<string, AbortController>();

ipcMain.on("chat:cancel", (_event, id: string) => runs.get(id)?.abort());
ipcMain.on("chat:start", async (event, id: string, input: unknown) => {
  const run = new AbortController();
  const send = (message: unknown) => {
    if (!event.sender.isDestroyed()) event.sender.send(`chat:${id}`, message);
  };
  runs.set(id, run);
  try {
    const body = parseClientStreamRequest(input);
    if (body.type !== "messages") throw new Error("Unsupported request.");

    const events = completionToClientStream({
      events: streamCompletion({ model, messages: body.messages, abortSignal: run.signal }),
    });
    for await (const data of events) send({ type: "event", event: data });
    send({ type: "end" });
  } catch {
    send({ type: "error" });
  } finally {
    runs.delete(id);
  }
});
```

Preload script:

```js
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("chatBridge", {
  start(request, onMessage) {
    const id = crypto.randomUUID();
    const listener = (_event, message) => onMessage(message);
    ipcRenderer.on(`chat:${id}`, listener);
    ipcRenderer.send("chat:start", id, request);
    return () => {
      ipcRenderer.off(`chat:${id}`, listener);
      ipcRenderer.send("chat:cancel", id);
    };
  },
});
```

Page:

```ts
import {
  type ClientStreamEvent,
  type ClientStreamRequest,
  createDirectClientTransport,
} from "@anvia/client";

type ChatMessage = { type: "event"; event: ClientStreamEvent } | { type: "end" | "error" };

declare const chatBridge: {
  start(request: ClientStreamRequest, onMessage: (message: ChatMessage) => void): () => void;
};

export const transport = createDirectClientTransport({
  async *handler({ request, abortSignal }) {
    let stop = () => {};
    const reader = new ReadableStream<ClientStreamEvent>({
      start(controller) {
        stop = chatBridge.start(request, (message) => {
          if (message.type === "event") controller.enqueue(message.event);
          else if (message.type === "end") controller.close();
          else controller.error(new Error("The chat run failed."));
        });
      },
      cancel: () => stop(),
    }).getReader();
    const cancel = () => void reader.cancel();
    abortSignal?.addEventListener("abort", cancel, { once: true });
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally {
      abortSignal?.removeEventListener("abort", cancel);
      stop();
    }
  },
});
```

The page side also works in Electrobun: implement `start` with RPC messages instead of
`ipcRenderer`. Direct transports do not support resume cursors.

## Differences from a web page

- **`Expected x-anvia-stream-protocol`** from the client means CORS hid the response header, not that
  the server is wrong. Add `access-control-expose-headers: x-anvia-stream-protocol`. Some webviews
  let it through anyway, so send it even if your app works without it.
- **`SandboxTerminal` and `SandboxDesktop`** resolve a relative `url` against the page, and
  WebSockets reject `app:`, `file:`, and `views:`. Pass an absolute `ws:`, `wss:`, `http:`, or
  `https:` URL.
- **`DurableClient`** accepts only `http:` and `https:` endpoints. Use the loopback server.
- **Images in Markdown** load from `http:`, `https:`, and relative URLs. Addresses such as
  `app://bundle/chart.png` are removed as unsafe; with a custom scheme, use `/chart.png` instead.

## CommonJS main processes

`@anvia/core`, `@anvia/server`, and `@anvia/client` can be loaded with `require()` in Electron
versions that ship Node.js 22.12 or newer. Releases before this was supported fail with
`ERR_PACKAGE_PATH_NOT_EXPORTED`; load those with `await import()`. A sandboxed preload script can
only `require` Electron's own modules, so keep Anvia imports in the main process and the page.

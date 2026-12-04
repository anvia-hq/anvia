import { upgradeWebSocket } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context, Hono } from "hono";
import type { WSContext, WSEvents } from "hono/ws";
import { WebSocket } from "ws";
import type {
  StudioSandboxViewConnection,
  StudioSandboxViewControlLease,
  StudioSandboxViewRegistration,
  StudioSandboxViewStream,
} from "../types";
import { errorResponse } from "./http";
import type { StudioSandboxRegistry, StudioSandboxRegistryEntry } from "./sandboxes";

const minLeaseTimeoutMs = 5_000;
const maxLeaseTimeoutMs = 120_000;
const maxPendingWebSocketBytes = 1024 * 1024;

type ResolvedView = {
  entry: StudioSandboxRegistryEntry;
  view: StudioSandboxViewRegistration;
  /** Where a published-port source listens. Absent for a source that connects itself. */
  upstream: { host: string; port: number } | undefined;
};

export function registerSandboxViewRoutes(app: Hono, registry: StudioSandboxRegistry): () => void {
  const leases = new Map<string, StudioSandboxViewControlLease>();
  const leaseLocks = new Map<string, Promise<void>>();
  const activeClosers = new Set<() => void>();
  let routesClosed = false;

  const withLeaseLock = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const previous = leaseLocks.get(key) ?? Promise.resolve();
    let releaseLock!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const chained = previous.then(() => current);
    leaseLocks.set(key, chained);
    await previous;
    try {
      return await fn();
    } finally {
      releaseLock();

      if (leaseLocks.get(key) === chained) {
        leaseLocks.delete(key);
      }
    }
  };

  app.get("/sandboxes/:sandboxRef/views/:viewId/control", async (c) => {
    const resolved = await authorizedView(c, registry);

    if (resolved instanceof Response) return resolved;

    const key = viewKey(resolved);
    return withLeaseLock(key, async () => {
      await pruneExpiredLease(leases, key);
      try {
        return c.json(await resolved.view.source.control.snapshot());
      } catch (error) {
        return controlErrorResponse(c, error);
      }
    });
  });

  app.get("/sandboxes/:sandboxRef/views/:viewId/connection", async (c) => {
    const resolved = await authorizedView(c, registry);

    if (resolved instanceof Response) return resolved;

    const response: StudioSandboxViewConnection = {
      sandboxRef: resolved.entry.summary.ref,
      viewId: resolved.view.id,
      protocol: "novnc",
      websocketPath: `/sandboxes/${encodeURIComponent(resolved.entry.summary.ref)}/views/${encodeURIComponent(resolved.view.id)}/ws`,
      authentication:
        resolved.view.authentication.type === "password"
          ? { type: "password", password: resolved.view.authentication.password }
          : { type: "none" },
    };
    c.header("cache-control", "no-store");
    return c.json(response);
  });

  app.post("/sandboxes/:sandboxRef/views/:viewId/control/acquire", async (c) => {
    const resolved = await authorizedView(c, registry);

    if (resolved instanceof Response) return resolved;

    const body = await readControlBody(c);

    if (body instanceof Response) return body;

    const key = viewKey(resolved);
    return withLeaseLock(key, async () => {
      if (routesClosed) {
        return errorResponse(c, 503, "service_unavailable", "Anvia Studio is shutting down");
      }

      await pruneExpiredLease(leases, key);

      if (leases.has(key)) {
        return errorResponse(c, 409, "conflict", "Browser view is already controlled");
      }

      try {
        const lease = await resolved.view.source.control.acquireHumanControl({
          ownerId: body.ownerId,
          leaseTimeoutMs: body.leaseTimeoutMs,
          abortSignal: c.req.raw.signal,
        });

        if (routesClosed) {
          void Promise.resolve(lease.release()).catch(() => {});
          return errorResponse(c, 503, "service_unavailable", "Anvia Studio is shutting down");
        }

        leases.set(key, lease);
        return c.json(leaseResponse(lease), 201);
      } catch (error) {
        return controlErrorResponse(c, error);
      }
    });
  });

  app.post("/sandboxes/:sandboxRef/views/:viewId/control/renew", async (c) => {
    const resolved = await authorizedView(c, registry);

    if (resolved instanceof Response) return resolved;

    const body = await readLeaseBody(c);

    if (body instanceof Response) return body;

    const key = viewKey(resolved);
    return withLeaseLock(key, async () => {
      await pruneExpiredLease(leases, key);
      const lease = leases.get(key);

      if (lease === undefined || lease.id !== body.leaseId) {
        return errorResponse(c, 409, "conflict", "Browser control lease is not active");
      }

      try {
        await lease.renew({ leaseTimeoutMs: body.leaseTimeoutMs });
        return c.json(leaseResponse(lease));
      } catch (error) {
        if (leases.get(key) === lease) {
          leases.delete(key);
        }

        return controlErrorResponse(c, error);
      }
    });
  });

  app.post("/sandboxes/:sandboxRef/views/:viewId/control/release", async (c) => {
    const resolved = await authorizedView(c, registry);

    if (resolved instanceof Response) return resolved;

    const body = await readReleaseBody(c);

    if (body instanceof Response) return body;

    const key = viewKey(resolved);
    return withLeaseLock(key, async () => {
      const lease = leases.get(key);

      if (lease === undefined || lease.id !== body.leaseId) {
        return errorResponse(c, 409, "conflict", "Browser control lease is not active");
      }

      try {
        await lease.release();
      } catch (error) {
        return controlErrorResponse(c, error);
      }

      if (leases.get(key) === lease) {
        leases.delete(key);
      }

      return c.json({ released: true });
    });
  });

  app.get("/sandboxes/:sandboxRef/views/:viewId/ws", async (c) => {
    const resolved = await authorizedView(c, registry);

    if (resolved instanceof Response) return resolved;

    if (routesClosed) {
      return errorResponse(c, 503, "service_unavailable", "Anvia Studio is shutting down");
    }

    if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
      return errorResponse(c, 400, "bad_request", "WebSocket upgrade required");
    }

    const { source } = resolved.view;
    const isClosed = () => routesClosed;
    const events =
      "connect" in source
        ? createStreamEvents(source.connect, activeClosers, isClosed)
        : createProxyEvents(upstreamUrl(resolved), activeClosers, isClosed);
    return upgradeWebSocket(c, events, { onError: () => undefined });
  });

  return () => {
    routesClosed = true;
    for (const lease of leases.values()) void Promise.resolve(lease.release()).catch(() => {});
    leases.clear();
    for (const closeConnection of activeClosers) closeConnection();
    activeClosers.clear();
  };
}

/** Bridge the viewer's WebSocket to a connection the source opened itself, byte for byte. */
function createStreamEvents(
  connect: (options: { abortSignal?: AbortSignal }) => Promise<StudioSandboxViewStream>,
  activeClosers: Set<() => void>,
  isRoutesClosed: () => boolean,
): WSEvents {
  const abort = new AbortController();
  let opening: Promise<StudioSandboxViewStream | undefined> = Promise.resolve(undefined);
  let closed = false;
  let pendingBytes = 0;
  let writes: Promise<void> = Promise.resolve();
  let downstreamRef: WSContext | undefined;

  const teardown = (closeCode?: number, closeReason?: string) => {
    if (closed) return;

    closed = true;
    activeClosers.delete(closeForShutdown);
    abort.abort();
    void opening.then((stream) => {
      stream?.close();
    });

    if (closeCode !== undefined && downstreamRef !== undefined) {
      downstreamRef.close(closeCode, closeReason ?? "");
    }
  };

  const closeForShutdown = () => {
    teardown(1001, "Studio closed");
  };

  return {
    onOpen(_event: Event, downstream: WSContext) {
      downstreamRef = downstream;

      if (closed || isRoutesClosed()) {
        closed = true;
        downstream.close(1001, "Studio closed");
        return;
      }

      activeClosers.add(closeForShutdown);
      opening = connect({ abortSignal: abort.signal }).then(
        (stream) => {
          if (closed || isRoutesClosed()) {
            stream.close();
            teardown(1001, "Studio closed");
            return undefined;
          }

          const onExit = () => {
            teardown(1000, "Desktop connection ended");
          };
          void stream.exit.then(onExit, onExit);
          void (async () => {
            try {
              for await (const chunk of stream.output) {
                if (closed) break;

                downstream.send(chunk.slice());
              }
            } catch {}
          })();
          return stream;
        },
        () => {
          teardown(1011, "noVNC upstream failed");
          return undefined;
        },
      );
    },
    onMessage(event, downstream) {
      if (closed) return;

      void normalizeWebSocketMessage(event.data)
        .then((message) => {
          if (closed) return;

          if (typeof message === "string") {
            downstream.close(1003, "Unsupported noVNC message");
            return;
          }

          pendingBytes += message.byteLength;

          if (pendingBytes > maxPendingWebSocketBytes) {
            downstream.close(1009, "Pending noVNC messages exceeded the limit");
            return;
          }

          writes = writes.then(async () => {
            try {
              if (closed) return;

              await (await opening)?.write(message);
            } catch {
            } finally {
              pendingBytes -= message.byteLength;
            }
          });
        })
        .catch(() => downstream.close(1003, "Unsupported noVNC message"));
    },
    onClose() {
      teardown();
    },
    onError() {
      teardown();
    },
  };
}

function upstreamUrl(resolved: ResolvedView): string {
  const { host, port } = resolved.upstream ?? { host: "127.0.0.1", port: 0 };
  return `ws://${hostForUrl(host)}:${port}/websockify`;
}

function createProxyEvents(
  upstreamUrl: string,
  activeClosers: Set<() => void>,
  isRoutesClosed: () => boolean,
): WSEvents {
  let upstream: WebSocket | undefined;
  let downstreamRef: WSContext | undefined;
  let closed = false;
  let pendingBytes = 0;
  const pending: Array<string | Uint8Array> = [];

  const closeUpstream = (code: number, reason: string) => {
    const socket = upstream;
    upstream = undefined;

    if (socket === undefined) return;

    if (socket.readyState === WebSocket.CONNECTING) {
      socket.terminate();
    } else if (socket.readyState === WebSocket.OPEN) {
      socket.close(code, reason);
    }
  };

  const teardown = (
    upstreamCode: number,
    upstreamReason: string,
    downstreamCode?: number,
    downstreamReason?: string,
  ) => {
    if (closed) return;

    closed = true;
    activeClosers.delete(closeForShutdown);
    pending.length = 0;
    pendingBytes = 0;
    closeUpstream(upstreamCode, upstreamReason);

    if (downstreamCode !== undefined && downstreamRef !== undefined) {
      downstreamRef.close(downstreamCode, downstreamReason ?? "");
    }
  };

  const closeForShutdown = () => {
    teardown(1001, "Studio closed", 1001, "Studio closed");
  };

  return {
    onOpen(_event: Event, downstream: WSContext) {
      downstreamRef = downstream;

      if (closed || isRoutesClosed()) {
        closed = true;
        downstream.close(1001, "Studio closed");
        return;
      }

      activeClosers.add(closeForShutdown);
      const protocols =
        downstream.protocol === null || downstream.protocol.length === 0
          ? undefined
          : [downstream.protocol];
      const socket = new WebSocket(upstreamUrl, protocols, {
        headers: { origin: "http://127.0.0.1" },
      });
      upstream = socket;
      socket.binaryType = "arraybuffer";
      socket.once("open", () => {
        if (closed) {
          closeUpstream(1001, "Studio closed");
          return;
        }

        for (const message of pending) socket.send(message);
        pending.length = 0;
        pendingBytes = 0;
      });
      socket.on("message", (data, isBinary) => {
        if (closed) return;

        const value = isBinary ? Uint8Array.from(Buffer.from(data as never)) : data.toString();
        downstream.send(value);
      });
      socket.once("close", (code, reason) => {
        teardown(1000, "", normalizeCloseCode(code), reason.toString("utf8").slice(0, 123));
      });
      socket.on("error", () => {
        teardown(1011, "noVNC upstream failed", 1011, "noVNC upstream failed");
      });
    },
    onMessage(event, downstream) {
      if (closed) return;

      void normalizeWebSocketMessage(event.data)
        .then((message) => {
          if (closed) return;

          if (upstream?.readyState === WebSocket.OPEN) {
            upstream.send(message);
            return;
          }

          if (upstream !== undefined && upstream.readyState !== WebSocket.CONNECTING) {
            return;
          }

          pendingBytes +=
            typeof message === "string" ? Buffer.byteLength(message) : message.byteLength;

          if (pendingBytes > maxPendingWebSocketBytes) {
            downstream.close(1009, "Pending noVNC messages exceeded the limit");
            return;
          }

          pending.push(message);
        })
        .catch(() => downstream.close(1003, "Unsupported noVNC message"));
    },
    onClose() {
      teardown(1000, "Viewer disconnected");
    },
    onError() {
      teardown(1011, "Viewer connection failed");
    },
  };
}

async function authorizedView(
  c: Context,
  registry: StudioSandboxRegistry,
): Promise<ResolvedView | Response> {
  const entry = registry.get(c.req.param("sandboxRef") ?? "");

  if (entry === undefined) return errorResponse(c, 404, "not_found", "Sandbox not found");

  const view = entry.views.get(c.req.param("viewId") ?? "");

  if (view === undefined) return errorResponse(c, 404, "not_found", "Sandbox view not found");

  if (!(await authorize(c, entry, view))) {
    return errorResponse(c, 403, "forbidden", "Sandbox view access denied");
  }

  if ("connect" in view.source) return { entry, view, upstream: undefined };

  const { containerPort } = view.source;
  const published = entry.inspector.publishedPorts?.find(
    (port) =>
      port.containerPort === containerPort &&
      port.protocol === "tcp" &&
      Number.isInteger(port.hostPort) &&
      port.hostPort >= 1 &&
      port.hostPort <= 65535 &&
      isLoopbackAddress(port.host),
  );

  if (published === undefined) {
    return errorResponse(c, 503, "internal_error", "Sandbox view port is unavailable");
  }

  return { entry, view, upstream: { host: published.host, port: published.hostPort } };
}

async function authorize(
  c: Context,
  entry: StudioSandboxRegistryEntry,
  view: StudioSandboxViewRegistration,
): Promise<boolean> {
  if (view.access.mode === "authorize") {
    try {
      return (
        (await view.access.authorize({
          request: c.req.raw,
          sandboxRef: entry.summary.ref,
          viewId: view.id,
        })) === true
      );
    } catch {
      return false;
    }
  }

  let remoteAddress: string;
  try {
    const address = getConnInfo(c).remote.address;

    if (address === undefined) return false;

    remoteAddress = address;
  } catch {
    return false;
  }

  if (!isLoopbackAddress(remoteAddress)) return false;

  const expectedOrigin = new URL(c.req.url).origin;
  const origin = c.req.header("origin");
  return (
    origin === expectedOrigin ||
    (origin === undefined && c.req.header("sec-fetch-site") === "same-origin")
  );
}

async function readControlBody(
  c: Context,
): Promise<{ ownerId: string; leaseTimeoutMs: number } | Response> {
  const body = await readJsonObject(c);

  if (body instanceof Response) return body;

  if (typeof body.ownerId !== "string" || body.ownerId.length === 0 || body.ownerId.length > 200) {
    return errorResponse(c, 400, "bad_request", "ownerId must be a non-empty string");
  }

  if (!isLeaseTimeout(body.leaseTimeoutMs)) {
    return errorResponse(c, 400, "bad_request", "leaseTimeoutMs is outside the allowed range");
  }

  return { ownerId: body.ownerId, leaseTimeoutMs: body.leaseTimeoutMs };
}

async function readLeaseBody(
  c: Context,
): Promise<{ leaseId: string; leaseTimeoutMs: number } | Response> {
  const body = await readJsonObject(c);

  if (body instanceof Response) return body;

  if (typeof body.leaseId !== "string" || body.leaseId.length === 0) {
    return errorResponse(c, 400, "bad_request", "leaseId must be a non-empty string");
  }

  if (!isLeaseTimeout(body.leaseTimeoutMs)) {
    return errorResponse(c, 400, "bad_request", "leaseTimeoutMs is outside the allowed range");
  }

  return { leaseId: body.leaseId, leaseTimeoutMs: body.leaseTimeoutMs };
}

async function readReleaseBody(c: Context): Promise<{ leaseId: string } | Response> {
  const body = await readJsonObject(c);

  if (body instanceof Response) return body;

  if (typeof body.leaseId !== "string" || body.leaseId.length === 0) {
    return errorResponse(c, 400, "bad_request", "leaseId must be a non-empty string");
  }

  return { leaseId: body.leaseId };
}

async function readJsonObject(c: Context): Promise<Record<string, unknown> | Response> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return errorResponse(c, 400, "bad_request", "Request body must be valid JSON");
  }
  return isRecord(body)
    ? body
    : errorResponse(c, 400, "bad_request", "Request body must be an object");
}

function controlErrorResponse(c: Context, error: unknown): Response {
  if (isRecord(error) && error.code === "human_controlled") {
    return errorResponse(c, 409, "conflict", "Browser view is already controlled");
  }

  if (isRecord(error) && error.code === "invalid_state") {
    return errorResponse(c, 409, "conflict", "Browser control lease is no longer active");
  }

  if (isRecord(error) && error.code === "sandbox_unavailable") {
    return errorResponse(
      c,
      503,
      "service_unavailable",
      "The sandbox is not connected. Start its daemon and try again.",
    );
  }

  return errorResponse(c, 500, "internal_error", "Sandbox view operation failed");
}

function leaseResponse(lease: StudioSandboxViewControlLease) {
  return { id: lease.id, ownerId: lease.ownerId, expiresAt: lease.expiresAt };
}

async function pruneExpiredLease(
  leases: Map<string, StudioSandboxViewControlLease>,
  key: string,
): Promise<void> {
  const lease = leases.get(key);

  if (lease !== undefined && Date.parse(lease.expiresAt) <= Date.now()) {
    await Promise.resolve(lease.release()).catch(() => {});

    if (leases.get(key) === lease) {
      leases.delete(key);
    }
  }
}

function viewKey(resolved: ResolvedView): string {
  return `${resolved.entry.summary.ref}\0${resolved.view.id}`;
}

function isLeaseTimeout(value: unknown): value is number {
  return (
    Number.isSafeInteger(value) &&
    Number(value) >= minLeaseTimeoutMs &&
    Number(value) <= maxLeaseTimeoutMs
  );
}

const LOOPBACK_IPV4_PATTERN = /^127(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

function isLoopbackAddress(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  const mappedIpv4 = normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
  return (
    normalized === "localhost" || normalized === "::1" || LOOPBACK_IPV4_PATTERN.test(mappedIpv4)
  );
}

function hostForUrl(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}

async function normalizeWebSocketMessage(
  value: unknown,
): Promise<string | Uint8Array<ArrayBuffer>> {
  if (typeof value === "string") return value;

  if (value instanceof ArrayBuffer) return Uint8Array.from(new Uint8Array(value));

  if (ArrayBuffer.isView(value)) {
    return Uint8Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  }

  if (value instanceof Blob) return Uint8Array.from(new Uint8Array(await value.arrayBuffer()));

  throw new TypeError("Unsupported noVNC WebSocket message type.");
}

function normalizeCloseCode(code: number): number {
  return code >= 1000 && code <= 4999 && code !== 1004 && code !== 1005 && code !== 1006
    ? code
    : 1001;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

import { isJsonValue } from "../completion/json";
import type { JsonObject, JsonValue } from "../completion/types";
import type { ToolCallContext } from "../tool/tool";
import type { ComposedUINode } from "./compose-ui";
import { hasForbiddenPointerSegment, setJsonPointer } from "./data-binding";

export const ANVIA_UI_SURFACE_EVENT = "anvia.ui.surface" as const;

export type UISurfaceNode = ComposedUINode | { id: string; kind: string; [key: string]: unknown };

export type UISurfaceCreateEvent = {
  op: "create";
  surfaceId: string;
  rootId: string;
  nodes: readonly UISurfaceNode[];
  data?: JsonObject | undefined;
  catalogId?: string | undefined;
};

export type UISurfaceUpdateComponentsEvent = {
  op: "update_components";
  surfaceId: string;
  rootId?: string | undefined;
  nodes: readonly UISurfaceNode[];
};

export type UISurfaceUpdateDataEvent = {
  op: "update_data";
  surfaceId: string;
  path?: string | undefined;
  value: JsonValue;
};

export type UISurfaceDeleteEvent = {
  op: "delete";
  surfaceId: string;
};

export type UISurfaceEvent =
  | UISurfaceCreateEvent
  | UISurfaceUpdateComponentsEvent
  | UISurfaceUpdateDataEvent
  | UISurfaceDeleteEvent;

export type UISurfaceState = Readonly<{
  surfaceId: string;
  rootId: string;
  nodes: readonly UISurfaceNode[];
  data: JsonObject;
  catalogId?: string | undefined;
}>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isSurfaceNodeRecord(value: unknown): value is UISurfaceNode {
  return (
    isPlainObject(value) &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.kind === "string" &&
    value.kind.length > 0
  );
}

export function isUISurfaceEvent(value: unknown): value is UISurfaceEvent {
  if (!isPlainObject(value)) {
    return false;
  }

  if (typeof value.surfaceId !== "string" || value.surfaceId.length === 0) {
    return false;
  }

  switch (value.op) {
    case "create":
      return (
        typeof value.rootId === "string" &&
        value.rootId.length > 0 &&
        Array.isArray(value.nodes) &&
        value.nodes.every(isSurfaceNodeRecord) &&
        (value.data === undefined || isPlainObject(value.data)) &&
        (value.catalogId === undefined || typeof value.catalogId === "string")
      );
    case "update_components":
      return (
        Array.isArray(value.nodes) &&
        value.nodes.every(isSurfaceNodeRecord) &&
        (value.rootId === undefined ||
          (typeof value.rootId === "string" && value.rootId.length > 0))
      );
    case "update_data":
      return (
        "value" in value &&
        value.value !== undefined &&
        (value.path === undefined ||
          (typeof value.path === "string" && !hasForbiddenPointerSegment(value.path)))
      );
    case "delete":
      return true;
    default:
      return false;
  }
}

export function createUISurfaceDataEvent(event: UISurfaceEvent): {
  name: typeof ANVIA_UI_SURFACE_EVENT;
  data: JsonObject;
} {
  return {
    name: ANVIA_UI_SURFACE_EVENT,
    data: event as unknown as JsonObject,
  };
}

function stripUndefinedProperties(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (Array.isArray(value)) {
    if (seen.has(value)) return value;

    seen.add(value);
    const cleaned = value.map((item) => stripUndefinedProperties(item, seen));
    seen.delete(value);
    return cleaned;
  }

  if (isPlainObject(value)) {
    if (seen.has(value)) return value;

    seen.add(value);
    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue;

      Object.defineProperty(cleaned, key, {
        value: stripUndefinedProperties(entry, seen),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    seen.delete(value);
    return cleaned;
  }

  return value;
}

/**
 * Emits a live mutable UI surface event directly from a tool handler into the active
 * `agent.stream()` run. Automatically forwarded as a `data` event by `agentToClientStream`.
 * No-op during `agent.generate()` and not persisted/replayed across durable checkpoints.
 */
export async function emitUISurface(
  context: ToolCallContext | undefined,
  event: UISurfaceEvent,
  options?: { transient?: boolean | undefined },
): Promise<void> {
  if (!isUISurfaceEvent(event)) {
    throw new TypeError("Invalid UI surface event.");
  }

  const normalized = stripUndefinedProperties(event);

  if (!isUISurfaceEvent(normalized)) {
    throw new TypeError("Invalid UI surface event.");
  }

  if (!isJsonValue(normalized)) {
    throw new TypeError("UI surface event payload must be a strict JSON value.");
  }

  if (context?.emitData === undefined) return;

  const payload: { name: string; data: JsonValue; transient?: boolean } = {
    name: ANVIA_UI_SURFACE_EVENT,
    data: normalized,
  };

  if (options?.transient !== undefined) {
    payload.transient = options.transient;
  }

  await context.emitData(payload);
}

/**
 * Pure reducer applying a single surface lifecycle event (`create`, `update_components`,
 * `update_data`, or `delete`) to an immutable map of active UI surfaces.
 *
 * For `update_data`, an omitted `path` shallow-merges top-level keys when `value` is an object,
 * while `path: "/"` replaces the root data model object.
 */
export function applyUISurfaceEvent(
  surfaces: ReadonlyMap<string, UISurfaceState>,
  event: UISurfaceEvent,
): Map<string, UISurfaceState> {
  const next = new Map(surfaces);

  switch (event.op) {
    case "create": {
      next.set(event.surfaceId, {
        surfaceId: event.surfaceId,
        rootId: event.rootId,
        nodes: [...event.nodes],
        data: isPlainObject(event.data) ? { ...(event.data as JsonObject) } : {},
        catalogId: event.catalogId,
      });
      return next;
    }

    case "update_components": {
      const existing = next.get(event.surfaceId);

      if (existing === undefined) {
        const rootId = event.rootId ?? event.nodes[0]?.id ?? "root";
        next.set(event.surfaceId, {
          surfaceId: event.surfaceId,
          rootId,
          nodes: [...event.nodes],
          data: {},
        });
        return next;
      }

      const byId = new Map<string, UISurfaceNode>();
      for (const node of existing.nodes) {
        byId.set(node.id, node);
      }
      for (const node of event.nodes) {
        byId.set(node.id, node);
      }

      next.set(event.surfaceId, {
        ...existing,
        rootId: event.rootId ?? existing.rootId,
        nodes: [...byId.values()],
      });
      return next;
    }

    case "update_data": {
      const existing = next.get(event.surfaceId);

      if (existing === undefined) return next;

      let nextData: JsonObject = existing.data;

      if (event.path === "/") {
        if (isPlainObject(event.value)) {
          nextData = { ...(event.value as JsonObject) };
        }
      } else if (event.path !== undefined && event.path.length > 0) {
        try {
          nextData = setJsonPointer(existing.data, event.path, event.value);
        } catch {
          return next;
        }
      } else if (isPlainObject(event.value)) {
        nextData = { ...existing.data, ...(event.value as JsonObject) };
      }

      next.set(event.surfaceId, {
        ...existing,
        data: nextData,
      });
      return next;
    }

    case "delete": {
      next.delete(event.surfaceId);
      return next;
    }
  }
}

export function applyUISurfaceEvents(
  surfaces: ReadonlyMap<string, UISurfaceState>,
  events: readonly UISurfaceEvent[],
): Map<string, UISurfaceState> {
  let current = new Map(surfaces);
  for (const event of events) {
    current = applyUISurfaceEvent(current, event);
  }
  return current;
}

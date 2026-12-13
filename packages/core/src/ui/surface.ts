import type { JsonObject, JsonValue } from "../completion/types";
import type { ComposedUINode } from "./compose-ui";
import { setJsonPointer } from "./data-binding";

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

export function isUISurfaceEvent(value: unknown): value is UISurfaceEvent {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const record = value as Record<string, unknown>;

  if (typeof record.surfaceId !== "string" || record.surfaceId.length === 0) {
    return false;
  }

  switch (record.op) {
    case "create":
      return typeof record.rootId === "string" && Array.isArray(record.nodes);
    case "update_components":
      return Array.isArray(record.nodes);
    case "update_data":
      return "value" in record;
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

/**
 * Pure reducer applying a single surface lifecycle event (`create`, `update_components`,
 * `update_data`, or `delete`) to an immutable map of active UI surfaces.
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
        data: event.data ? { ...event.data } : {},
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

      let nextData: JsonObject;

      if (event.path !== undefined && event.path.length > 0 && event.path !== "/") {
        nextData = setJsonPointer(existing.data, event.path, event.value);
      } else if (
        typeof event.value === "object" &&
        event.value !== null &&
        !Array.isArray(event.value)
      ) {
        nextData = { ...existing.data, ...(event.value as JsonObject) };
      } else {
        nextData = existing.data;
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

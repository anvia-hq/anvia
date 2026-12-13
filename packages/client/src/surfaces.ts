import type { JsonValue } from "@anvia/core/completion";
import {
  type A2UIMessage,
  ANVIA_UI_CATALOG_METADATA_KEY,
  ANVIA_UI_SURFACE_EVENT,
  applyA2UIMessages,
  applyUISurfaceEvent,
  applyUISurfaceEvents,
  createUICatalogMetadata,
  createUISurfaceDataEvent,
  isA2UIMessage,
  isUISurfaceEvent,
  readUICatalogFromMetadata,
  type UIClientCatalog,
  type UISurfaceEvent,
  type UISurfaceState,
} from "@anvia/core/ui";
import type { ClientDataMap, ClientMetadata, ClientStreamEvent, UIMessage } from "./types";

export {
  ANVIA_UI_CATALOG_METADATA_KEY,
  ANVIA_UI_SURFACE_EVENT,
  applyA2UIMessages,
  applyUISurfaceEvent,
  applyUISurfaceEvents,
  createUICatalogMetadata,
  createUISurfaceDataEvent,
  isA2UIMessage,
  isUISurfaceEvent,
  readUICatalogFromMetadata,
  type A2UIMessage,
  type UIClientCatalog,
  type UISurfaceEvent,
  type UISurfaceState,
};

export const A2UI_DATA_EVENT = "a2ui" as const;

/**
 * Collects completed tool outputs keyed by `toolCallId` from UI messages so composed UI nodes
 * using `{ $refToolCallId, path? }` bindings resolve without duplicating data in model prompts.
 */
export function extractToolOutputsFromMessages<
  Metadata extends ClientMetadata = ClientMetadata,
  Data extends ClientDataMap = ClientDataMap,
>(messages: readonly UIMessage<Metadata, Data>[]): Map<string, JsonValue> {
  const outputs = new Map<string, JsonValue>();

  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "tool" && part.state === "output-available") {
        outputs.set(part.toolCallId, part.output);
      }
    }
  }

  return outputs;
}

function applyDataPayloadToSurfaces(
  surfaces: ReadonlyMap<string, UISurfaceState>,
  name: string,
  data: unknown,
): ReadonlyMap<string, UISurfaceState> {
  if (name === ANVIA_UI_SURFACE_EVENT) {
    if (isUISurfaceEvent(data)) {
      return applyUISurfaceEvent(surfaces, data);
    }

    if (Array.isArray(data)) {
      const valid = data.filter(isUISurfaceEvent);
      return valid.length > 0 ? applyUISurfaceEvents(surfaces, valid) : surfaces;
    }
  }

  if (name === A2UI_DATA_EVENT) {
    if (isA2UIMessage(data)) {
      return applyA2UIMessages(surfaces, [data]);
    }

    if (Array.isArray(data)) {
      const valid = data.filter(isA2UIMessage);
      return valid.length > 0 ? applyA2UIMessages(surfaces, valid) : surfaces;
    }
  }

  return surfaces;
}

/**
 * Reduces all persisted UI surface (`anvia.ui.surface`) and A2UI (`a2ui`) data parts across
 * `UIMessage[]` into the current map of active surfaces.
 */
export function extractUISurfacesFromMessages<
  Metadata extends ClientMetadata = ClientMetadata,
  Data extends ClientDataMap = ClientDataMap,
>(messages: readonly UIMessage<Metadata, Data>[]): Map<string, UISurfaceState> {
  let surfaces: ReadonlyMap<string, UISurfaceState> = new Map<string, UISurfaceState>();

  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type !== "data") continue;

      surfaces = applyDataPayloadToSurfaces(surfaces, part.name, part.data);
    }
  }

  return surfaces instanceof Map ? surfaces : new Map(surfaces);
}

/**
 * Applies a live `ClientStreamEvent` (`type === "data"`) to a surface map, including transient
 * surface updates that are not persisted into message parts. Returns the original `surfaces`
 * reference unchanged when the event does not modify any surface.
 */
export function applyClientStreamEventToSurfaces<
  Metadata extends ClientMetadata = ClientMetadata,
  Data extends ClientDataMap = ClientDataMap,
>(
  surfaces: ReadonlyMap<string, UISurfaceState>,
  event: ClientStreamEvent<Metadata, Data>,
): ReadonlyMap<string, UISurfaceState> {
  if (event.type !== "data") {
    return surfaces;
  }

  return applyDataPayloadToSurfaces(surfaces, event.name, event.data);
}

/**
 * Combines persisted surface data parts from `messages` with live `data` events from the active
 * run's `events` stream in exact chronological order, filtering out child-agent events and
 * avoiding duplicate application of non-transient events already appended to `messages`.
 */
export function extractLiveUISurfaces<
  Metadata extends ClientMetadata = ClientMetadata,
  Data extends ClientDataMap = ClientDataMap,
>(
  messages: readonly UIMessage<Metadata, Data>[],
  events: readonly ClientStreamEvent<Metadata, Data>[],
): Map<string, UISurfaceState> {
  const rootDataEvents: Extract<ClientStreamEvent<Metadata, Data>, { type: "data" }>[] = [];

  for (const event of events) {
    if (event.type !== "data") continue;

    if (event.scope?.parentToolCallId !== undefined) continue;

    rootDataEvents.push(event);
  }

  const persistedParts: { name: string; data: unknown }[] = [];

  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type !== "data") continue;

      persistedParts.push({ name: part.name, data: part.data });
    }
  }

  const nonTransientEvents = rootDataEvents.filter((event) => event.transient !== true);
  let partCursor = persistedParts.length - 1;
  const matchedPartIndices = new Set<number>();

  for (let i = nonTransientEvents.length - 1; i >= 0 && partCursor >= 0; i -= 1) {
    const event = nonTransientEvents[i]!;

    for (let j = partCursor; j >= 0; j -= 1) {
      const candidate = persistedParts[j]!;

      if (candidate.name === event.name && candidate.data === event.data) {
        matchedPartIndices.add(j);
        partCursor = j - 1;
        break;
      }
    }
  }

  let surfaces: ReadonlyMap<string, UISurfaceState> = new Map<string, UISurfaceState>();

  for (let i = 0; i < persistedParts.length; i += 1) {
    if (matchedPartIndices.has(i)) continue;

    const part = persistedParts[i]!;
    surfaces = applyDataPayloadToSurfaces(surfaces, part.name, part.data);
  }

  for (const event of rootDataEvents) {
    surfaces = applyDataPayloadToSurfaces(surfaces, event.name, event.data);
  }

  return surfaces instanceof Map ? surfaces : new Map(surfaces);
}

export type {
  AgentClientStreamContext,
  AgentClientStreamOptions,
  ClientStreamAdapterOptions,
  CompletionClientStreamOptions,
} from "./adapters";
export {
  agentToClientStream,
  completionToClientStream,
  customAgentEventsToClientStream,
} from "./adapters";
export type {
  CreateDirectClientTransportOptions,
  CreateHttpClientTransportOptions,
} from "./client-transport";
export { createDirectClientTransport, createHttpClientTransport } from "./client-transport";
export { createClientId, messagesToUIMessages, uiMessagesToMessages } from "./messages";
export { isJsonValue } from "@anvia/core/completion";
export {
  ClientProtocolError,
  maskedClientError,
  normalizeClientError,
  parseClientStreamEvent,
  parseClientStreamFrame,
  parseClientStreamRequest,
  parseUIMessage,
  parseUIMessages,
} from "./protocol";
export { applyClientStreamEvent, assistantText, messageText } from "./reducer";
export type { A2UIMessage, UIClientCatalog, UISurfaceEvent, UISurfaceState } from "./surfaces";
export {
  A2UI_DATA_EVENT,
  ANVIA_UI_CATALOG_METADATA_KEY,
  ANVIA_UI_SURFACE_EVENT,
  applyA2UIMessages,
  applyClientStreamEventToSurfaces,
  applyUISurfaceEvent,
  applyUISurfaceEvents,
  createUICatalogMetadata,
  createUISurfaceDataEvent,
  extractLiveUISurfaces,
  extractToolOutputsFromMessages,
  extractUISurfacesFromMessages,
  isA2UIMessage,
  isUISurfaceEvent,
  readUICatalogFromMetadata,
} from "./surfaces";
export type {
  ClientCompletionRequest,
  ClientDataMap,
  ClientDataSchema,
  ClientDataSchemas,
  ClientErrorMapper,
  ClientInteraction,
  ClientMetadata,
  ClientMetadataSchema,
  ClientOutputMapper,
  ClientStream,
  ClientStreamCursor,
  ClientStreamError,
  ClientStreamEvent,
  ClientStreamFrame,
  ClientStreamRequest,
  ClientStreamScope,
  ClientTransport,
  ClientTransportSendOptions,
  CreateUIAttachment,
  UIAttachment,
  UIError,
  UIMessage,
  UIMessageGeneration,
  UIMessagePart,
  UIMessageRole,
  UIToolMessagePart,
} from "./types";
export { CLIENT_STREAM_PROTOCOL } from "./types";

import type { JsonObject, JsonValue } from "@anvia/core/completion";
import { getAgentToolState } from "@anvia/core/internal/agent";
import { parseVectorInspectCursor, VectorInspectCursorError } from "@anvia/core/vector-store";
import type { Hono } from "hono";
import type {
  StudioAgent,
  StudioAgentKnowledgeConfig,
  StudioKnowledgeEvidence,
  StudioKnowledgeEvidenceDocument,
  StudioKnowledgeEvidenceMatch,
  StudioKnowledgeItem,
  StudioKnowledgeItemsPage,
  StudioKnowledgeSourceKind,
  StudioKnowledgeSourceSummary,
  StudioKnowledgeSummary,
  StudioStaticKnowledgeDocument,
  StudioTrace,
  StudioTraceStore,
} from "../types";
import { staticContextDocuments, vectorContexts } from "./agent-context";
import { errorResponse } from "./http";
import { compactJsonObject, toJsonValue } from "./json";
import { optionalQueryString, parseLimit } from "./query";

type InspectableStore = {
  inspect?: (request: { limit: number; cursor?: string | undefined; filter?: unknown }) => Promise<{
    items: Array<{ id: string; document: unknown; metadata?: Record<string, unknown> }>;
    nextCursor?: string | undefined;
    totalCount?: number | undefined;
  }>;
};

export function registerKnowledgeRoutes(
  app: Hono,
  props: {
    agents: StudioAgent[];
    traceStore?: StudioTraceStore;
  },
): void {
  app.get("/knowledge", async (c) => {
    const limit = parseLimit(c.req.query("limit"));

    if (limit === undefined) {
      return errorResponse(c, 400, "bad_request", "Invalid limit");
    }

    const summary: StudioKnowledgeSummary = {
      agents: await Promise.all(props.agents.map(agentKnowledgeConfig)),
      evidence: await recentKnowledgeEvidence(props.traceStore, limit),
    };
    return c.json(summary);
  });

  app.get("/knowledge/items", async (c) => {
    const limit = parseLimit(c.req.query("limit"));

    if (limit === undefined) {
      return errorResponse(c, 400, "bad_request", "Invalid limit");
    }

    const agentId = optionalQueryString(c.req.query("agentId"));
    const sourceId = optionalQueryString(c.req.query("sourceId"));

    if (agentId === undefined || sourceId === undefined) {
      return errorResponse(c, 400, "bad_request", "agentId and sourceId are required");
    }

    const agent = props.agents.find((item) => item.id === agentId);

    if (agent === undefined) {
      return errorResponse(c, 404, "not_found", "Agent not found");
    }

    const page = await knowledgeItemsPage(agent, sourceId, {
      limit,
      cursor: optionalQueryString(c.req.query("cursor")),
    });

    if (page === undefined) {
      return errorResponse(c, 404, "not_found", "Knowledge source not found");
    }

    if (page === false) {
      return errorResponse(c, 400, "bad_request", "Invalid cursor");
    }

    return c.json(page);
  });
}

export function agentHasKnowledge(agent: StudioAgent): boolean {
  const toolIndexes = getAgentToolState(agent.agent).toolIndexes;
  return agent.agent.context.length > 0 || toolIndexes.length > 0;
}

async function agentKnowledgeConfig(agent: StudioAgent): Promise<StudioAgentKnowledgeConfig> {
  const agentName = agent.name ?? agent.agent.name;
  const staticContext = staticContextDocuments(agent.agent);
  const config: StudioAgentKnowledgeConfig = {
    agentId: agent.id,
    sources: await knowledgeSources(agent),
    staticContext: staticContext.map((document) => {
      const item: StudioStaticKnowledgeDocument = { id: document.id, text: document.text };

      if (document.additionalProps !== undefined) {
        item.additionalProps = jsonObjectFromRecord(document.additionalProps);
      }

      return item;
    }),
  };

  if (agentName !== undefined) config.agentName = agentName;

  return config;
}

async function knowledgeSources(agent: StudioAgent): Promise<StudioKnowledgeSourceSummary[]> {
  const toolIndexes = getAgentToolState(agent.agent).toolIndexes;
  const staticContext = staticContextDocuments(agent.agent);
  const indexedContext = vectorContexts(agent.agent);
  const sources: StudioKnowledgeSourceSummary[] = [
    {
      sourceId: staticSourceId(),
      kind: "static_context",
      label: "Static context",
      count: staticContext.length,
      inspectable: true,
      itemCount: staticContext.length,
    },
  ];

  const dynamicContextSources = await Promise.all(
    indexedContext.map(async (vectorContext, index) => {
      const inspect = inspectFn(vectorContext.store);
      const count = await inspectableCount(inspect, vectorContext.filter);
      const source: StudioKnowledgeSourceSummary = {
        sourceId: dynamicContextSourceId(index),
        kind: "dynamic_context",
        label: `Dynamic context ${index + 1}`,
        count: 1,
        registrationIndex: index,
        topK: vectorContext.topK,
        inspectable: inspect !== undefined,
      };

      if (vectorContext.minScore !== undefined) {
        source.minScore = vectorContext.minScore;
      }

      if (count !== undefined) source.itemCount = count;

      return source;
    }),
  );

  const dynamicToolSources = await Promise.all(
    toolIndexes.map(async (toolIndex, index) => {
      const inspect = inspectFn(toolIndex);
      const count = await inspectableCount(inspect, toolIndex.filter);
      const source: StudioKnowledgeSourceSummary = {
        sourceId: dynamicToolsSourceId(index),
        kind: "dynamic_tools",
        label: `Dynamic tools ${index + 1}`,
        count: 1,
        registrationIndex: index,
        topK: toolIndex.topK,
        inspectable: inspect !== undefined,
      };

      if (toolIndex.minScore !== undefined) {
        source.minScore = toolIndex.minScore;
      }

      if (count !== undefined) source.itemCount = count;

      return source;
    }),
  );

  return [...sources, ...dynamicContextSources, ...dynamicToolSources];
}

async function inspectableCount(
  inspect: InspectableStore["inspect"] | undefined,
  filter?: unknown,
): Promise<number | undefined> {
  if (inspect === undefined) {
    return undefined;
  }

  try {
    const page = await inspect({ limit: 1, filter });
    return page.totalCount;
  } catch {
    return undefined;
  }
}

async function knowledgeItemsPage(
  agent: StudioAgent,
  sourceId: string,
  request: { limit: number; cursor?: string | undefined },
): Promise<StudioKnowledgeItemsPage | false | undefined> {
  if (sourceId === staticSourceId()) {
    return staticKnowledgeItemsPage(agent, request);
  }

  const vectorContextIndex = dynamicSourceIndex(sourceId, "dynamic_context");

  if (vectorContextIndex !== undefined) {
    const vectorContext = vectorContexts(agent.agent)[vectorContextIndex];

    if (vectorContext === undefined) {
      return undefined;
    }

    const inspect = inspectFn(vectorContext.store);

    if (inspect === undefined) {
      return nonInspectablePage(agent.id, sourceId, "dynamic_context");
    }

    let page;
    try {
      page = await inspect({
        limit: request.limit,
        cursor: request.cursor,
        filter: vectorContext.filter,
      });
    } catch (error) {
      if (VectorInspectCursorError.isCursorError(error)) {
        return false;
      }

      throw error;
    }
    const result: StudioKnowledgeItemsPage = {
      agentId: agent.id,
      sourceId,
      kind: "dynamic_context",
      inspectable: true,
      items: page.items.map((item) => dynamicContextItem(item)),
    };

    if (page.nextCursor !== undefined) result.nextCursor = page.nextCursor;

    if (page.totalCount !== undefined) result.totalCount = page.totalCount;

    return result;
  }

  const dynamicToolsIndex = dynamicSourceIndex(sourceId, "dynamic_tools");

  if (dynamicToolsIndex !== undefined) {
    const toolIndex = getAgentToolState(agent.agent).toolIndexes[dynamicToolsIndex];

    if (toolIndex === undefined) {
      return undefined;
    }

    const inspect = inspectFn(toolIndex);

    if (inspect === undefined) {
      return nonInspectablePage(agent.id, sourceId, "dynamic_tools");
    }

    let page;
    try {
      page = await inspect({
        limit: request.limit,
        cursor: request.cursor,
        filter: toolIndex.filter,
      });
    } catch (error) {
      if (VectorInspectCursorError.isCursorError(error)) {
        return false;
      }

      throw error;
    }
    const result: StudioKnowledgeItemsPage = {
      agentId: agent.id,
      sourceId,
      kind: "dynamic_tools",
      inspectable: true,
      items: page.items.map((item) => dynamicToolItem(item)),
    };

    if (page.nextCursor !== undefined) result.nextCursor = page.nextCursor;

    if (page.totalCount !== undefined) result.totalCount = page.totalCount;

    return result;
  }

  return undefined;
}

function inspectFn(store: unknown): InspectableStore["inspect"] | undefined {
  if (!isRecord(store) || typeof store.inspect !== "function") {
    return undefined;
  }

  const inspect = store.inspect;
  return (request) =>
    inspect.call(store, request) as ReturnType<NonNullable<InspectableStore["inspect"]>>;
}

function staticKnowledgeItemsPage(
  agent: StudioAgent,
  request: { limit: number; cursor?: string | undefined },
): StudioKnowledgeItemsPage | false {
  const staticContext = staticContextDocuments(agent.agent);
  let start: number;
  try {
    start = parseVectorInspectCursor(request.cursor);
  } catch {
    return false;
  }
  const page = staticContext.slice(start, start + request.limit);
  const nextOffset = start + page.length;
  const result: StudioKnowledgeItemsPage = {
    agentId: agent.id,
    sourceId: staticSourceId(),
    kind: "static_context",
    inspectable: true,
    items: page.map((document) => {
      const item: StudioKnowledgeItem = {
        id: document.id,
        kind: "static_context",
        text: document.text,
      };

      if (document.additionalProps !== undefined) {
        item.metadata = jsonObjectFromRecord(document.additionalProps);
      }

      return item;
    }),
    totalCount: staticContext.length,
  };

  if (nextOffset < staticContext.length) result.nextCursor = String(nextOffset);

  return result;
}

function nonInspectablePage(
  agentId: string,
  sourceId: string,
  kind: StudioKnowledgeSourceKind,
): StudioKnowledgeItemsPage {
  return {
    agentId,
    sourceId,
    kind,
    inspectable: false,
    items: [],
    message: "This source can be searched at runtime, but it does not expose browseable chunks.",
  };
}

function dynamicContextItem(item: {
  id: string;
  document: unknown;
  metadata?: Record<string, unknown> | undefined;
}): StudioKnowledgeItem {
  let text: string | undefined;

  if (isRecord(item.document) && typeof item.document.text === "string") {
    text = item.document.text;
  } else if (typeof item.document === "string") {
    text = item.document;
  }

  const result: StudioKnowledgeItem = {
    id: item.id,
    kind: "dynamic_context",
  };

  if (text === undefined) result.document = toJsonValue(item.document);
  else result.text = text;

  if (item.metadata !== undefined) result.metadata = jsonObjectFromRecord(item.metadata);

  return result;
}

function dynamicToolItem(item: {
  id: string;
  document: unknown;
  metadata?: Record<string, unknown> | undefined;
}): StudioKnowledgeItem {
  const document = isRecord(item.document) ? item.document : {};
  const definition = isRecord(document.definition) ? document.definition : {};
  let toolName = item.id;

  if (typeof document.toolName === "string") {
    toolName = document.toolName;
  } else if (typeof definition.name === "string") {
    toolName = definition.name;
  }

  const description = typeof definition.description === "string" ? definition.description : "";
  const result: StudioKnowledgeItem = {
    id: item.id,
    kind: "dynamic_tool",
    toolName,
    description,
    parameterKeys: parameterKeys(definition.parameters),
    document: toJsonValue(item.document),
  };

  if (item.metadata !== undefined) result.metadata = jsonObjectFromRecord(item.metadata);

  return result;
}

function parameterKeys(parameters: unknown): string[] {
  if (!isRecord(parameters) || !isRecord(parameters.properties)) {
    return [];
  }

  return Object.keys(parameters.properties);
}

function staticSourceId(): string {
  return "static-context";
}

function dynamicContextSourceId(index: number): string {
  return `dynamic-context-${index}`;
}

function dynamicToolsSourceId(index: number): string {
  return `dynamic-tools-${index}`;
}

function dynamicSourceIndex(
  sourceId: string,
  kind: "dynamic_context" | "dynamic_tools",
): number | undefined {
  const prefix = kind === "dynamic_context" ? "dynamic-context-" : "dynamic-tools-";

  if (!sourceId.startsWith(prefix)) {
    return undefined;
  }

  const suffix = sourceId.slice(prefix.length);

  if (!/^(?:0|[1-9]\d*)$/.test(suffix)) {
    return undefined;
  }

  const index = Number(suffix);
  return Number.isSafeInteger(index) ? index : undefined;
}

async function recentKnowledgeEvidence(
  traceStore: StudioTraceStore | undefined,
  limit: number,
): Promise<StudioKnowledgeEvidence[]> {
  if (traceStore?.listTraces === undefined) {
    return [];
  }

  const store = traceStore;
  const listTraces = store.listTraces;

  if (listTraces === undefined) {
    return [];
  }

  const summaries = await listTraces.call(store, { limit });
  const traces = await Promise.all(
    summaries.map((summary) => Promise.resolve(store.getTrace(summary.id)).catch(() => undefined)),
  );
  return traces.flatMap((trace: StudioTrace | undefined) =>
    trace === undefined ? [] : evidenceFromTrace(trace),
  );
}

function evidenceFromTrace(trace: StudioTrace): StudioKnowledgeEvidence[] {
  return trace.observations.flatMap((observation) => {
    if (observation.kind !== "generation" || !isRecord(observation.input)) {
      return [];
    }

    const documents = Array.isArray(observation.input.documents)
      ? observation.input.documents.flatMap((document) => evidenceDocument(document))
      : [];
    const tools = Array.isArray(observation.input.tools)
      ? observation.input.tools.flatMap((tool) => evidenceToolName(tool))
      : [];

    if (documents.length === 0 && tools.length === 0) {
      return [];
    }

    const query = queryFromGenerationInput(observation.input);
    const matches = toolMatchesFromMetadata(observation.metadata);
    const evidence: StudioKnowledgeEvidence = {
      traceId: trace.id,
      sessionId: trace.sessionId,
      observationId: observation.id,
      observationName: observation.name,
      turn: observation.turn,
      startedAt: observation.startedAt,
      documentCount: documents.length,
      toolCount: tools.length,
      documents,
      tools,
    };

    if (query !== undefined) evidence.query = query;

    if (matches !== undefined) evidence.matches = matches;

    return [evidence];
  });
}

function queryFromGenerationInput(value: Record<string, unknown>): string | undefined {
  const promptText = messageText(value.prompt);

  if (promptText.length > 0) {
    return promptText;
  }

  if (Array.isArray(value.chatHistory)) {
    for (let index = value.chatHistory.length - 1; index >= 0; index -= 1) {
      const text = messageText(value.chatHistory[index]);

      if (text.length > 0) {
        return text;
      }
    }
  }

  if (Array.isArray(value.history)) {
    for (let index = value.history.length - 1; index >= 0; index -= 1) {
      const text = messageText(value.history[index]);

      if (text.length > 0) {
        return text;
      }
    }
  }

  return undefined;
}

function messageText(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }

  if (!isRecord(value)) {
    return "";
  }

  if (typeof value.text === "string") {
    return value.text.trim();
  }

  if (typeof value.content === "string") {
    return value.content.trim();
  }

  if (Array.isArray(value.content)) {
    return value.content.map(contentText).filter(Boolean).join("\n").trim();
  }

  return "";
}

function contentText(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }

  if (!isRecord(value)) {
    return "";
  }

  if (typeof value.text === "string") {
    return value.text.trim();
  }

  return "";
}

function evidenceDocument(value: unknown): StudioKnowledgeEvidenceDocument[] {
  if (!isRecord(value)) {
    return [];
  }

  const id = typeof value.id === "string" ? value.id : undefined;
  const text = typeof value.text === "string" ? value.text : undefined;
  const additionalProps = isRecord(value.additionalProps)
    ? jsonObjectFromRecord(value.additionalProps)
    : undefined;

  if (id === undefined && text === undefined && additionalProps === undefined) {
    return [];
  }

  const document: StudioKnowledgeEvidenceDocument = {};

  if (id !== undefined) document.id = id;

  if (text !== undefined) document.text = text;

  if (additionalProps !== undefined) document.additionalProps = additionalProps;

  return [document];
}

function toolMatchesFromMetadata(
  metadata: Record<string, JsonValue | unknown> | undefined,
): StudioKnowledgeEvidenceMatch[] | undefined {
  if (metadata === undefined || !Array.isArray(metadata.toolMatches)) return undefined;

  const matches: StudioKnowledgeEvidenceMatch[] = [];
  for (const item of metadata.toolMatches) {
    if (!isRecord(item) || typeof item.toolName !== "string") continue;

    const match: StudioKnowledgeEvidenceMatch = { toolName: item.toolName };

    if (typeof item.index === "number") match.index = item.index;

    if (typeof item.score === "number") match.score = item.score;

    matches.push(match);
  }
  return matches.length === 0 ? undefined : matches;
}

function evidenceToolName(value: unknown): string[] {
  if (!isRecord(value) || typeof value.name !== "string") {
    return [];
  }

  return [value.name];
}

function jsonObjectFromRecord(value: Record<string, unknown>): JsonObject {
  return compactJsonObject(value);
}

function isRecord(value: unknown): value is Record<string, JsonValue | unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

import type { CompletionModel, JsonObject, JsonValue } from "@anvia/core/completion";
import { isQuestionTool } from "@anvia/core/tool";
import type {
  StudioAgent,
  StudioAgentConfig,
  StudioAgentRuntimeSummary,
  StudioCapability,
  StudioCapabilityConfig,
  StudioConfig,
  StudioGraphConfig,
  StudioGraphRegistration,
  StudioPipeline,
  StudioPipelineConfig,
} from "../types";
import { staticContextDocuments, vectorContexts } from "./agent-context";
import { evalConfig } from "./eval-config";
import { serializeUnknown } from "./json";
import { teamConfig } from "./teams";
import { agentHasKnowledge } from "./knowledge";
import { createStudioModelRegistry, type StudioModelRegistry, studioModelsConfig } from "./models";
import type { ResolvedStores, StudioRuntimeOptions } from "./options";
import {
  agentHasMcpServers,
  agentToolItems,
  mcpServerName,
  toolRequiresApproval,
} from "./tool-metadata";

export type { ResolvedStores, StudioRuntimeOptions } from "./options";

export function runnerId(options: StudioRuntimeOptions): string {
  return options.id ?? "anvia-studio";
}

export function agentConfig(agent: StudioAgent): StudioAgentConfig {
  const name = agent.name ?? agent.agent.name;
  const description = agent.description ?? agent.agent.description;
  const config: StudioAgentConfig = {
    id: agent.id,
    quickPrompts: agent.quickPrompts ?? [],
  };

  if (name !== undefined) config.name = name;

  if (description !== undefined) config.description = description;

  if (agent.metadata !== undefined) config.metadata = agent.metadata;

  return config;
}

export function agentRuntimeSummary(agent: StudioAgent): StudioAgentRuntimeSummary {
  const tools = agentToolItems(agent);
  const staticContext = staticContextDocuments(agent.agent);
  const indexedContext = vectorContexts(agent.agent);
  const name = agent.name ?? agent.agent.name;
  const description = agent.description ?? agent.agent.description;
  const summary: StudioAgentRuntimeSummary = {
    id: agent.id,
    model: modelRuntimeMetadata(agent.agent.model),
    toolCount: tools.length,
    staticToolCount: tools.filter((item) => item.source === "static").length,
    dynamicToolCount: tools.filter((item) => item.source === "dynamic").length,
    approvalToolCount: tools.filter((item) => toolRequiresApproval(item.tool)).length,
    mcpToolCount: tools.filter((item) => mcpServerName(item.tool) !== undefined).length,
    staticContextCount: staticContext.length,
    dynamicContextCount: indexedContext.length,
    observerCount: Object.keys(agent.agent.observability?.observers ?? {}).length,
    hasMemory: agent.agent.memory !== undefined,
    hasLifecycle: agent.agent.lifecycle !== undefined,
    hasOutputSchema: agent.agent.outputSchema !== undefined,
  };

  if (name !== undefined) summary.name = name;

  if (description !== undefined) summary.description = description;

  if (agent.agent.defaultMaxTurns !== undefined) {
    summary.defaultMaxTurns = agent.agent.defaultMaxTurns;
  }

  if (agent.metadata !== undefined) summary.metadata = agent.metadata;

  return summary;
}

export function pipelineConfig(pipeline: StudioPipeline): StudioPipelineConfig {
  const graph = pipeline.pipeline.graph();
  const stageNodes = graph.nodes.filter((node) => node.kind !== "input" && node.kind !== "output");
  const config: StudioPipelineConfig = {
    id: pipeline.id,
    stageCount: stageNodes.length,
    edgeCount: graph.edges.length,
    hasParallelStages: graph.nodes.some((node) => node.kind === "parallel"),
    agentCount: graph.nodes.filter((node) => node.kind === "agent").length,
    extractorCount: graph.nodes.filter((node) => node.kind === "extractor").length,
  };

  if (pipeline.name !== undefined) config.name = pipeline.name;

  if (pipeline.description !== undefined) config.description = pipeline.description;

  if (pipeline.metadata !== undefined) config.metadata = pipeline.metadata;

  return config;
}

export function graphConfig(registration: StudioGraphRegistration): StudioGraphConfig {
  const config: StudioGraphConfig = {
    id: registration.id,
    nodeTypes: Object.entries(registration.graph.schema.nodes).map(([name, definition]) => ({
      name,
      description: definition.description,
    })),
    relationshipTypes: Object.entries(registration.graph.schema.relationships).map(
      ([name, definition]) => ({
        name,
        description: definition.description,
        from: definition.from,
        to: definition.to,
      }),
    ),
  };

  if (registration.name !== undefined) config.name = registration.name;

  if (registration.description !== undefined) config.description = registration.description;

  return config;
}

export function buildConfig(
  options: StudioRuntimeOptions,
  agents: StudioAgent[],
  pipelines: StudioPipeline[],
  stores: ResolvedStores,
  sandboxCount = 0,
  modelRegistry?: StudioModelRegistry,
): StudioConfig {
  const models =
    options.models === undefined
      ? undefined
      : studioModelsConfig(modelRegistry ?? createStudioModelRegistry(options.models), agents);
  const config: StudioConfig = {
    id: runnerId(options),
    agents: agents.map(agentConfig),
    teams: (options.teams ?? []).map(teamConfig),
    pipelines: pipelines.map(pipelineConfig),
    graphs: options.graphs.map(graphConfig),
    evals: options.evals.map(evalConfig),
    chat: {
      quickPrompts: Object.fromEntries(agents.map((agent) => [agent.id, agent.quickPrompts ?? []])),
    },
    capabilities: capabilityConfig(options, agents, pipelines, stores, sandboxCount),
    unsupportedCapabilities: unsupportedCapabilities(stores),
  };

  if (options.name !== undefined) config.name = options.name;

  if (options.description !== undefined) config.description = options.description;

  if (options.version !== undefined) config.version = options.version;

  if (models !== undefined) config.models = models;

  return config;
}

export function capabilityConfig(
  _options: StudioRuntimeOptions,
  agents: StudioAgent[],
  pipelines: StudioPipeline[],
  stores: ResolvedStores,
  sandboxCount = 0,
): Partial<Record<StudioCapability, StudioCapabilityConfig>> {
  const capabilities: Partial<Record<StudioCapability, StudioCapabilityConfig>> = {
    agents: { enabled: true },
    observability: { enabled: true },
    status: { enabled: true },
  };

  if (stores.sessions !== undefined) {
    capabilities.sessions = { enabled: true };
  }

  if (stores.sessions !== undefined || agents.some((agent) => agent.agent.memory !== undefined)) {
    capabilities.memory = { enabled: true };
  }

  if (stores.traces !== undefined) {
    capabilities.traces = { enabled: true };
  }

  if (pipelines.length > 0) {
    capabilities.pipelines = { enabled: true };
  }

  if (_options.graphs.length > 0) {
    capabilities.graphs = { enabled: true };
  }

  if (_options.evals.length > 0) {
    capabilities.evals = { enabled: true };
  }

  if (agents.some((agent) => agent.agent.tools.length > 0)) {
    capabilities.tools = { enabled: true };
  }

  if (agents.some(agentHasMcpServers)) {
    capabilities.mcps = { enabled: true };
  }

  if (sandboxCount > 0) {
    capabilities.sandboxes = { enabled: true };
  }

  if (
    agents.some((agent) =>
      agent.agent.tools.some((tool) => toolRequiresApproval(tool) || isQuestionTool(tool)),
    )
  ) {
    capabilities.interactions = { enabled: true };
  }

  if (agents.some(agentHasKnowledge)) {
    capabilities.knowledge = { enabled: true };
  }

  return capabilities;
}

export function unsupportedCapabilities(
  stores: ResolvedStores,
): import("../types").StudioCapability[] {
  const capabilities: import("../types").StudioCapability[] = [];

  if (stores.sessions === undefined) capabilities.push("sessions");

  if (stores.traces === undefined) capabilities.push("traces");

  return capabilities;
}

function modelRuntimeMetadata(model: CompletionModel): JsonValue {
  const summary: JsonObject = {
    provider: model.provider,
    modelId: model.modelId,
    capabilities: serializeUnknown(model.capabilities),
  };

  if (model.contextLimits !== undefined) {
    summary.contextLimits = serializeUnknown(model.contextLimits);
  }

  if (model.controls !== undefined) {
    summary.controls = serializeUnknown(model.controls);
  }

  return summary;
}

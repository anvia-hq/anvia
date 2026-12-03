import type { JsonObject } from "@anvia/core/completion";
import { Agent, getAgentToolState } from "@anvia/core/internal/agent";
import { AgentTeam } from "@anvia/core/agent";
import { Pipeline } from "@anvia/core/pipeline";
import { serve, type WebSocketServerLike } from "@hono/node-server";
import type { Hono } from "hono";
import { Hono as HonoApp } from "hono";
import { bodyLimit } from "hono/body-limit";
import { WebSocketServer } from "ws";
import { StudioTraceObserver } from "../traces/trace-observer";
import type {
  AnviaStudio,
  StudioAgent,
  StudioConfig,
  StudioOptions,
  StudioPipeline,
  StudioSandboxRegistration,
  StudioServeLifecycleOptions,
  StudioServeOptions,
  StudioSessionStore,
  StudioTarget,
  StudioTraceStore,
} from "../types";
import {
  isStudioUiEnabled,
  registerStudioUi,
  resolveStudioUiOptions,
  studioUiEntryPath,
} from "../ui/routes";
import { staticContextDocuments, vectorContexts } from "./agent-context";
import { type PreparedAgentRun, registerAgentRunRoute } from "./agent-runs";
import { cloneAgent } from "./agent-utils";
import {
  agentConfig,
  agentRuntimeSummary,
  buildConfig,
  runnerId,
  unsupportedCapabilities,
} from "./config";
import { serializeError } from "./errors";
import { registerEvalRoutes } from "./evals";
import { registerGraphRoutes } from "./graphs";
import { createStudioHostGuard, errorResponse, unsupportedCapability } from "./http";
import { createStudioContinuationRegistry } from "./interactions";
import { registerKnowledgeRoutes } from "./knowledge";
import { registerMcpRoutes } from "./mcps";
import { createStudioMemorySourceRegistry, registerMemoryRoutes } from "./memory";
import { createStudioModelRegistry, registerModelRoutes } from "./models";
import {
  observeStores,
  registerObservabilityRoutes,
  StudioObservabilityHub,
} from "./observability";
import type { StudioRuntimeOptions } from "./options";
import { registerPipelineRoutes } from "./pipelines";
import { StudioRunLifecycle } from "./run-lifecycle";
import { registerSandboxViewRoutes } from "./sandbox-views";
import { createStudioSandboxRegistry, registerSandboxRoutes } from "./sandboxes";
import { registerSessionRoutes } from "./sessions";
import { normalizeAgents, normalizePipelines, resolveStores } from "./shared";
import { registerStatusRoutes } from "./status";
import { toolRequiresApproval } from "./tool-metadata";
import { registerToolRoutes } from "./tools";
import { registerTraceRoutes } from "./trace-routes";
import { registerTeamRoutes } from "./teams";

type StudioApp = AnviaStudio & {
  readonly sessionStore?: StudioSessionStore;
  readonly traceStore?: StudioTraceStore;
};

/**
 * Generous default for a local UI that sends full transcripts and inline
 * images, while still bounding what a single request can allocate.
 */
const defaultStudioMaxBodyBytes = 10 * 1024 * 1024;

export class Studio implements AnviaStudio {
  private readonly options: StudioRuntimeOptions;
  private studio: StudioApp;
  private server: ReturnType<typeof serve> | undefined;
  private websocketServer: WebSocketServer | undefined;
  private signalHandlers: { readonly sigint: () => void; readonly sigterm: () => void } | undefined;
  private shutdownPromise: Promise<void> | undefined;

  constructor(targets: StudioTarget[] = [], options: StudioOptions = {}) {
    this.options = studioOptionsFromTargets(targets, options);
    this.studio = createStudioApp(this.options);
  }

  get app(): Hono {
    return this.studio.app;
  }

  fetch(request: Request): Response | Promise<Response> {
    return this.studio.fetch(request);
  }

  config(): StudioConfig {
    return this.studio.config();
  }

  traceObserver(): StudioTraceObserver {
    return new StudioTraceObserver({
      store: () => this.studio.traceStore,
    });
  }

  start(serveOptions: StudioServeOptions = {}): this {
    this.close();
    const serveHostOptions: {
      allowedHosts?: readonly string[];
      hostname?: string;
      maxBodyBytes?: number;
    } = {};

    if (serveOptions.allowedHosts !== undefined) {
      serveHostOptions.allowedHosts = serveOptions.allowedHosts;
    }

    if (serveOptions.hostname !== undefined) serveHostOptions.hostname = serveOptions.hostname;

    if (serveOptions.maxBodyBytes !== undefined) {
      serveHostOptions.maxBodyBytes = serveOptions.maxBodyBytes;
    }

    this.studio = createStudioApp({ ...this.options, ...serveHostOptions });
    this.shutdownPromise = undefined;

    const port = serveOptions.port ?? Number(process.env.RUNNER_PORT ?? 4021);
    const hostname = serveOptions.hostname ?? "127.0.0.1";
    const serverOptions: Parameters<typeof serve>[0] = {
      fetch: (request, env) => this.studio.app.fetch(request, env),
      port,
      hostname,
    };
    this.websocketServer = new WebSocketServer({ noServer: true });
    serverOptions.websocket = {
      server: this.websocketServer as unknown as WebSocketServerLike,
    };

    this.server = serve(serverOptions);

    const log = serveOptions.log ?? true;

    if (log) {
      const displayHost = serveOptions.hostname ?? "localhost";

      if (port === 0) {
        const server = this.server;
        server.once("listening", () => {
          const address = server.address();
          const boundPort = typeof address === "object" && address !== null ? address.port : port;
          this.logAddress(displayHost, boundPort);
        });
      } else {
        this.logAddress(displayHost, port);
      }
    }

    if (serveOptions.handleSignals ?? true) {
      const shutdownFor = (signal: "SIGINT" | "SIGTERM") => {
        process.exitCode = signal === "SIGINT" ? 130 : 143;
        void this.shutdown(shutdownOptions(serveOptions.shutdownTimeoutMs)).catch(
          (error: unknown) => {
            console.error(error);
            process.exitCode = 1;
          },
        );
      };
      this.signalHandlers = {
        sigint: () => shutdownFor("SIGINT"),
        sigterm: () => shutdownFor("SIGTERM"),
      };
      process.once("SIGINT", this.signalHandlers.sigint);
      process.once("SIGTERM", this.signalHandlers.sigterm);
    }

    return this;
  }

  async serve(serveOptions: StudioServeLifecycleOptions = {}): Promise<void> {
    const { onShutdown, shutdownTimeoutMs, signal, ...startOptions } = serveOptions;
    const failures: unknown[] = [];

    try {
      this.start({ ...startOptions, log: false, handleSignals: false });
      const server = this.server;

      if (server === undefined) {
        throw new Error("Studio server did not start");
      }

      await waitForServerListening(server);

      if (startOptions.log ?? true) {
        const requestedPort = startOptions.port ?? Number(process.env.RUNNER_PORT ?? 4021);
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : requestedPort;
        this.logAddress(startOptions.hostname ?? "localhost", port);
      }

      await waitForShutdown(signal);
    } catch (error) {
      failures.push(error);
    }

    try {
      await this.shutdown(shutdownOptions(shutdownTimeoutMs));
    } catch (error) {
      failures.push(error);
    }
    try {
      await onShutdown?.();
    } catch (error) {
      failures.push(error);
    }

    if (failures.length === 1) throw failures[0];

    if (failures.length > 1) {
      throw new AggregateError(failures, "Failed to run and shut down Anvia Studio.");
    }
  }

  close(): void {
    this.removeSignalHandlers();
    this.closeNetwork();
    this.studio.close();
  }

  shutdown(options: { timeoutMs?: number } = {}): Promise<void> {
    const timeoutMs = options.timeoutMs ?? 30_000;

    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.reject(
        new TypeError("Anvia Studio shutdown timeoutMs must be a positive number."),
      );
    }

    this.shutdownPromise ??= this.shutdownResources(timeoutMs);
    return this.shutdownPromise;
  }

  private async shutdownResources(timeoutMs: number): Promise<void> {
    this.removeSignalHandlers();
    this.closeNetwork();
    await this.studio.shutdown({ timeoutMs });
  }

  private removeSignalHandlers(): void {
    if (this.signalHandlers === undefined) return;

    process.off("SIGINT", this.signalHandlers.sigint);
    process.off("SIGTERM", this.signalHandlers.sigterm);
    this.signalHandlers = undefined;
  }

  private closeNetwork(): void {
    this.server?.close();
    this.server = undefined;
    this.websocketServer?.close();
    this.websocketServer = undefined;
  }

  private logAddress(host: string, port: number): void {
    if (isStudioUiEnabled(this.options.ui)) {
      const uiPath = studioUiEntryPath(resolveStudioUiOptions(this.options.ui));
      console.log(`Studio UI: http://${host}:${port}${uiPath}`);
    } else {
      console.log(`Studio API: http://${host}:${port}`);
    }
  }
}

function shutdownOptions(timeoutMs: number | undefined): { timeoutMs?: number } {
  return timeoutMs === undefined ? {} : { timeoutMs };
}

type StudioServer = ReturnType<typeof serve>;

function waitForServerListening(server: StudioServer): Promise<void> {
  if (server.listening) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      server.off("listening", onListening);
      server.off("error", onError);
    };
    const onListening = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    server.once("listening", onListening);
    server.once("error", onError);
  });
}

function waitForShutdown(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();

  return new Promise((resolve) => {
    const useRawInput = process.stdin.isTTY === true;
    const wasRaw = process.stdin.isRaw;
    const wasFlowing = process.stdin.readableFlowing;

    const cleanup = () => {
      process.off("SIGINT", finish);
      process.off("SIGTERM", finish);
      signal?.removeEventListener("abort", finish);

      if (useRawInput) {
        process.stdin.off("data", onInput);

        if (!wasRaw && process.stdin.isRaw) process.stdin.setRawMode(false);

        if (wasFlowing !== true) process.stdin.pause();
      }
    };
    const finish = () => {
      cleanup();
      resolve();
    };
    const onInput = (chunk: Buffer | string) => {
      const interrupted = typeof chunk === "string" ? chunk.includes("\u0003") : chunk.includes(3);

      if (interrupted) finish();
    };

    process.once("SIGINT", finish);
    process.once("SIGTERM", finish);
    signal?.addEventListener("abort", finish, { once: true });

    if (useRawInput) {
      if (!wasRaw) process.stdin.setRawMode(true);

      process.stdin.resume();
      process.stdin.on("data", onInput);
    }
  });
}

function studioOptionsFromTargets(
  targets: StudioTarget[],
  options: StudioOptions,
): StudioRuntimeOptions {
  const agents = targets.filter((target): target is Agent => target instanceof Agent);
  const pipelines = targets.filter(
    // oxlint-disable-next-line typescript/no-explicit-any -- Studio accepts heterogeneous user pipelines.
    (target): target is Pipeline<any, any> => target instanceof Pipeline,
  );
  const runtimeOptions: StudioRuntimeOptions = {
    agents: inferStudioAgents(agents, options.quickPrompts ?? {}),
    teams: targets.filter((target): target is AgentTeam<unknown> => target instanceof AgentTeam),
    pipelines: inferStudioPipelines(pipelines),
    evals: options.evals ?? [],
    graphs: options.graphs === undefined ? [] : [...options.graphs],
  };

  if (options.models !== undefined) runtimeOptions.models = options.models;

  if (options.stores !== undefined) runtimeOptions.stores = options.stores;

  if (options.ui !== undefined) runtimeOptions.ui = options.ui;

  if (options.maxBodyBytes !== undefined) runtimeOptions.maxBodyBytes = options.maxBodyBytes;

  if (options.autoDiscoverSandboxes !== undefined) {
    runtimeOptions.autoDiscoverSandboxes = options.autoDiscoverSandboxes;
  }

  if (options.sandboxes !== undefined) {
    runtimeOptions.sandboxes = options.sandboxes.map((registration) => {
      let snapshot: StudioSandboxRegistration = { inspector: registration.inspector };

      if (registration.agentIds !== undefined) {
        snapshot = { ...snapshot, agentIds: [...registration.agentIds] };
      }

      if (registration.toolNames !== undefined) {
        snapshot = { ...snapshot, toolNames: [...registration.toolNames] };
      }

      if (registration.views !== undefined) {
        snapshot = { ...snapshot, views: [...registration.views] };
      }

      if (registration.dispose !== undefined) {
        snapshot = { ...snapshot, dispose: registration.dispose };
      }

      return snapshot;
    });
  }

  return runtimeOptions;
}

function inferStudioAgents(agents: Agent[], quickPrompts: Record<string, string[]>): StudioAgent[] {
  const ids = new Set<string>();
  return agents.map((agent) => {
    const id = uniqueAgentId(agent.id, ids);
    return {
      id,
      agent,
      quickPrompts: quickPrompts[id] ?? [],
      metadata: agentMetadata(agent),
    };
  });
}

// oxlint-disable-next-line typescript/no-explicit-any -- Studio accepts heterogeneous user pipelines.
function inferStudioPipelines(pipelines: Array<Pipeline<any, any>>): StudioPipeline[] {
  const ids = new Set<string>();
  return pipelines.map((pipeline) => {
    const id = uniqueAgentId(pipeline.id || "pipeline", ids);
    const studioPipeline: StudioPipeline = {
      id,
      pipeline,
    };

    if (pipeline.name !== undefined) studioPipeline.name = pipeline.name;

    if (pipeline.description !== undefined) studioPipeline.description = pipeline.description;

    if (pipeline.metadata !== undefined) studioPipeline.metadata = pipeline.metadata;

    return studioPipeline;
  });
}

function uniqueAgentId(baseId: string, ids: Set<string>): string {
  let id = baseId;
  let suffix = 2;
  while (ids.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }
  ids.add(id);
  return id;
}

function agentMetadata(agent: Agent): JsonObject {
  const metadata: JsonObject = {
    staticContextCount: staticContextDocuments(agent).length,
    dynamicContextCount: vectorContexts(agent).length,
    dynamicToolCount: getAgentToolState(agent).toolIndexes.length,
    hasLifecycle: agent.lifecycle !== undefined,
    hasOutputSchema: agent.outputSchema !== undefined,
    observerCount: Object.keys(agent.observability?.observers ?? {}).length,
    approvalToolCount: agent.tools.filter(toolRequiresApproval).length,
  };

  if (agent.defaultMaxTurns !== undefined) metadata.defaultMaxTurns = agent.defaultMaxTurns;

  return metadata;
}

function createStudioApp(options: StudioRuntimeOptions): StudioApp {
  const observabilityHub = new StudioObservabilityHub();
  const stores = observeStores(resolveStores(options), observabilityHub);
  const agents = normalizeAgents(options.agents).map((agent) =>
    withStudioTraceObserver(agent, stores.traces),
  );
  const modelRegistry = createStudioModelRegistry(options.models);
  const pipelines = normalizePipelines(options.pipelines);
  const agentMap = new Map(agents.map((agent) => [agent.id, agent]));
  const pipelineMap = new Map(pipelines.map((pipeline) => [pipeline.id, pipeline]));
  const evalMap = new Map(options.evals.map((suite) => [suite.id ?? suite.name, suite]));
  const continuationRegistry = createStudioContinuationRegistry<PreparedAgentRun>();
  const runLifecycle = new StudioRunLifecycle();
  const sandboxRegistry = createStudioSandboxRegistry(agents, options.sandboxes ?? [], {
    autoDiscover: options.autoDiscoverSandboxes ?? true,
  });
  const memorySources = createStudioMemorySourceRegistry(agents, stores.sessions);
  const app = new HonoApp();
  const guardOptions: { allowedHosts?: readonly string[]; hostname?: string } = {};

  if (options.allowedHosts !== undefined) guardOptions.allowedHosts = options.allowedHosts;

  if (options.hostname !== undefined) guardOptions.hostname = options.hostname;

  app.onError((error, c) =>
    errorResponse(c, 500, "internal_error", "Internal server error", serializeError(error)),
  );
  app.use(createStudioHostGuard(guardOptions));
  const maxBodyBytes = options.maxBodyBytes ?? defaultStudioMaxBodyBytes;

  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1) {
    throw new RangeError("Studio maxBodyBytes must be a positive safe integer.");
  }

  app.use(
    bodyLimit({
      maxSize: maxBodyBytes,
      onError: (c) =>
        errorResponse(
          c,
          413,
          "payload_too_large",
          `Request body exceeds the Studio limit of ${maxBodyBytes} bytes.`,
        ),
    }),
  );
  const uiOptions = isStudioUiEnabled(options.ui) ? resolveStudioUiOptions(options.ui) : undefined;

  if (uiOptions !== undefined) {
    registerStudioUi(app, uiOptions);
  }

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      runner: {
        id: runnerId(options),
        name: options.name,
        version: options.version,
      },
    }),
  );

  app.get("/config", (c) =>
    c.json(buildConfig(options, agents, pipelines, stores, sandboxRegistry.size, modelRegistry)),
  );
  registerStatusRoutes(app, {
    options,
    agents,
    pipelines,
    stores,
    sandboxCount: sandboxRegistry.size,
  });

  app.get("/agents", (c) => c.json({ agents: agents.map(agentConfig) }));

  app.get("/agents/:agentId", (c) => {
    const agent = agentMap.get(c.req.param("agentId"));

    if (agent === undefined) {
      return errorResponse(c, 404, "not_found", "Agent not found");
    }

    return c.json(agentConfig(agent));
  });

  app.get("/agents/:agentId/runtime", (c) => {
    const agent = agentMap.get(c.req.param("agentId"));

    if (agent === undefined) {
      return errorResponse(c, 404, "not_found", "Agent not found");
    }

    return c.json(agentRuntimeSummary(agent));
  });

  registerModelRoutes(app, { registry: modelRegistry, agentMap });
  registerMcpRoutes(app, { agentMap });
  registerToolRoutes(app, { agentMap, runLifecycle });
  registerSandboxRoutes(app, sandboxRegistry);
  const closeSandboxViews = registerSandboxViewRoutes(app, sandboxRegistry);
  registerObservabilityRoutes(app, observabilityHub);
  registerEvalRoutes(app, {
    evals: options.evals,
    evalMap,
    runLifecycle,
  });
  registerGraphRoutes(app, options.graphs);
  const knowledgeOptions: Parameters<typeof registerKnowledgeRoutes>[1] = { agents };

  if (stores.traces !== undefined) knowledgeOptions.traceStore = stores.traces;

  registerKnowledgeRoutes(app, knowledgeOptions);
  const pipelineOptions: Parameters<typeof registerPipelineRoutes>[1] = {
    pipelines,
    pipelineMap,
    runLifecycle,
  };

  if (stores.pipelineLogs !== undefined) pipelineOptions.logStore = stores.pipelineLogs;

  if (stores.pipelineRuns !== undefined) pipelineOptions.runStore = stores.pipelineRuns;

  registerPipelineRoutes(app, pipelineOptions);

  registerAgentRunRoute(app, {
    agentMap,
    stores,
    modelRegistry,
    continuationRegistry,
    runLifecycle,
  });
  registerTeamRoutes(app, options.teams ?? [], runLifecycle);

  if (memorySources.size > 0 || stores.sessions !== undefined) {
    registerMemoryRoutes(app, {
      sources: memorySources,
      sessionStore: stores.sessions,
    });
  }

  if (stores.sessions !== undefined) {
    const sessionOptions: Parameters<typeof registerSessionRoutes>[1] = {
      agentMap,
      sessionStore: stores.sessions,
      onDeleteSession: (sessionId) => {
        continuationRegistry.deleteBySession(sessionId);
      },
    };

    if (stores.traces !== undefined) sessionOptions.traceStore = stores.traces;

    registerSessionRoutes(app, sessionOptions);
  }

  if (stores.traces !== undefined) {
    registerTraceRoutes(app, stores.traces);
  }

  for (const capability of unsupportedCapabilities(stores)) {
    app.all(`/${capability}`, (c) => unsupportedCapability(c, capability));
    app.all(`/${capability}/*`, (c) => unsupportedCapability(c, capability));
  }

  let closing = false;
  const beginClose = () => {
    if (closing) return;

    closing = true;
    continuationRegistry.clear();
    observabilityHub.close();
    closeSandboxViews();
    runLifecycle.close();
  };
  const studio: StudioApp = {
    app,
    fetch(request: Request): Response | Promise<Response> {
      return app.fetch(request);
    },
    config(): StudioConfig {
      return buildConfig(options, agents, pipelines, stores, sandboxRegistry.size, modelRegistry);
    },
    close() {
      beginClose();
    },
    async shutdown(shutdownOptions = {}) {
      beginClose();
      const failures: unknown[] = [];

      try {
        await runLifecycle.drain(shutdownOptions.timeoutMs ?? 30_000);
      } catch (error) {
        failures.push(error);
      }

      try {
        await sandboxRegistry.disposeAll();
      } catch (error) {
        failures.push(error);
      }

      if (failures.length === 1) throw failures[0];

      if (failures.length > 1) {
        throw new AggregateError(failures, "Failed to shut down Anvia Studio.");
      }
    },
  };

  if (stores.sessions !== undefined) Object.assign(studio, { sessionStore: stores.sessions });

  if (stores.traces !== undefined) Object.assign(studio, { traceStore: stores.traces });

  return studio;
}

function withStudioTraceObserver(
  studioAgent: StudioAgent,
  traceStore: StudioTraceStore | undefined,
): StudioAgent {
  if (traceStore === undefined) return studioAgent;

  const existing = studioAgent.agent.observability;
  const studioObserver = existing?.observers.studio;

  if (studioObserver !== undefined && !(studioObserver instanceof StudioTraceObserver)) {
    throw new TypeError('Studio reserves the observer name "studio" for local trace persistence.');
  }

  for (const [name, observer] of Object.entries(existing?.observers ?? {})) {
    if (observer instanceof StudioTraceObserver && name !== "studio") {
      throw new TypeError('StudioTraceObserver must be registered with the name "studio".');
    }
  }

  return {
    ...studioAgent,
    agent: cloneAgent(studioAgent.agent, {
      observability: {
        observers: {
          ...existing?.observers,
          studio: studioObserver ?? new StudioTraceObserver({ store: traceStore }),
        },
        primaryTrace: "studio",
        errorPolicy: existing?.errorPolicy ?? "ignore",
      },
    }),
  };
}

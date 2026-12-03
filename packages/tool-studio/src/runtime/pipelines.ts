import { type JsonObject, type JsonValue, Usage } from "@anvia/core/completion";
import type { PipelineRunEvent } from "@anvia/core/pipeline";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type {
  AgentRunStreamEvent,
  StudioPipeline,
  StudioPipelineDetail,
  StudioPipelineLogStore,
  StudioPipelineReplayRequest,
  StudioPipelineRunRequest,
  StudioPipelineRunResponse,
  StudioPipelineRunSaveInput,
  StudioPipelineRunStore,
  StudioPipelineStageRunRecord,
} from "../types";
import { pipelineConfig } from "./config";
import { serializeError } from "./errors";
import { errorResponse } from "./http";
import { toJsonValue } from "./json";
import {
  appendPipelineLog,
  emitPipelineLog,
  pipelineRunCompletedLog,
  pipelineRunFailedLog,
  pipelineRunReceivedLog,
  pipelineRunStartedLog,
  pipelineStageLog,
} from "./pipeline-logs";
import { AsyncEventQueue } from "./runs";
import type { StudioRunLease, StudioRunLifecycle } from "./run-lifecycle";
import { streamStudioJsonl } from "./streams";
import { isJsonObject, isJsonValue, isObject } from "./type-guards";

export function registerPipelineRoutes(
  app: Hono,
  props: {
    pipelines: StudioPipeline[];
    pipelineMap: Map<string, StudioPipeline>;
    logStore?: StudioPipelineLogStore;
    runStore?: StudioPipelineRunStore;
    runLifecycle: StudioRunLifecycle;
  },
): void {
  app.get("/pipelines", (c) =>
    c.json({
      pipelines: props.pipelines.map(pipelineConfig),
    }),
  );

  app.get("/pipelines/:pipelineId", (c) => {
    const pipeline = props.pipelineMap.get(c.req.param("pipelineId"));

    if (pipeline === undefined) {
      return errorResponse(c, 404, "not_found", "Pipeline not found");
    }

    return c.json(pipelineDetail(pipeline));
  });

  app.get("/pipelines/:pipelineId/logs", async (c) => {
    const pipelineId = c.req.param("pipelineId");

    if (!props.pipelineMap.has(pipelineId)) {
      return errorResponse(c, 404, "not_found", "Pipeline not found");
    }

    if (props.logStore === undefined) {
      return errorResponse(
        c,
        501,
        "unsupported_capability",
        'Capability "pipelines.logs" is not implemented by this runner',
        { capability: "pipelines", operation: "logs" },
      );
    }

    const limit = parsePipelineLogLimit(c.req.query("limit"));

    if (limit === undefined) {
      return errorResponse(c, 400, "bad_request", "limit must be a positive integer");
    }

    const after = parsePipelineLogAfter(c.req.query("after"));

    if (after === false) {
      return errorResponse(c, 400, "bad_request", "after must be a non-negative integer");
    }

    const listInput: Parameters<typeof props.logStore.listPipelineLogs>[0] = {
      pipelineId,
      limit,
    };

    if (after !== undefined) listInput.after = after;

    const logs = await props.logStore.listPipelineLogs(listInput);
    const last = logs.at(-1);
    const response: { logs: typeof logs; nextCursor?: number } = { logs };

    if (logs.length === limit && last !== undefined) response.nextCursor = last.sequence;

    return c.json(response);
  });

  app.get("/pipelines/:pipelineId/runs", async (c) => {
    const pipelineId = c.req.param("pipelineId");

    if (!props.pipelineMap.has(pipelineId)) {
      return errorResponse(c, 404, "not_found", "Pipeline not found");
    }

    if (props.runStore === undefined) {
      return errorResponse(
        c,
        501,
        "unsupported_capability",
        'Capability "pipelines.runs" is not implemented by this runner',
        { capability: "pipelines", operation: "runs" },
      );
    }

    const limit = parsePipelineLogLimit(c.req.query("limit"));

    if (limit === undefined) {
      return errorResponse(c, 400, "bad_request", "limit must be a positive integer");
    }

    const runs = await props.runStore.listPipelineRuns({ pipelineId, limit });
    return c.json({ runs });
  });

  app.post("/pipelines/:pipelineId/runs", async (c) => {
    const pipeline = props.pipelineMap.get(c.req.param("pipelineId"));

    if (pipeline === undefined) {
      return errorResponse(c, 404, "not_found", "Pipeline not found");
    }

    const body = await parsePipelineRunRequest(c);

    if ("error" in body) {
      return body.error;
    }

    return executeTrackedPipelineRun(c, props, pipeline, body);
  });

  app.post("/pipelines/:pipelineId/runs/:runId/replay", async (c) => {
    const pipeline = props.pipelineMap.get(c.req.param("pipelineId"));

    if (pipeline === undefined) {
      return errorResponse(c, 404, "not_found", "Pipeline not found");
    }

    if (props.runStore === undefined) {
      return errorResponse(
        c,
        501,
        "unsupported_capability",
        'Capability "pipelines.runs" is not implemented by this runner',
        { capability: "pipelines", operation: "runs" },
      );
    }

    const body = await parsePipelineReplayRequest(c);

    if ("error" in body) {
      return body.error;
    }

    const sourceRunId = c.req.param("runId");
    const sourceRun = await props.runStore.getPipelineRun({
      pipelineId: pipeline.id,
      runId: sourceRunId,
    });

    if (sourceRun === undefined) {
      return errorResponse(c, 404, "not_found", "Pipeline run not found");
    }

    if (sourceRun.status === "running") {
      return errorResponse(c, 409, "conflict", "Cannot replay a running pipeline run");
    }

    const replayRequest: StudioPipelineRunRequest = {
      input: sourceRun.input,
      metadata: replayMetadata(sourceRun.metadata, body.metadata, sourceRun.runId),
    };

    if (body.stream !== undefined) replayRequest.stream = body.stream;

    return executeTrackedPipelineRun(c, props, pipeline, replayRequest);
  });
}

async function executeTrackedPipelineRun(
  c: Context,
  props: {
    logStore?: StudioPipelineLogStore;
    runStore?: StudioPipelineRunStore;
    runLifecycle: StudioRunLifecycle;
  },
  pipeline: StudioPipeline,
  body: StudioPipelineRunRequest,
): Promise<Response> {
  const lease = props.runLifecycle.start(c.req.raw.signal);

  if (lease === undefined) {
    return errorResponse(c, 503, "service_unavailable", "Anvia Studio is shutting down");
  }

  try {
    return await executePipelineRun(c, props, pipeline, body, lease);
  } catch (error) {
    lease.finish();
    throw error;
  }
}

async function executePipelineRun(
  c: Context,
  props: {
    logStore?: StudioPipelineLogStore;
    runStore?: StudioPipelineRunStore;
  },
  pipeline: StudioPipeline,
  body: StudioPipelineRunRequest,
  lease: StudioRunLease,
): Promise<Response> {
  const runId = globalThis.crypto.randomUUID();
  const startedAt = Date.now();
  const startedAtIso = new Date(startedAt).toISOString();
  const receivedInput: Parameters<typeof pipelineRunReceivedLog>[0] = {
    pipeline,
    runId,
    stream: body.stream === true,
    input: body.input,
  };

  if (body.metadata !== undefined) receivedInput.metadata = body.metadata;

  await appendPipelineLog(props.logStore, pipelineRunReceivedLog(receivedInput));
  const runningRecord: StudioPipelineRunSaveInput = {
    runId,
    pipelineId: pipeline.id,
    status: "running",
    input: body.input,
    startedAt: startedAtIso,
  };

  if (body.metadata !== undefined) runningRecord.metadata = body.metadata;

  await savePipelineRun(props.runStore, runningRecord);

  if (body.stream === true) {
    const streamOptions: Parameters<typeof streamPipelineRun>[1] = {
      pipeline,
      runId,
      input: body.input,
      startedAt,
      startedAtIso,
      onFinish: lease.finish,
    };

    if (body.metadata !== undefined) streamOptions.metadata = body.metadata;

    if (props.logStore !== undefined) streamOptions.logStore = props.logStore;

    if (props.runStore !== undefined) streamOptions.runStore = props.runStore;

    streamOptions.abortSignal = lease.abortSignal;
    return streamPipelineRun(c, streamOptions);
  }

  const stageRecords = new Map<string, StudioPipelineStageRunRecord>();

  try {
    await appendPipelineLog(props.logStore, pipelineRunStartedLog(pipeline, runId));
    const result = await pipeline.pipeline.run({
      input: body.input,
      runId,
      metadata: body.metadata,
      abortSignal: lease.abortSignal,
      observer: {
        async onEvent(event) {
          recordPipelineStageEvent(stageRecords, event);
          await appendPipelineLog(props.logStore, pipelineStageLog(event, pipeline.id));
        },
      },
      failOnObserverError: true,
    });
    const output = result.output;
    const jsonOutput = toJsonValue(output);
    const endedAt = Date.now();
    const successRecord: StudioPipelineRunSaveInput = {
      runId,
      pipelineId: pipeline.id,
      status: "success",
      input: body.input,
      output: jsonOutput,
      stages: [...stageRecords.values()],
      startedAt: startedAtIso,
      endedAt: new Date(endedAt).toISOString(),
      durationMs: endedAt - startedAt,
    };

    if (body.metadata !== undefined) successRecord.metadata = body.metadata;

    await savePipelineRun(props.runStore, successRecord);
    try {
      await appendPipelineLog(
        props.logStore,
        pipelineRunCompletedLog({
          pipelineId: pipeline.id,
          runId,
          durationMs: endedAt - startedAt,
          output: jsonOutput,
        }),
      );
    } catch {}
    const response: StudioPipelineRunResponse = {
      runId,
      pipelineId: pipeline.id,
      output: jsonOutput,
    };
    return c.json(response);
  } catch (error) {
    const endedAt = Date.now();
    const errorRecord: StudioPipelineRunSaveInput = {
      runId,
      pipelineId: pipeline.id,
      status: "error",
      input: body.input,
      error: serializeError(error),
      stages: [...stageRecords.values()],
      startedAt: startedAtIso,
      endedAt: new Date(endedAt).toISOString(),
      durationMs: endedAt - startedAt,
    };

    if (body.metadata !== undefined) errorRecord.metadata = body.metadata;

    try {
      await savePipelineRun(props.runStore, errorRecord);
    } catch {}
    try {
      await appendPipelineLog(
        props.logStore,
        pipelineRunFailedLog(pipeline.id, runId, error, startedAt),
      );
    } catch {}
    return errorResponse(c, 500, "internal_error", "Pipeline run failed", serializeError(error));
  } finally {
    lease.finish();
  }
}

function pipelineDetail(pipeline: StudioPipeline): StudioPipelineDetail {
  const graph = pipeline.pipeline.graph();
  graph.id = pipeline.id;
  const detail: StudioPipelineDetail = {
    ...pipelineConfig(pipeline),
    graph,
  };
  const inputSchema = pipelineInputJsonSchema(pipeline);

  if (inputSchema !== undefined) detail.inputSchema = inputSchema;

  return detail;
}

/** Best-effort JSON Schema of the pipeline input; undefined when it cannot be represented. */
function pipelineInputJsonSchema(pipeline: StudioPipeline): JsonObject | undefined {
  const schema: unknown = pipeline.pipeline.inputSchema;

  if (schema === undefined) {
    return undefined;
  }

  try {
    const jsonSchema = z.toJSONSchema(schema as z.ZodType, { io: "input", unrepresentable: "any" });
    const { $schema: _dialect, ...rest } = jsonSchema as Record<string, unknown>;
    const value = toJsonValue(rest);
    return isJsonObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function streamPipelineRun(
  _c: Context,
  props: {
    pipeline: StudioPipeline;
    runId: string;
    input: JsonValue;
    startedAt: number;
    startedAtIso: string;
    metadata?: JsonObject;
    logStore?: StudioPipelineLogStore;
    runStore?: StudioPipelineRunStore;
    abortSignal?: AbortSignal;
    onFinish: () => void;
  },
): Response {
  const streamAbort = new AbortController();
  const combinedAbortSignal =
    props.abortSignal !== undefined
      ? AbortSignal.any([props.abortSignal, streamAbort.signal])
      : streamAbort.signal;
  let settled = false;
  const innerProps: Parameters<typeof pipelineRunEvents>[0] = {
    pipeline: props.pipeline,
    runId: props.runId,
    input: props.input,
    startedAt: props.startedAt,
    startedAtIso: props.startedAtIso,
    abortSignal: combinedAbortSignal,
    onSettled: () => {
      settled = true;
    },
  };

  if (props.metadata !== undefined) innerProps.metadata = props.metadata;

  if (props.logStore !== undefined) innerProps.logStore = props.logStore;

  if (props.runStore !== undefined) innerProps.runStore = props.runStore;

  const inner = pipelineRunEvents(innerProps);
  const iterator = inner[Symbol.asyncIterator]();
  let finished = false;
  const finish = () => {
    if (finished) return;

    finished = true;
    props.onFinish();
  };

  const tracked: AsyncIterable<AgentRunStreamEvent> = {
    [Symbol.asyncIterator](): AsyncIterator<AgentRunStreamEvent> {
      return {
        async next(): Promise<IteratorResult<AgentRunStreamEvent>> {
          try {
            const result = await iterator.next();

            if (result.done === true) {
              finish();
            }

            return result;
          } catch (error) {
            finish();
            throw error;
          }
        },
        async return(): Promise<IteratorResult<AgentRunStreamEvent>> {
          const cancelError = new Error("Pipeline stream cancelled in Anvia Studio.");
          streamAbort.abort(cancelError);
          try {
            return (await iterator.return?.()) ?? { done: true, value: undefined };
          } finally {
            if (!settled) {
              settled = true;
              const endedAt = Date.now();
              const cancelledRecord: StudioPipelineRunSaveInput = {
                runId: props.runId,
                pipelineId: props.pipeline.id,
                status: "error",
                input: props.input,
                error: serializeError(cancelError),
                startedAt: props.startedAtIso,
                endedAt: new Date(endedAt).toISOString(),
                durationMs: endedAt - props.startedAt,
              };

              if (props.metadata !== undefined) cancelledRecord.metadata = props.metadata;

              try {
                await savePipelineRun(props.runStore, cancelledRecord);
              } catch {}
            }

            finish();
          }
        },
      };
    },
  };

  return streamStudioJsonl(tracked);
}

async function* pipelineRunEvents(props: {
  pipeline: StudioPipeline;
  runId: string;
  input: JsonValue;
  startedAt: number;
  startedAtIso: string;
  metadata?: JsonObject;
  logStore?: StudioPipelineLogStore;
  runStore?: StudioPipelineRunStore;
  abortSignal?: AbortSignal;
  onSettled: () => void;
}): AsyncIterable<AgentRunStreamEvent> {
  let run: Promise<void> | undefined;

  try {
    yield* emitPipelineLog(props.logStore, pipelineRunStartedLog(props.pipeline, props.runId));

    const events = new AsyncEventQueue<AgentRunStreamEvent>();
    const stageRecords = new Map<string, StudioPipelineStageRunRecord>();
    run = props.pipeline.pipeline
      .run({
        input: props.input,
        runId: props.runId,
        metadata: props.metadata,
        abortSignal: props.abortSignal,
        observer: {
          async onEvent(event: PipelineRunEvent) {
            recordPipelineStageEvent(stageRecords, event);
            const log = await appendPipelineLog(
              props.logStore,
              pipelineStageLog(event, props.pipeline.id),
            );

            if (log !== undefined) {
              events.push({ type: "pipeline_log", log });
            }
          },
        },
        failOnObserverError: true,
      })
      .then(async ({ output }) => {
        const jsonOutput = toJsonValue(output);
        const endedAt = Date.now();
        const successRecord: StudioPipelineRunSaveInput = {
          runId: props.runId,
          pipelineId: props.pipeline.id,
          status: "success",
          input: props.input,
          output: jsonOutput,
          stages: [...stageRecords.values()],
          startedAt: props.startedAtIso,
          endedAt: new Date(endedAt).toISOString(),
          durationMs: endedAt - props.startedAt,
        };

        if (props.metadata !== undefined) successRecord.metadata = props.metadata;

        await savePipelineRun(props.runStore, successRecord);
        props.onSettled();
        try {
          const log = await appendPipelineLog(
            props.logStore,
            pipelineRunCompletedLog({
              pipelineId: props.pipeline.id,
              runId: props.runId,
              durationMs: endedAt - props.startedAt,
              output: jsonOutput,
            }),
          );

          if (log !== undefined) {
            events.push({ type: "pipeline_log", log });
          }
        } catch {}

        events.push({
          type: "pipeline_final",
          runId: props.runId,
          pipelineId: props.pipeline.id,
          output: jsonOutput,
        });
      })
      .catch(async (error) => {
        const endedAt = Date.now();
        const errorRecord: StudioPipelineRunSaveInput = {
          runId: props.runId,
          pipelineId: props.pipeline.id,
          status: "error",
          input: props.input,
          error: serializeError(error),
          stages: [...stageRecords.values()],
          startedAt: props.startedAtIso,
          endedAt: new Date(endedAt).toISOString(),
          durationMs: endedAt - props.startedAt,
        };

        if (props.metadata !== undefined) errorRecord.metadata = props.metadata;

        try {
          await savePipelineRun(props.runStore, errorRecord);
          props.onSettled();
        } catch {}
        try {
          const log = await appendPipelineLog(
            props.logStore,
            pipelineRunFailedLog(props.pipeline.id, props.runId, error, props.startedAt),
          );

          if (log !== undefined) {
            events.push({ type: "pipeline_log", log });
          }
        } catch {}

        events.push({ type: "error", error: serializeError(error), usage: Usage.empty() });
      })
      .finally(() => events.close());

    while (true) {
      const next = await events.next();

      if (next.done === true) {
        break;
      }

      yield next.value;
    }
  } finally {
    if (run !== undefined) {
      await run;
    }
  }
}

async function savePipelineRun(
  store: StudioPipelineRunStore | undefined,
  input: StudioPipelineRunSaveInput,
) {
  return store?.savePipelineRun(input);
}

function recordPipelineStageEvent(
  records: Map<string, StudioPipelineStageRunRecord>,
  event: PipelineRunEvent,
): void {
  const key = JSON.stringify(event.node.path);
  const existing = records.get(key);
  const now = new Date().toISOString();

  if (event.type === "stage_started") {
    const next: StudioPipelineStageRunRecord = {
      ...existing,
      path: [...event.node.path],
      status: "running",
      startedAt: now,
    };

    if (event.input !== undefined) next.input = toJsonValue(event.input);

    records.set(key, next);
    return;
  }

  if (event.type === "stage_completed") {
    const next: StudioPipelineStageRunRecord = {
      ...existing,
      path: [...event.node.path],
      status: "completed",
      durationMs: event.durationMs,
      endedAt: now,
    };

    if (event.output !== undefined) next.output = toJsonValue(event.output);

    records.set(key, next);
    return;
  }

  const next: StudioPipelineStageRunRecord = {
    ...existing,
    path: [...event.node.path],
    status: "failed",
    durationMs: event.durationMs,
    endedAt: now,
    error: serializeError(event.error),
  };
  records.set(key, next);
}

async function parsePipelineRunRequest(
  c: Context,
): Promise<StudioPipelineRunRequest | { error: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { error: errorResponse(c, 400, "bad_request", "Request body must be JSON") };
  }

  if (!isObject(body)) {
    return { error: errorResponse(c, 400, "bad_request", "Request body must be an object") };
  }

  if (!("input" in body) || !isJsonValue(body.input)) {
    return { error: errorResponse(c, 400, "bad_request", "input must be JSON-compatible") };
  }

  const request: StudioPipelineRunRequest = {
    input: body.input,
  };

  if ("stream" in body) {
    if (typeof body.stream !== "boolean") {
      return { error: errorResponse(c, 400, "bad_request", "stream must be a boolean") };
    }

    request.stream = body.stream;
  }

  if ("metadata" in body) {
    if (!isJsonObject(body.metadata)) {
      return { error: errorResponse(c, 400, "bad_request", "metadata must be an object") };
    }

    request.metadata = body.metadata;
  }

  return request;
}

async function parsePipelineReplayRequest(
  c: Context,
): Promise<StudioPipelineReplayRequest | { error: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { error: errorResponse(c, 400, "bad_request", "Request body must be JSON") };
  }

  if (!isObject(body)) {
    return { error: errorResponse(c, 400, "bad_request", "Request body must be an object") };
  }

  const request: StudioPipelineReplayRequest = {};

  if ("stream" in body) {
    if (typeof body.stream !== "boolean") {
      return { error: errorResponse(c, 400, "bad_request", "stream must be a boolean") };
    }

    request.stream = body.stream;
  }

  if ("metadata" in body) {
    if (!isJsonObject(body.metadata)) {
      return { error: errorResponse(c, 400, "bad_request", "metadata must be an object") };
    }

    request.metadata = body.metadata;
  }

  return request;
}

function replayMetadata(
  sourceMetadata: JsonObject | undefined,
  requestMetadata: JsonObject | undefined,
  sourceRunId: string,
): JsonObject {
  const metadata: JsonObject = {};
  Object.assign(metadata, sourceMetadata, requestMetadata);
  metadata.replayOf = sourceRunId;
  return metadata;
}

function parsePipelineLogLimit(value: string | undefined): number | undefined {
  if (value === undefined || value.trim().length === 0) {
    return 200;
  }

  const limit = Number(value);

  if (!Number.isInteger(limit) || limit <= 0) {
    return undefined;
  }

  return Math.min(limit, 1000);
}

function parsePipelineLogAfter(value: string | undefined): number | undefined | false {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }

  const after = Number(value);

  if (!Number.isInteger(after) || after < 0) {
    return false;
  }

  return after;
}

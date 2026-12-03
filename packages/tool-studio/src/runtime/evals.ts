import { runEvalSuite } from "@anvia/core/evals";
import type { Context, Hono } from "hono";
import type { StudioEvalRunRequest, StudioEvalRunResponse, StudioEvalSuite } from "../types";
import { serializeError } from "./errors";
import { evalConfig } from "./eval-config";
import { errorResponse } from "./http";
import { toJsonValue } from "./json";
import type { StudioRunLifecycle } from "./run-lifecycle";
import { isJsonObject, isObject, isPositiveInteger } from "./type-guards";

export function registerEvalRoutes(
  app: Hono,
  props: {
    evals: StudioEvalSuite[];
    evalMap: Map<string, StudioEvalSuite>;
    runLifecycle?: StudioRunLifecycle;
  },
): void {
  app.get("/evals", (c) =>
    c.json({
      evals: props.evals.map(evalConfig),
    }),
  );

  app.get("/evals/:evalId", (c) => {
    const suite = props.evalMap.get(c.req.param("evalId"));

    if (suite === undefined) {
      return errorResponse(c, 404, "not_found", "Eval suite not found");
    }

    return c.json(evalConfig(suite));
  });

  app.post("/evals/:evalId/runs", async (c) => {
    const suite = props.evalMap.get(c.req.param("evalId"));

    if (suite === undefined) {
      return errorResponse(c, 404, "not_found", "Eval suite not found");
    }

    const body = await parseEvalRunRequest(c);

    if ("error" in body) {
      return body.error;
    }

    const lease = props.runLifecycle?.start(c.req.raw.signal);

    if (props.runLifecycle !== undefined && lease === undefined) {
      return errorResponse(c, 503, "service_unavailable", "Anvia Studio is shutting down");
    }

    const runId = globalThis.crypto.randomUUID();
    const startedAt = Date.now();
    const runOptions: Parameters<typeof runEvalSuite>[0] = {
      ...suite,
      signal: lease?.abortSignal ?? c.req.raw.signal,
    };

    if (body.concurrency !== undefined) runOptions.concurrency = body.concurrency;

    try {
      const result = await runEvalSuite(runOptions);
      const endedAt = Date.now();
      const jsonResult = toJsonValue(result);
      const response: StudioEvalRunResponse = {
        runId,
        suiteId: suite.id ?? suite.name,
        startedAt: new Date(startedAt).toISOString(),
        endedAt: new Date(endedAt).toISOString(),
        durationMs: endedAt - startedAt,
        result: isJsonObject(jsonResult) ? jsonResult : { value: jsonResult },
      };
      return c.json(response);
    } catch (error) {
      return errorResponse(c, 500, "internal_error", "Eval run failed", serializeError(error));
    } finally {
      lease?.finish();
    }
  });
}

async function parseEvalRunRequest(
  c: Context,
): Promise<StudioEvalRunRequest | { error: Response }> {
  const rawText = await c.req.text();
  let body: unknown = {};

  if (rawText.trim().length > 0) {
    try {
      body = JSON.parse(rawText);
    } catch {
      return { error: errorResponse(c, 400, "bad_request", "Request body must be JSON") };
    }
  }

  if (!isObject(body)) {
    return { error: errorResponse(c, 400, "bad_request", "Request body must be an object") };
  }

  const request: StudioEvalRunRequest = {};

  if ("concurrency" in body) {
    if (!isPositiveInteger(body.concurrency)) {
      return {
        error: errorResponse(c, 400, "bad_request", "concurrency must be a positive integer"),
      };
    }

    request.concurrency = body.concurrency;
  }

  return request;
}

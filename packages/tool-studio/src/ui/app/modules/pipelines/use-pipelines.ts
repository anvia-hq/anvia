import { createFetchEventTransport, EventStreamHttpError } from "@anvia/client/transport";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  StudioConfig,
  StudioPipelineDetail,
  StudioPipelineLogEntry,
  StudioPipelineRunRecord,
} from "../../../../types";
import { eventStreamResponseErrorMessage } from "../../app-errors";
import { isErrorStreamEvent, isPipelineFinalEvent, isPipelineLogEvent } from "../../app-helpers";
import { errorMessage } from "../shared/format";
import { nextPaint } from "../shared/transcript";
import { defaultPipelineInput } from "./pipeline-input";

type PipelineRunStreamRequest = {
  endpoint: string;
  body: Record<string, unknown>;
};

const pipelineRunStreamTransport = createFetchEventTransport<PipelineRunStreamRequest, unknown>({
  endpoint: ({ request }) => request.endpoint,
  method: "POST",
  format: "jsonl",
  headers: { "content-type": "application/json" },
  body: ({ request }) => JSON.stringify(request.body),
});

export function usePipelines(props: {
  active: boolean;
  enabled: boolean;
  pipelines: StudioConfig["pipelines"];
  onError: (message: string) => void;
  onStatus: (status: string) => void;
}) {
  const [selectedPipelineId, setSelectedPipelineId] = useState("");
  const [pipelineDetail, setPipelineDetail] = useState<StudioPipelineDetail | undefined>();
  const [pipelineLogs, setPipelineLogs] = useState<StudioPipelineLogEntry[]>([]);
  const [pipelineRuns, setPipelineRuns] = useState<StudioPipelineRunRecord[]>([]);
  const [pipelineRunInput, setPipelineRunInputState] = useState(() =>
    defaultPipelineInput(undefined),
  );
  const runInputsRef = useRef(new Map<string, string>());
  const selectedPipelineIdRef = useRef("");
  const setPipelineRunInput = useCallback((value: string) => {
    setPipelineRunInputState(value);
    runInputsRef.current.set(selectedPipelineIdRef.current, value);
  }, []);
  const [pipelineRunOutput, setPipelineRunOutput] = useState("");
  const [pipelineRunError, setPipelineRunError] = useState("");
  const [activePipelineRunId, setActivePipelineRunId] = useState("");
  const [pipelineDetailLoadState, setPipelineDetailLoadState] = useState<"idle" | "loading">(
    "idle",
  );
  const [pipelineLogLoadState, setPipelineLogLoadState] = useState<"idle" | "loading">("idle");
  const [pipelineRunLoadState, setPipelineRunLoadState] = useState<"idle" | "loading">("idle");
  const [pipelineRunState, setPipelineRunState] = useState<"idle" | "running">("idle");
  const pipelineDetailRequestRef = useRef(0);
  const pipelineLogRequestRef = useRef(0);
  const pipelineRunRequestRef = useRef(0);
  const pipelineDetailAbortRef = useRef<AbortController | undefined>(undefined);
  const pipelineLogAbortRef = useRef<AbortController | undefined>(undefined);
  const pipelineRunAbortRef = useRef<AbortController | undefined>(undefined);
  const pipelineStreamAbortRef = useRef<AbortController | undefined>(undefined);
  const pipelineStreamEpochRef = useRef(0);

  const abortActivePipelineStream = useCallback(() => {
    pipelineStreamEpochRef.current += 1;
    pipelineStreamAbortRef.current?.abort();
    pipelineStreamAbortRef.current = undefined;
  }, []);

  useEffect(
    () => () => {
      pipelineDetailRequestRef.current += 1;
      pipelineLogRequestRef.current += 1;
      pipelineRunRequestRef.current += 1;
      pipelineDetailAbortRef.current?.abort();
      pipelineLogAbortRef.current?.abort();
      pipelineRunAbortRef.current?.abort();
      abortActivePipelineStream();
    },
    [abortActivePipelineStream],
  );

  const loadPipelineLogs = useCallback(
    async (pipelineId: string): Promise<StudioPipelineLogEntry[]> => {
      pipelineLogRequestRef.current += 1;
      const requestId = pipelineLogRequestRef.current;
      pipelineLogAbortRef.current?.abort();

      if (!props.enabled || pipelineId.length === 0) {
        pipelineLogAbortRef.current = undefined;
        setPipelineLogs([]);
        setPipelineLogLoadState("idle");
        return [];
      }

      const controller = new AbortController();
      pipelineLogAbortRef.current = controller;
      setPipelineLogLoadState("loading");
      try {
        const params = new URLSearchParams({ limit: "1000" });
        const response = await fetch(
          `/pipelines/${encodeURIComponent(pipelineId)}/logs?${params}`,
          {
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          throw new Error(`Pipeline logs failed with HTTP ${response.status}`);
        }

        const body = (await response.json()) as { logs: StudioPipelineLogEntry[] };

        if (pipelineLogRequestRef.current === requestId && !controller.signal.aborted) {
          setPipelineLogs(body.logs);
        }

        return body.logs;
      } catch (loadError) {
        if (pipelineLogRequestRef.current === requestId && !controller.signal.aborted) {
          props.onError(errorMessage(loadError));
          setPipelineLogs([]);
        }

        return [];
      } finally {
        if (pipelineLogRequestRef.current === requestId) {
          setPipelineLogLoadState("idle");
        }
      }
    },
    [props.enabled, props.onError],
  );

  const loadPipelineRuns = useCallback(
    async (pipelineId: string): Promise<StudioPipelineRunRecord[]> => {
      pipelineRunRequestRef.current += 1;
      const requestId = pipelineRunRequestRef.current;
      pipelineRunAbortRef.current?.abort();

      if (!props.enabled || pipelineId.length === 0) {
        pipelineRunAbortRef.current = undefined;
        setPipelineRuns([]);
        setPipelineRunLoadState("idle");
        return [];
      }

      const controller = new AbortController();
      pipelineRunAbortRef.current = controller;
      setPipelineRunLoadState("loading");
      try {
        const params = new URLSearchParams({ limit: "50" });
        const response = await fetch(
          `/pipelines/${encodeURIComponent(pipelineId)}/runs?${params}`,
          {
            signal: controller.signal,
          },
        );

        if (!response.ok) {
          throw new Error(`Pipeline runs failed with HTTP ${response.status}`);
        }

        const body = (await response.json()) as { runs: StudioPipelineRunRecord[] };

        if (pipelineRunRequestRef.current === requestId && !controller.signal.aborted) {
          setPipelineRuns(body.runs);
        }

        return body.runs;
      } catch (loadError) {
        if (pipelineRunRequestRef.current === requestId && !controller.signal.aborted) {
          props.onError(errorMessage(loadError));
          setPipelineRuns([]);
        }

        return [];
      } finally {
        if (pipelineRunRequestRef.current === requestId) {
          setPipelineRunLoadState("idle");
        }
      }
    },
    [props.enabled, props.onError],
  );

  const loadPipeline = useCallback(
    async (pipelineId: string) => {
      pipelineDetailRequestRef.current += 1;
      const requestId = pipelineDetailRequestRef.current;
      pipelineDetailAbortRef.current?.abort();

      if (!props.enabled || pipelineId.length === 0) {
        pipelineDetailAbortRef.current = undefined;
        pipelineLogRequestRef.current += 1;
        pipelineRunRequestRef.current += 1;
        pipelineLogAbortRef.current?.abort();
        pipelineRunAbortRef.current?.abort();
        setPipelineDetail(undefined);
        setPipelineLogs([]);
        setPipelineRuns([]);
        setPipelineDetailLoadState("idle");
        setPipelineLogLoadState("idle");
        setPipelineRunLoadState("idle");
        return;
      }

      const controller = new AbortController();
      pipelineDetailAbortRef.current = controller;
      setPipelineDetailLoadState("loading");
      props.onError("");
      try {
        const response = await fetch(`/pipelines/${encodeURIComponent(pipelineId)}`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`Pipeline load failed with HTTP ${response.status}`);
        }

        const detail = (await response.json()) as StudioPipelineDetail;

        if (pipelineDetailRequestRef.current !== requestId || controller.signal.aborted) {
          return;
        }

        selectedPipelineIdRef.current = pipelineId;
        setSelectedPipelineId(pipelineId);
        setPipelineDetail(detail);
        setPipelineRunInputState(
          runInputsRef.current.get(pipelineId) ??
            defaultPipelineInput(detail.inputSchema, detail.metadata),
        );
        await Promise.all([loadPipelineLogs(pipelineId), loadPipelineRuns(pipelineId)]);
      } catch (loadError) {
        if (pipelineDetailRequestRef.current === requestId && !controller.signal.aborted) {
          props.onError(errorMessage(loadError));
          setPipelineDetail(undefined);
        }
      } finally {
        if (pipelineDetailRequestRef.current === requestId) {
          setPipelineDetailLoadState("idle");
        }
      }
    },
    [loadPipelineLogs, loadPipelineRuns, props.enabled, props.onError],
  );

  useEffect(() => {
    if (!props.active) {
      return;
    }

    const pipelineId = selectedPipelineId || props.pipelines[0]?.id || "";

    if (pipelineId.length > 0) {
      void loadPipeline(pipelineId);
    }
  }, [props.active, props.pipelines, loadPipeline, selectedPipelineId]);

  async function consumePipelineRunStream(
    events: AsyncIterable<unknown>,
    epoch: number,
    signal: AbortSignal,
  ) {
    for await (const event of events) {
      if (pipelineStreamEpochRef.current !== epoch || signal.aborted) {
        return;
      }

      if (isPipelineLogEvent(event)) {
        if (event.log.runId !== undefined) {
          setActivePipelineRunId((current) => current || event.log.runId || "");
        }

        appendPipelineLogEntry(event.log);
        await nextPaint();
        continue;
      }

      if (isPipelineFinalEvent(event)) {
        setPipelineRunOutput(formatPipelineOutput(event.output));
        await nextPaint();
        continue;
      }

      if (isErrorStreamEvent(event)) {
        throw new Error(formatRunStreamError(event.error));
      }
    }
  }

  async function runPipeline() {
    const pipelineId = selectedPipelineId || props.pipelines[0]?.id || "";

    if (
      pipelineId.length === 0 ||
      pipelineRunState === "running" ||
      pipelineStreamAbortRef.current !== undefined
    ) {
      return;
    }

    let input: unknown;
    try {
      input = JSON.parse(pipelineRunInput);
    } catch {
      const message = "Pipeline input must be valid JSON";
      setPipelineRunError(message);
      props.onError(message);
      return;
    }

    abortActivePipelineStream();
    const epoch = pipelineStreamEpochRef.current;
    const controller = new AbortController();
    pipelineStreamAbortRef.current = controller;
    setPipelineRunState("running");
    setPipelineRunOutput("");
    setPipelineRunError("");
    setActivePipelineRunId("");
    props.onError("");
    try {
      await consumePipelineRunStream(
        pipelineRunStreamTransport.send({
          abortSignal: controller.signal,
          request: {
            endpoint: `/pipelines/${encodeURIComponent(pipelineId)}/runs`,
            body: {
              input,
              stream: true,
              metadata: { source: "anvia-studio" },
            },
          },
        }),
        epoch,
        controller.signal,
      );

      if (pipelineStreamEpochRef.current !== epoch || controller.signal.aborted) {
        return;
      }

      await Promise.all([loadPipelineLogs(pipelineId), loadPipelineRuns(pipelineId)]);

      if (pipelineStreamEpochRef.current === epoch && !controller.signal.aborted) {
        props.onStatus("Connected");
      }
    } catch (runError) {
      if (pipelineStreamEpochRef.current === epoch && !controller.signal.aborted) {
        const message = pipelineStreamErrorMessage(runError, "Pipeline run failed");
        setPipelineRunError(message);
        props.onError(message);
        await Promise.all([loadPipelineLogs(pipelineId), loadPipelineRuns(pipelineId)]);
      }
    } finally {
      if (pipelineStreamAbortRef.current === controller) {
        pipelineStreamAbortRef.current = undefined;
      }

      if (pipelineStreamEpochRef.current === epoch) {
        setPipelineRunState("idle");
      }
    }
  }

  function stopPipeline() {
    if (pipelineRunState !== "running") {
      return;
    }

    abortActivePipelineStream();
    setPipelineRunState("idle");
    const pipelineId = selectedPipelineId || props.pipelines[0]?.id || "";

    if (pipelineId.length > 0) {
      void Promise.all([loadPipelineLogs(pipelineId), loadPipelineRuns(pipelineId)]);
    }
  }

  async function replayPipelineRun(runId: string) {
    const pipelineId = selectedPipelineId || props.pipelines[0]?.id || "";

    if (
      pipelineId.length === 0 ||
      runId.length === 0 ||
      pipelineRunState === "running" ||
      pipelineStreamAbortRef.current !== undefined
    ) {
      return;
    }

    abortActivePipelineStream();
    const epoch = pipelineStreamEpochRef.current;
    const controller = new AbortController();
    pipelineStreamAbortRef.current = controller;
    setPipelineRunState("running");
    setPipelineRunOutput("");
    setPipelineRunError("");
    setActivePipelineRunId("");
    props.onError("");
    try {
      await consumePipelineRunStream(
        pipelineRunStreamTransport.send({
          abortSignal: controller.signal,
          request: {
            endpoint: `/pipelines/${encodeURIComponent(pipelineId)}/runs/${encodeURIComponent(
              runId,
            )}/replay`,
            body: {
              stream: true,
              metadata: { source: "anvia-studio" },
            },
          },
        }),
        epoch,
        controller.signal,
      );

      if (pipelineStreamEpochRef.current !== epoch || controller.signal.aborted) {
        return;
      }

      await Promise.all([loadPipelineLogs(pipelineId), loadPipelineRuns(pipelineId)]);

      if (pipelineStreamEpochRef.current === epoch && !controller.signal.aborted) {
        props.onStatus("Connected");
      }
    } catch (runError) {
      if (pipelineStreamEpochRef.current === epoch && !controller.signal.aborted) {
        const message = pipelineStreamErrorMessage(runError, "Pipeline replay failed");
        setPipelineRunError(message);
        props.onError(message);
        await Promise.all([loadPipelineLogs(pipelineId), loadPipelineRuns(pipelineId)]);
      }
    } finally {
      if (pipelineStreamAbortRef.current === controller) {
        pipelineStreamAbortRef.current = undefined;
      }

      if (pipelineStreamEpochRef.current === epoch) {
        setPipelineRunState("idle");
      }
    }
  }

  function inspectPipelineRun(runId: string) {
    if (pipelineRunState === "running") {
      return;
    }

    const record = pipelineRuns.find((run) => run.runId === runId);

    if (record === undefined) {
      setActivePipelineRunId("");
      setPipelineRunOutput("");
      setPipelineRunError("");
      return;
    }

    setActivePipelineRunId(record.runId);
    setPipelineRunOutput(record.output !== undefined ? formatPipelineOutput(record.output) : "");
    setPipelineRunError(record.error !== undefined ? formatRunStreamError(record.error) : "");
  }

  function selectPipeline(pipelineId: string) {
    abortActivePipelineStream();
    setPipelineRunState("idle");
    selectedPipelineIdRef.current = pipelineId;
    setSelectedPipelineId(pipelineId);
    setPipelineRunInputState(
      runInputsRef.current.get(pipelineId) ?? defaultPipelineInput(undefined),
    );
    setPipelineRunOutput("");
    setPipelineRunError("");
    setActivePipelineRunId("");
  }

  function appendPipelineLogEntry(log: StudioPipelineLogEntry) {
    setPipelineLogs((current) => {
      if (current.some((item) => item.id === log.id)) {
        return current;
      }

      return [...current, log].sort((left, right) => left.sequence - right.sequence);
    });
  }

  return {
    selectedPipelineId,
    pipelineDetail,
    pipelineLogs,
    pipelineRuns,
    activePipelineRunId,
    pipelineRunInput,
    pipelineRunOutput,
    pipelineRunError,
    pipelineDetailLoadState,
    pipelineLogLoadState,
    pipelineRunLoadState,
    pipelineRunState,
    setPipelineRunInput,
    selectPipeline,
    runPipeline,
    stopPipeline,
    replayPipelineRun,
    inspectPipelineRun,
  };
}

function pipelineStreamErrorMessage(error: unknown, label: string): string {
  if (error instanceof EventStreamHttpError) {
    return eventStreamResponseErrorMessage(error, label);
  }

  return errorMessage(error);
}

function formatRunStreamError(error: unknown): string {
  if (typeof error === "string") {
    return error;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.length > 0
  ) {
    return error.message;
  }

  return JSON.stringify(error, null, 2) ?? "Pipeline run failed";
}

function formatPipelineOutput(output: unknown): string {
  if (typeof output === "string") {
    return output;
  }

  return JSON.stringify(output, null, 2) ?? "";
}

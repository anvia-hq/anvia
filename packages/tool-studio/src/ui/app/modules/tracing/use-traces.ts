import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StudioTrace, StudioTraceSummary } from "../../../../types";
import { errorMessage } from "../shared/format";
import type { ActivePage, TraceLoadState } from "../shared/types";

export function useTraces(props: {
  activePage: ActivePage;
  enabled: boolean;
  initialTraceId: string;
  initialTraceSessionId: string | undefined;
  onError: (message: string) => void;
  onNavigateTracing: () => void;
  onOpenTrace: (traceId: string) => void;
  onOpenTraceIndex: () => void;
  onOpenTraceSession: (sessionId: string) => void;
}) {
  const {
    activePage,
    enabled,
    onError,
    onNavigateTracing,
    onOpenTrace,
    onOpenTraceIndex,
    onOpenTraceSession,
  } = props;
  const [traces, setTraces] = useState<StudioTrace[]>([]);
  const [selectedTraceId, setSelectedTraceId] = useState(() => props.initialTraceId);
  const [traceSessionDetailId, setTraceSessionDetailId] = useState<string | undefined>(
    () => props.initialTraceSessionId,
  );
  const [traceLoadState, setTraceLoadState] = useState<TraceLoadState>("idle");
  const requestIdRef = useRef(0);
  const requestAbortRef = useRef<AbortController | undefined>(undefined);
  const tracesRef = useRef(traces);
  tracesRef.current = traces;
  const selectedTraceIdRef = useRef(selectedTraceId);
  selectedTraceIdRef.current = selectedTraceId;

  const beginRequest = useCallback(() => {
    requestIdRef.current += 1;
    requestAbortRef.current?.abort();
    const controller = new AbortController();
    requestAbortRef.current = controller;
    return { requestId: requestIdRef.current, controller };
  }, []);

  useEffect(
    () => () => {
      requestIdRef.current += 1;
      requestAbortRef.current?.abort();
      requestAbortRef.current = undefined;
    },
    [],
  );

  const loadTraces = useCallback(async () => {
    const { requestId, controller } = beginRequest();

    if (!enabled) {
      setTraces([]);
      setTraceLoadState("idle");
      return;
    }

    setTraceLoadState("loading");
    try {
      const params = new URLSearchParams({ include: "detail", limit: "50" });
      const response = await fetch(`/traces?${params.toString()}`, {
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Traces failed with HTTP ${response.status}`);
      }

      const body = (await response.json()) as { traces: StudioTrace[] };

      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      const loaded = body.traces;
      setTraces((current) => {
        const currentSelectedId = selectedTraceIdRef.current;

        if (
          currentSelectedId.length > 0 &&
          !loaded.some((trace) => trace.id === currentSelectedId)
        ) {
          const existingSelected = current.find((trace) => trace.id === currentSelectedId);

          if (existingSelected !== undefined) {
            return [existingSelected, ...loaded];
          }
        }

        return loaded;
      });
    } catch (loadError) {
      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      onError(errorMessage(loadError));
    } finally {
      if (requestIdRef.current === requestId) {
        setTraceLoadState("idle");
      }
    }
  }, [beginRequest, enabled, onError]);

  const showSessionTraces = useCallback(
    async (sessionId: string, options: { updatePath?: boolean } = {}) => {
      const { requestId, controller } = beginRequest();

      if (!enabled) {
        setTraceLoadState("idle");
        return;
      }

      setTraceLoadState("loading");
      try {
        const params = new URLSearchParams({ include: "detail", limit: "50", sessionId });
        const response = await fetch(`/traces?${params.toString()}`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`Session traces failed with HTTP ${response.status}`);
        }

        const body = (await response.json()) as { traces: StudioTrace[] };

        if (requestIdRef.current !== requestId || controller.signal.aborted) {
          return;
        }

        const loaded = body.traces;
        const ordered = [...loaded].sort(
          (left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt),
        );
        setTraces(ordered);
        const firstTraceId = ordered[0]?.id;

        if (firstTraceId === undefined) {
          setSelectedTraceId("");
          setTraceSessionDetailId(sessionId);

          if (options.updatePath !== false) {
            onOpenTraceSession(sessionId);
          }

          return;
        }

        onNavigateTracing();
        setSelectedTraceId(firstTraceId);
        setTraceSessionDetailId(sessionId);

        if (options.updatePath !== false) {
          onOpenTraceSession(sessionId);
        }
      } catch (loadError) {
        if (requestIdRef.current !== requestId || controller.signal.aborted) {
          return;
        }

        onError(errorMessage(loadError));
      } finally {
        if (requestIdRef.current === requestId) {
          setTraceLoadState("idle");
        }
      }
    },
    [beginRequest, enabled, onError, onNavigateTracing, onOpenTraceSession],
  );

  const loadSessionTraceSummaries = useCallback(
    async (sessionId: string): Promise<StudioTraceSummary[]> => {
      if (!enabled) {
        return [];
      }

      try {
        const params = new URLSearchParams({ limit: "100" });
        const response = await fetch(`/sessions/${encodeURIComponent(sessionId)}/traces?${params}`);

        if (!response.ok) {
          return [];
        }

        const body = (await response.json()) as { traces: StudioTraceSummary[] };
        return body.traces;
      } catch {
        return [];
      }
    },
    [enabled],
  );

  useEffect(() => {
    if (activePage !== "tracing" || traceSessionDetailId !== undefined) {
      return;
    }

    void loadTraces();
  }, [activePage, loadTraces, traceSessionDetailId]);

  useEffect(() => {
    if (
      !enabled ||
      activePage !== "tracing" ||
      traceSessionDetailId !== undefined ||
      selectedTraceId.length === 0 ||
      tracesRef.current.some((trace) => trace.id === selectedTraceId)
    ) {
      return;
    }

    const controller = new AbortController();
    void fetch(`/traces/${encodeURIComponent(selectedTraceId)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok || controller.signal.aborted) {
          return;
        }

        const detail = (await response.json()) as StudioTrace;

        if (controller.signal.aborted) {
          return;
        }

        setTraces((current) =>
          current.some((trace) => trace.id === detail.id) ? current : [detail, ...current],
        );
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [activePage, enabled, selectedTraceId, traceSessionDetailId]);

  const setTraceLocation = useCallback((traceId: string, traceSessionId: string | undefined) => {
    setSelectedTraceId(traceId);
    setTraceSessionDetailId(traceSessionId);
  }, []);

  const clearTraceSelection = useCallback((options?: { cancelPending?: boolean }) => {
    if (options?.cancelPending === true) {
      requestIdRef.current += 1;
      requestAbortRef.current?.abort();
      requestAbortRef.current = undefined;
      setTraceLoadState("idle");
    }

    setSelectedTraceId("");
    setTraceSessionDetailId(undefined);
  }, []);

  const selectTrace = useCallback(
    (traceId: string) => {
      onNavigateTracing();
      setSelectedTraceId(traceId);
      setTraceSessionDetailId(undefined);

      if (traceId.length === 0) {
        onOpenTraceIndex();
        return;
      }

      onOpenTrace(traceId);
    },
    [onNavigateTracing, onOpenTrace, onOpenTraceIndex],
  );

  const removeSessionTraces = useCallback((sessionId: string) => {
    setTraces((current) => current.filter((trace) => trace.sessionId !== sessionId));
  }, []);

  return useMemo(
    () => ({
      traces,
      selectedTraceId,
      traceSessionDetailId,
      traceLoadState,
      clearTraceSelection,
      loadSessionTraceSummaries,
      loadTraces,
      removeSessionTraces,
      selectTrace,
      setTraceLocation,
      showSessionTraces,
    }),
    [
      clearTraceSelection,
      loadSessionTraceSummaries,
      loadTraces,
      removeSessionTraces,
      selectTrace,
      selectedTraceId,
      setTraceLocation,
      showSessionTraces,
      traceLoadState,
      traceSessionDetailId,
      traces,
    ],
  );
}

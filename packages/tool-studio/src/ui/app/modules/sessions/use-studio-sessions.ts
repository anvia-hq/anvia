import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  StudioSession,
  StudioSessionLogEntry,
  StudioSessionSummary,
  StudioTraceSummary,
} from "../../../../types";
import { responseErrorMessage } from "../../app-errors";
import { studioControlsMetadataKey, studioModelMetadataKey } from "../../app-helpers";
import { errorMessage } from "../shared/format";
import type { ActivePage, RunState, SessionLoadState } from "../shared/types";

/** The session list endpoint returns at most this many sessions. */
export const sessionListLimit = 100;

export function useStudioSessions(props: {
  activePage: ActivePage;
  currentAgentId: string;
  enabled: boolean;
  loadSessionTraceSummaries: (sessionId: string) => Promise<StudioTraceSummary[]>;
  runState: RunState;
  selectedModelRef: string;
  selectedControls: Record<string, string>;
  onError: (message: string) => void;
  onSessionCreated: (sessionId: string) => void;
  onSessionDeleted: (sessionId: string, wasSelected: boolean) => void;
  /** Called when the requested session returns 404, after the selection has been cleared. */
  onSessionMissing: (sessionId: string) => void;
  onSessionLoaded: (
    session: StudioSession,
    traceSummaries: StudioTraceSummary[],
    options: { updatePath?: boolean },
  ) => void;
  onStatus: (status: string) => void;
}) {
  const {
    currentAgentId,
    enabled,
    loadSessionTraceSummaries,
    runState,
    selectedModelRef,
    selectedControls,
    onError,
    onSessionCreated,
    onSessionDeleted,
    onSessionLoaded,
    onSessionMissing,
    onStatus,
  } = props;
  const [selectedSessionId, setSelectedSessionIdState] = useState("");
  const [allSessions, setAllSessions] = useState<StudioSessionSummary[]>([]);
  const [sessionLogs, setSessionLogs] = useState<StudioSessionLogEntry[]>([]);
  const [sessionLoadState, setSessionLoadState] = useState<SessionLoadState>("idle");
  const [sessionLogLoadState, setSessionLogLoadState] = useState<SessionLoadState>("idle");
  const [missingSessionId, setMissingSessionId] = useState("");
  const selectedSessionIdRef = useRef("");
  const sessionLoadSeqRef = useRef(0);
  const sessionLoadAbortRef = useRef<AbortController | undefined>(undefined);
  const sessionLogsSeqRef = useRef(0);
  const sessionLogsAbortRef = useRef<AbortController | undefined>(undefined);
  const allSessionsSeqRef = useRef(0);
  const allSessionsAbortRef = useRef<AbortController | undefined>(undefined);
  const deletingSessionsRef = useRef(new Set<string>());
  const loadingSessionIdRef = useRef("");

  const setSelectedSessionId = useCallback((sessionId: string) => {
    selectedSessionIdRef.current = sessionId;
    setSelectedSessionIdState(sessionId);
  }, []);

  const invalidateSessionLoads = useCallback(() => {
    loadingSessionIdRef.current = "";
    sessionLoadSeqRef.current += 1;
    sessionLoadAbortRef.current?.abort();
    sessionLoadAbortRef.current = undefined;
    sessionLogsSeqRef.current += 1;
    sessionLogsAbortRef.current?.abort();
    sessionLogsAbortRef.current = undefined;
  }, []);

  useEffect(
    () => () => {
      invalidateSessionLoads();
      allSessionsSeqRef.current += 1;
      allSessionsAbortRef.current?.abort();
      allSessionsAbortRef.current = undefined;
    },
    [invalidateSessionLoads],
  );

  const loadAllSessions = useCallback(async () => {
    allSessionsSeqRef.current += 1;
    const requestSeq = allSessionsSeqRef.current;
    allSessionsAbortRef.current?.abort();

    if (!enabled) {
      allSessionsAbortRef.current = undefined;
      setAllSessions([]);
      return;
    }

    const controller = new AbortController();
    allSessionsAbortRef.current = controller;

    try {
      const response = await fetch(`/sessions?limit=${sessionListLimit}`, {
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Sessions failed with HTTP ${response.status}`);
      }

      const body = (await response.json()) as { sessions: StudioSessionSummary[] };

      if (allSessionsSeqRef.current !== requestSeq || controller.signal.aborted) {
        return;
      }

      setAllSessions(body.sessions);
    } catch (loadError) {
      if (allSessionsSeqRef.current === requestSeq && !controller.signal.aborted) {
        onError(errorMessage(loadError));
      }
    }
  }, [enabled, onError]);

  useEffect(() => {
    void loadAllSessions();
  }, [loadAllSessions]);

  const loadSessionLogs = useCallback(
    async (sessionId: string): Promise<StudioSessionLogEntry[]> => {
      sessionLogsSeqRef.current += 1;
      const requestSeq = sessionLogsSeqRef.current;
      sessionLogsAbortRef.current?.abort();

      if (!enabled) {
        sessionLogsAbortRef.current = undefined;
        setSessionLogs([]);
        setSessionLogLoadState("idle");
        return [];
      }

      const controller = new AbortController();
      sessionLogsAbortRef.current = controller;
      setSessionLogLoadState("loading");
      try {
        const params = new URLSearchParams({ limit: "1000" });
        const response = await fetch(`/sessions/${encodeURIComponent(sessionId)}/logs?${params}`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`Session logs failed with HTTP ${response.status}`);
        }

        const body = (await response.json()) as { logs: StudioSessionLogEntry[] };

        if (sessionLogsSeqRef.current !== requestSeq || controller.signal.aborted) {
          return [];
        }

        setSessionLogs(body.logs);
        return body.logs;
      } catch (loadError) {
        if (sessionLogsSeqRef.current === requestSeq && !controller.signal.aborted) {
          onError(errorMessage(loadError));
          setSessionLogs([]);
        }

        return [];
      } finally {
        if (sessionLogsSeqRef.current === requestSeq) {
          setSessionLogLoadState("idle");
        }
      }
    },
    [enabled, onError],
  );

  const createSession = useCallback(
    async (
      title: string,
      options: { updatePath?: boolean } = {},
    ): Promise<StudioSessionSummary> => {
      invalidateSessionLoads();
      setSessionLoadState("idle");
      setSessionLogLoadState("idle");
      allSessionsSeqRef.current += 1;
      allSessionsAbortRef.current?.abort();

      const metadata: Record<string, unknown> = { source: "anvia-studio" };

      if (selectedModelRef.length > 0) metadata[studioModelMetadataKey] = selectedModelRef;

      metadata[studioControlsMetadataKey] = selectedControls;
      const response = await fetch("/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId: currentAgentId,
          title,
          metadata,
        }),
      });

      if (!response.ok) {
        throw new Error(await responseErrorMessage(response, "Session create failed"));
      }

      const session = (await response.json()) as StudioSessionSummary;
      setSelectedSessionId(session.id);
      setAllSessions((current) => [session, ...current.filter((item) => item.id !== session.id)]);

      if (options.updatePath !== false) {
        onSessionCreated(session.id);
      }

      await loadSessionLogs(session.id);
      return session;
    },
    [
      currentAgentId,
      invalidateSessionLoads,
      loadSessionLogs,
      onSessionCreated,
      selectedControls,
      selectedModelRef,
      setSelectedSessionId,
    ],
  );

  const loadSession = useCallback(
    async (sessionId: string, options: { updatePath?: boolean } = {}) => {
      if (runState !== "idle") {
        return;
      }

      sessionLoadSeqRef.current += 1;
      const requestSeq = sessionLoadSeqRef.current;
      loadingSessionIdRef.current = sessionId;
      sessionLoadAbortRef.current?.abort();
      const controller = new AbortController();
      sessionLoadAbortRef.current = controller;
      setSessionLoadState("loading");
      setMissingSessionId("");
      onError("");
      try {
        const response = await fetch(`/sessions/${encodeURIComponent(sessionId)}`, {
          signal: controller.signal,
        });

        if (response.status === 404) {
          if (sessionLoadSeqRef.current === requestSeq && !controller.signal.aborted) {
            setSelectedSessionId("");
            setSessionLogs([]);
            setMissingSessionId(sessionId);
            onSessionMissing(sessionId);
          }

          return;
        }

        if (!response.ok) {
          throw new Error(`Session load failed with HTTP ${response.status}`);
        }

        const session = (await response.json()) as StudioSession;

        if (sessionLoadSeqRef.current !== requestSeq || controller.signal.aborted) {
          return;
        }

        const [traceSummaries] = await Promise.all([
          loadSessionTraceSummaries(session.id),
          loadSessionLogs(session.id),
        ]);

        if (sessionLoadSeqRef.current !== requestSeq || controller.signal.aborted) {
          return;
        }

        setSelectedSessionId(session.id);
        onSessionLoaded(session, traceSummaries, options);
        onStatus("Connected");
      } catch (loadError) {
        if (sessionLoadSeqRef.current === requestSeq && !controller.signal.aborted) {
          onError(errorMessage(loadError));
        }
      } finally {
        if (sessionLoadSeqRef.current === requestSeq) {
          loadingSessionIdRef.current = "";
          setSessionLoadState("idle");
        }
      }
    },
    [
      loadSessionLogs,
      loadSessionTraceSummaries,
      onError,
      onSessionLoaded,
      onSessionMissing,
      onStatus,
      runState,
      setSelectedSessionId,
    ],
  );

  const deleteSession = useCallback(
    async (session: StudioSessionSummary) => {
      if (runState !== "idle" || deletingSessionsRef.current.has(session.id)) {
        return;
      }

      deletingSessionsRef.current.add(session.id);
      onError("");
      try {
        const response = await fetch(`/sessions/${encodeURIComponent(session.id)}`, {
          method: "DELETE",
        });

        if (!response.ok) {
          throw new Error(`Session delete failed with HTTP ${response.status}`);
        }

        allSessionsSeqRef.current += 1;
        allSessionsAbortRef.current?.abort();
        const wasSelected = selectedSessionIdRef.current === session.id;
        const wasLoading = loadingSessionIdRef.current === session.id;
        setAllSessions((current) => current.filter((item) => item.id !== session.id));

        if (wasSelected || wasLoading) {
          invalidateSessionLoads();
          setSessionLoadState("idle");
          setSessionLogLoadState("idle");
        }

        if (wasSelected) {
          setSelectedSessionId("");
          setSessionLogs([]);
        }

        onSessionDeleted(session.id, wasSelected);
        onStatus("Connected");
      } catch (deleteError) {
        onError(errorMessage(deleteError));
      } finally {
        deletingSessionsRef.current.delete(session.id);
      }
    },
    [invalidateSessionLoads, onError, onSessionDeleted, onStatus, runState, setSelectedSessionId],
  );

  const clearSelectedSession = useCallback(() => {
    invalidateSessionLoads();
    setSessionLoadState("idle");
    setSessionLogLoadState("idle");
    setSelectedSessionId("");
    setSessionLogs([]);
    setMissingSessionId("");
  }, [invalidateSessionLoads, setSelectedSessionId]);

  const appendSessionLogEntry = useCallback((log: StudioSessionLogEntry) => {
    setSessionLogs((current) => {
      if (current.some((item) => item.id === log.id)) {
        return current;
      }

      return [...current, log].sort((left, right) => left.sequence - right.sequence);
    });
  }, []);

  return useMemo(
    () => ({
      allSessions,
      selectedSessionId,
      missingSessionId,
      sessionLogs,
      sessionLoadState,
      sessionLogLoadState,
      appendSessionLogEntry,
      clearSelectedSession,
      createSession,
      deleteSession,
      loadAllSessions,
      loadSession,
      loadSessionLogs,
      openSessionPath: onSessionCreated,
      setSelectedSessionId,
    }),
    [
      allSessions,
      appendSessionLogEntry,
      clearSelectedSession,
      createSession,
      deleteSession,
      loadAllSessions,
      loadSession,
      loadSessionLogs,
      missingSessionId,
      onSessionCreated,
      selectedSessionId,
      sessionLoadState,
      sessionLogLoadState,
      sessionLogs,
      setSelectedSessionId,
    ],
  );
}

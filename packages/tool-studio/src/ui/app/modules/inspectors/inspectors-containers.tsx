import { useCallback, useEffect, useRef, useState } from "react";
import type {
  StudioAgentMcpsSummary,
  StudioAgentToolsSummary,
  StudioConfig,
  StudioKnowledgeSummary,
} from "../../../../types";
import { KnowledgePage, McpsPage, ToolsPage } from "../../app-pages";
import { errorMessage } from "../shared/format";
import type { KnowledgeTab } from "../shared/types";

export function ToolsContainer(props: {
  active: boolean;
  agents: StudioConfig["agents"];
  enabled: boolean;
  selectedAgentId: string;
  onError: (message: string) => void;
}) {
  const [toolsAgentId, setToolsAgentId] = useState("");
  const [tools, setTools] = useState<StudioAgentToolsSummary | undefined>();
  const [toolsLoadState, setToolsLoadState] = useState<"idle" | "loading">("idle");
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | undefined>(undefined);

  useEffect(
    () => () => {
      requestIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = undefined;
    },
    [],
  );

  const loadTools = useCallback(
    async (agentId: string) => {
      requestIdRef.current += 1;
      const requestId = requestIdRef.current;
      abortRef.current?.abort();

      if (!props.enabled || agentId.length === 0) {
        abortRef.current = undefined;
        setTools(undefined);
        setToolsLoadState("idle");
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setToolsLoadState("loading");
      try {
        const response = await fetch(`/agents/${encodeURIComponent(agentId)}/tools`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`Tools failed with HTTP ${response.status}`);
        }

        const summary = (await response.json()) as StudioAgentToolsSummary;

        if (requestIdRef.current !== requestId || controller.signal.aborted) {
          return;
        }

        setTools(summary);
      } catch (loadError) {
        if (requestIdRef.current !== requestId || controller.signal.aborted) {
          return;
        }

        props.onError(errorMessage(loadError));
        setTools(undefined);
      } finally {
        if (requestIdRef.current === requestId) {
          setToolsLoadState("idle");
        }
      }
    },
    [props.enabled, props.onError],
  );

  useEffect(() => {
    if (props.active) {
      void loadTools(toolsAgentId || props.selectedAgentId);
    }
  }, [props.active, loadTools, props.selectedAgentId, toolsAgentId]);

  return (
    <ToolsPage
      agents={props.agents}
      selectedAgentId={toolsAgentId || props.selectedAgentId}
      summary={tools}
      enabled={props.enabled}
      loading={toolsLoadState === "loading"}
      onSelectAgent={setToolsAgentId}
    />
  );
}

export function McpsContainer(props: {
  active: boolean;
  agents: StudioConfig["agents"];
  enabled: boolean;
  selectedAgentId: string;
  onError: (message: string) => void;
}) {
  const [mcpsAgentId, setMcpsAgentId] = useState("");
  const [mcps, setMcps] = useState<StudioAgentMcpsSummary | undefined>();
  const [mcpsLoadState, setMcpsLoadState] = useState<"idle" | "loading">("idle");
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | undefined>(undefined);

  useEffect(
    () => () => {
      requestIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = undefined;
    },
    [],
  );

  const loadMcps = useCallback(
    async (agentId: string) => {
      requestIdRef.current += 1;
      const requestId = requestIdRef.current;
      abortRef.current?.abort();

      if (!props.enabled || agentId.length === 0) {
        abortRef.current = undefined;
        setMcps(undefined);
        setMcpsLoadState("idle");
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setMcpsLoadState("loading");
      try {
        const response = await fetch(`/agents/${encodeURIComponent(agentId)}/mcps`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`MCPs failed with HTTP ${response.status}`);
        }

        const summary = (await response.json()) as StudioAgentMcpsSummary;

        if (requestIdRef.current !== requestId || controller.signal.aborted) {
          return;
        }

        setMcps(summary);
      } catch (loadError) {
        if (requestIdRef.current !== requestId || controller.signal.aborted) {
          return;
        }

        props.onError(errorMessage(loadError));
        setMcps(undefined);
      } finally {
        if (requestIdRef.current === requestId) {
          setMcpsLoadState("idle");
        }
      }
    },
    [props.enabled, props.onError],
  );

  useEffect(() => {
    if (props.active) {
      void loadMcps(mcpsAgentId || props.selectedAgentId);
    }
  }, [props.active, loadMcps, mcpsAgentId, props.selectedAgentId]);

  return (
    <McpsPage
      agents={props.agents}
      selectedAgentId={mcpsAgentId || props.selectedAgentId}
      summary={mcps}
      enabled={props.enabled}
      loading={mcpsLoadState === "loading"}
      onSelectAgent={setMcpsAgentId}
    />
  );
}

export function KnowledgeContainer(props: {
  active: boolean;
  activeTab: KnowledgeTab;
  enabled: boolean;
  onError: (message: string) => void;
  onOpenTrace: (traceId: string) => void;
}) {
  const [knowledge, setKnowledge] = useState<StudioKnowledgeSummary | undefined>();
  const [knowledgeLoadState, setKnowledgeLoadState] = useState<"idle" | "loading">("idle");
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | undefined>(undefined);

  useEffect(
    () => () => {
      requestIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = undefined;
    },
    [],
  );

  const loadKnowledge = useCallback(async () => {
    requestIdRef.current += 1;
    const requestId = requestIdRef.current;
    abortRef.current?.abort();

    if (!props.enabled) {
      abortRef.current = undefined;
      setKnowledge(undefined);
      setKnowledgeLoadState("idle");
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setKnowledgeLoadState("loading");
    try {
      const response = await fetch("/knowledge?limit=25", {
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Knowledge failed with HTTP ${response.status}`);
      }

      const summary = (await response.json()) as StudioKnowledgeSummary;

      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      setKnowledge(summary);
    } catch (loadError) {
      if (requestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      props.onError(errorMessage(loadError));
    } finally {
      if (requestIdRef.current === requestId) {
        setKnowledgeLoadState("idle");
      }
    }
  }, [props.enabled, props.onError]);

  useEffect(() => {
    if (props.active) {
      void loadKnowledge();
    }
  }, [props.active, loadKnowledge]);

  return (
    <KnowledgePage
      activeTab={props.activeTab}
      enabled={props.enabled}
      summary={knowledge}
      loading={knowledgeLoadState === "loading"}
      onOpenTrace={props.onOpenTrace}
      onRefresh={() => void loadKnowledge()}
    />
  );
}

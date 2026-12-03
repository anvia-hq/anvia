import { PlaygroundTargetSelect } from "../modules/playground/playground-target-select";
import { Navigate, useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { PlaygroundPage } from "../modules/playground/playground-page";
import { errorMessage } from "../modules/shared/format";
import { useActivatedRoute } from "./route-helpers";

export function PlaygroundRoute() {
  const studio = useActivatedRoute("playground");
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { sessionId?: string };
  const sessionId = params.sessionId;
  const handledSessionIdRef = useRef<string | undefined | null>(null);

  useEffect(() => {
    if (handledSessionIdRef.current === sessionId) {
      return;
    }

    if (studio.runState !== "idle") {
      return;
    }

    if (sessionId === undefined) {
      handledSessionIdRef.current = sessionId;

      if (studio.sessions.selectedSessionId.length > 0) {
        studio.startNewChat({ updatePath: false });
      }

      return;
    }

    if (!studio.sessionsEnabled) {
      return;
    }

    handledSessionIdRef.current = sessionId;

    if (sessionId !== studio.sessions.selectedSessionId) {
      void studio.sessions.loadSession(sessionId, { updatePath: false });
    }
  }, [sessionId, studio]);

  if (!sessionId && !studio.agents.length && studio.teams?.[0]) {
    return (
      <Navigate to="/playground/teams/$teamId" params={{ teamId: studio.teams[0].id }} replace />
    );
  }

  return (
    <PlaygroundPage
      agents={studio.agents}
      targetSelector={
        studio.teams?.length ? (
          <PlaygroundTargetSelect
            agents={studio.agents}
            teams={studio.teams}
            value={`agent:${studio.selectedAgentId}`}
            disabled={studio.runState !== "idle"}
            onSelect={(kind, id) => {
              if (kind === "agent") studio.selectPlaygroundAgent(id);
              else void navigate({ to: "/playground/teams/$teamId", params: { teamId: id } });
            }}
          />
        ) : undefined
      }
      allSessions={studio.sessions.allSessions}
      answeringQuestions={studio.answeringQuestions}
      attachments={studio.attachments}
      browserWorkspace={studio.browserWorkspace}
      browserWorkspaceOpen={studio.browserWorkspaceOpen}
      decidingApprovals={studio.decidingApprovals}
      hasMessages={studio.hasMessages}
      sessionMissing={sessionId !== undefined && studio.sessions.missingSessionId === sessionId}
      sessionsEnabled={studio.sessionsEnabled}
      onStartNewChat={() => studio.startNewChat()}
      isStreaming={studio.isStreaming}
      messages={studio.messages}
      prompt={studio.prompt}
      runState={studio.runState}
      selectedAgent={studio.selectedAgent}
      selectedAgentId={studio.selectedAgentId}
      selectedAgentModels={studio.selectedAgentModels}
      selectedAgentQuickPrompts={studio.selectedAgentQuickPrompts}
      selectedModelRef={studio.selectedModelRef}
      selectedControls={studio.selectedControls}
      selectedSessionId={studio.sessions.selectedSessionId}
      sessionLogs={studio.sessions.sessionLogs}
      sessionTraceSummaries={studio.sessionTraceSummaries}
      attachmentInputRef={studio.attachmentInputRef}
      promptRef={studio.promptRef}
      transcriptScrollerRef={studio.transcriptScrollerRef}
      transcriptResetKey={studio.transcriptResetKey}
      onAddPromptAttachments={studio.addPromptAttachments}
      onApprovalDecision={studio.decideToolApproval}
      onDeleteSession={studio.setDeleteCandidate}
      onCloseBrowserWorkspace={studio.closeBrowserWorkspace}
      onError={(error) => studio.setError(errorMessage(error))}
      onLoadSession={(sessionId) => void studio.sessions.loadSession(sessionId)}
      onOpenTrace={studio.traces.selectTrace}
      onOpenBrowserWorkspace={studio.openBrowserWorkspace}
      onPromptChange={studio.updatePrompt}
      onPromptKeyDown={studio.handlePromptKeyDown}
      onQuestionAnswer={studio.answerToolQuestion}
      onRemovePromptAttachment={studio.removePromptAttachment}
      onRunPrompt={studio.runPrompt}
      onStopPrompt={studio.stopPrompt}
      onSelectAgent={studio.selectPlaygroundAgent}
      onSelectModel={studio.setSelectedModelRef}
      onSelectControl={(id, value) =>
        studio.setSelectedControls(
          value === undefined
            ? Object.fromEntries(
                Object.entries(studio.selectedControls).filter(([key]) => key !== id),
              )
            : { ...studio.selectedControls, [id]: value },
        )
      }
      onTranscriptScroll={studio.updateTranscriptStickiness}
    />
  );
}

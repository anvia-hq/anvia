import { Outlet, useParams } from "@tanstack/react-router";
import { Suspense } from "react";
import { DeleteSessionDialog } from "../../app-pages";
import { Button } from "../../components/ui/button";
import { useStudioConsole } from "../../studio-console-context";
import { StudioHeader, StudioSidebar } from "./studio-shell";

export function StudioConsoleLayout() {
  const studio = useStudioConsole();
  const { teamId } = useParams({ strict: false });
  const navigation = {
    activePage: studio.activePage,
    graphsEnabled: studio.graphsEnabled,
    hasAgents: studio.hasAgents,
    knowledgeEnabled: studio.knowledgeEnabled,
    mcpsEnabled: studio.mcpsEnabled,
    memoryEnabled: studio.memoryEnabled,
    pipelinesEnabled: studio.pipelinesEnabled,
    sandboxesEnabled: studio.sandboxesEnabled,
    sessionsEnabled: studio.sessionsEnabled,
    status: studio.status,
    statusEnabled: studio.statusEnabled,
    toolsEnabled: studio.toolsEnabled,
    tracesEnabled: studio.tracesEnabled,
    knowledgeTab: studio.knowledgeTab,
    onNavigate: studio.navigatePage,
    onNavigateKnowledgeTab: studio.navigateKnowledgeTab,
  };

  let selectedAgentLabel: string;

  if (teamId) {
    selectedAgentLabel = teamId;
  } else if (studio.activePage === "sandboxes") {
    selectedAgentLabel = "Sandboxes";
  } else {
    selectedAgentLabel = studio.selectedAgent?.name ?? studio.selectedAgent?.id ?? "Agent";
  }

  return (
    <div className="flex h-[100dvh] min-h-0 overflow-hidden bg-[var(--ops-bg)] text-foreground">
      <StudioSidebar {...navigation} />

      <div className="flex min-h-0 min-w-0 flex-1 p-2 lg:pl-0">
        <main className="grid h-full min-h-0 w-full min-w-0 grid-cols-1 grid-rows-[56px_minmax(0,1fr)] overflow-hidden rounded-2xl border border-border/70 bg-background">
          <StudioHeader
            activePage={studio.activePage}
            knowledgeTab={studio.knowledgeTab}
            navigation={navigation}
            selectedAgentLabel={selectedAgentLabel}
            showNewSession={!teamId}
            sessionsEnabled={studio.sessionsEnabled}
            theme={studio.theme}
            onNewSession={() => studio.startNewChat()}
            onToggleTheme={studio.toggleTheme}
          />
          <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden">
            {studio.error.length > 0 ? (
              <div
                role="alert"
                className="flex shrink-0 items-center justify-between gap-3 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive"
              >
                <span className="min-w-0 break-words">{studio.error}</span>
                <Button
                  className="h-6 shrink-0 px-2 text-xs text-destructive hover:bg-destructive/15"
                  size="sm"
                  type="button"
                  variant="ghost"
                  onClick={() => studio.setError("")}
                >
                  Dismiss
                </Button>
              </div>
            ) : null}
            <div className="grid min-h-0 min-w-0 flex-1 overflow-hidden">
              <Outlet />
            </div>
          </div>
        </main>
      </div>

      <Suspense fallback={null}>
        <DeleteSessionDialog
          session={studio.deleteCandidate}
          onOpenChange={(open) => {
            if (!open) {
              studio.setDeleteCandidate(undefined);
            }
          }}
          onConfirm={(session) => {
            void studio.sessions.deleteSession(session).finally(() => {
              studio.setDeleteCandidate(undefined);
            });
          }}
        />
      </Suspense>
    </div>
  );
}

import { Outlet, useNavigate, useParams } from "@tanstack/react-router";
import { Suspense, useEffect, useState } from "react";
import { DeleteSessionDialog } from "../../app-pages";
import { Button } from "../../components/ui/button";
import { useStudioConsole } from "../../studio-console-context";
import { buildCommandItems, CommandPalette } from "./command-palette";
import { navigationGroups, navigationLeaves } from "./navigation-model";
import { StudioHeader, StudioSidebar, type StudioNavigationProps } from "./studio-shell";

export function StudioConsoleLayout() {
  const studio = useStudioConsole();
  const navigate = useNavigate();
  const { teamId } = useParams({ strict: false });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const navigation: StudioNavigationProps = {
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
    onOpenCommandPalette: () => setPaletteOpen(true),
  };

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  let selectedAgentLabel: string;

  if (teamId) {
    selectedAgentLabel = teamId;
  } else {
    selectedAgentLabel = studio.selectedAgent?.name ?? studio.selectedAgent?.id ?? "Agent";
  }

  const commandItems = paletteOpen
    ? buildCommandItems({
        leaves: navigationLeaves(navigationGroups(navigation)),
        agents: studio.agents,
        teams: studio.teams,
        sessions: studio.sessions.allSessions,
        theme: studio.theme,
        onNavigateLeaf: (leaf) => {
          if (leaf.knowledgeTab === undefined) studio.navigatePage(leaf.page);
          else studio.navigateKnowledgeTab(leaf.knowledgeTab);
        },
        onChatWithAgent: (agentId) => {
          if (agentId === studio.selectedAgentId) studio.navigatePage("playground");
          else studio.selectPlaygroundAgent(agentId);
        },
        onOpenTeam: (id) =>
          void navigate({ to: "/playground/teams/$teamId", params: { teamId: id } }),
        onOpenSession: (sessionId) => void studio.sessions.loadSession(sessionId),
        onToggleTheme: studio.toggleTheme,
      })
    : [];

  return (
    <div className="flex h-[100dvh] min-h-0 overflow-hidden bg-[var(--ops-bg)] text-foreground">
      <StudioSidebar {...navigation} />

      <div className="flex min-h-0 min-w-0 flex-1 p-2 lg:pl-0">
        <main className="grid h-full min-h-0 w-full min-w-0 grid-cols-1 grid-rows-[48px_minmax(0,1fr)] overflow-hidden rounded-xl border border-border/70 bg-background">
          <StudioHeader
            activePage={studio.activePage}
            knowledgeTab={studio.knowledgeTab}
            navigation={navigation}
            selectedAgentLabel={selectedAgentLabel}
            showNewSession={!teamId}
            sessionsEnabled={studio.sessionsEnabled}
            studioName={studio.studioName}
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

      <CommandPalette items={commandItems} open={paletteOpen} onOpenChange={setPaletteOpen} />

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

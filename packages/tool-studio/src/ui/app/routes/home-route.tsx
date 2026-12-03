import { Suspense } from "react";
import { HomePage, PageLoading } from "../app-pages";
import { navigationGroups, navigationLeaves } from "../modules/shell/navigation-model";
import { useActivatedRoute } from "./route-helpers";

export function HomeRoute() {
  const studio = useActivatedRoute("home");
  const leaves = navigationLeaves(navigationGroups(studio));
  const recentLeaves = studio.recentPages.flatMap((key) => {
    const leaf = leaves.find((candidate) => candidate.key === key);
    return leaf === undefined ? [] : [leaf];
  });

  return (
    <Suspense fallback={<PageLoading />}>
      <HomePage
        agents={studio.agents}
        pipelines={studio.pipelines}
        teams={studio.teams}
        sessions={studio.sessions.allSessions}
        sessionsEnabled={studio.sessionsEnabled}
        statusEnabled={studio.statusEnabled}
        tracesEnabled={studio.tracesEnabled}
        recentLeaves={recentLeaves.slice(0, 3)}
        onChatWithAgent={(agentId) => {
          if (agentId === studio.selectedAgentId) studio.navigatePage("playground");
          else studio.selectPlaygroundAgent(agentId);
        }}
        onNavigate={studio.navigatePage}
        onNavigateLeaf={(leaf) => {
          if (leaf.knowledgeTab === undefined) studio.navigatePage(leaf.page);
          else studio.navigateKnowledgeTab(leaf.knowledgeTab);
        }}
        onOpenSession={(sessionId) => void studio.sessions.loadSession(sessionId)}
        onOpenTrace={studio.traces.selectTrace}
        onRefreshSessions={studio.sessions.loadAllSessions}
      />
    </Suspense>
  );
}

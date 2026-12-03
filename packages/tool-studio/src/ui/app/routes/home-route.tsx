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
        onChatWithAgent={studio.chatWithAgent}
        onNavigate={studio.navigatePage}
        onNavigateLeaf={studio.navigateLeaf}
        onOpenSession={(sessionId) => void studio.sessions.loadSession(sessionId)}
        onOpenTrace={studio.traces.selectTrace}
        onRefreshSessions={studio.sessions.loadAllSessions}
      />
    </Suspense>
  );
}

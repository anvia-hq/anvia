import type { ChangeEvent, KeyboardEvent, RefObject } from "react";
import { createContext, useContext } from "react";
import type {
  StudioConfig,
  StudioModelSummary,
  StudioSessionSummary,
  StudioTraceSummary,
} from "../../types";
import type { PromptAttachment } from "./app-helpers";
import type { ResolvedStudioTheme, StudioTheme } from "./app-theme";
import type { BrowserWorkspace } from "./modules/playground/browser-workspace";
import type { useStudioSessions } from "./modules/sessions/use-studio-sessions";
import type { ActivePage, KnowledgeTab, RunState, TranscriptEntry } from "./modules/shared/types";
import type { NavigationLeaf } from "./modules/shell/navigation-model";
import type { useTraces } from "./modules/tracing/use-traces";

type StudioSessionsController = ReturnType<typeof useStudioSessions>;
type StudioTracesController = ReturnType<typeof useTraces>;

export type StudioConsoleContextValue = {
  activePage: ActivePage;
  agents: StudioConfig["agents"];
  teams?: StudioConfig["teams"];
  answeringQuestions: Set<string>;
  attachments: PromptAttachment[];
  browserWorkspace: BrowserWorkspace | undefined;
  browserWorkspaceOpen: boolean;
  decidingApprovals: Set<string>;
  deleteCandidate: StudioSessionSummary | undefined;
  error: string;
  graphs: StudioConfig["graphs"];
  graphsEnabled: boolean;
  hasAgents: boolean;
  hasTeams: boolean;
  hasMessages: boolean;
  isStreaming: boolean;
  knowledgeEnabled: boolean;
  knowledgeTab: KnowledgeTab;
  mcpsEnabled: boolean;
  memoryEnabled: boolean;
  messages: TranscriptEntry[];
  pipelines: StudioConfig["pipelines"];
  pipelinesEnabled: boolean;
  prompt: string;
  /** Navigation-leaf keys visited most recently, newest first. */
  recentPages: string[];
  runState: RunState;
  resolvedTheme: ResolvedStudioTheme;
  sandboxesEnabled: boolean;
  selectedAgent: StudioConfig["agents"][number] | undefined;
  selectedAgentId: string;
  selectedAgentModels: StudioModelSummary[];
  selectedAgentQuickPrompts: string[];
  selectedModelRef: string;
  selectedControls: Record<string, string>;
  sessionTraceSummaries: StudioTraceSummary[];
  sessions: StudioSessionsController;
  sessionsEnabled: boolean;
  /** Connection state: "Loading", "Connected", "Authentication required" or "Config error". */
  status: string;
  statusEnabled: boolean;
  /** True once `/config` has loaded; pages are not rendered before then. */
  configLoaded: boolean;
  studioName: string | undefined;
  theme: StudioTheme;
  toolsEnabled: boolean;
  traces: StudioTracesController;
  tracesEnabled: boolean;
  attachmentInputRef: RefObject<HTMLInputElement | null>;
  promptRef: RefObject<HTMLTextAreaElement | null>;
  transcriptScrollerRef: RefObject<HTMLElement | null>;
  transcriptResetKey: string | number;
  activateRoute: (page: ActivePage) => void;
  navigatePage: (page: ActivePage) => void;
  navigateKnowledgeTab: (tab: KnowledgeTab) => void;
  /** Open a sidebar destination, including Knowledge tabs. */
  navigateLeaf: (leaf: NavigationLeaf) => void;
  /** Open Chat with an agent, selecting it first when needed. */
  chatWithAgent: (agentId: string) => void;
  reloadConfig: () => void;
  setDeleteCandidate: (session: StudioSessionSummary | undefined) => void;
  closeBrowserWorkspace: () => void;
  openBrowserWorkspace: () => void;
  setError: (message: string) => void;
  setKnowledgeTab: (tab: KnowledgeTab) => void;
  setSelectedModelRef: (modelRef: string) => void;
  setSelectedControls: (controls: Record<string, string>) => void;
  setStatus: (status: string) => void;
  startNewChat: (options?: { updatePath?: boolean }) => void;
  selectPlaygroundAgent: (agentId: string) => void;
  addPromptAttachments: (event: ChangeEvent<HTMLInputElement>) => void;
  decideToolApproval: (approvalId: string, approved: boolean) => void;
  updatePrompt: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  handlePromptKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  answerToolQuestion: (
    questionId: string,
    answers: Array<{ questionId: string; answer: string; choice?: string; custom?: boolean }>,
  ) => void;
  removePromptAttachment: (id: string) => void;
  runPrompt: (prompt: string) => void;
  stopPrompt: () => void;
  toggleTheme: () => void;
  updateTranscriptStickiness: () => void;
};

export const StudioConsoleContext = createContext<StudioConsoleContextValue | undefined>(undefined);

export function useStudioConsole(): StudioConsoleContextValue {
  const value = useContext(StudioConsoleContext);

  if (value === undefined) {
    throw new Error("StudioConsoleContext is missing");
  }

  return value;
}

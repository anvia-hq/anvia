import type { ActivePage } from "./types";

export type StudioNavigationSection = "workspace" | "inspect";

const workspacePages: ReadonlySet<ActivePage> = new Set([
  "playground",
  "pipelines",
  "sessions",
  "tracing",
]);

export function navigationSection(page: ActivePage): StudioNavigationSection {
  return workspacePages.has(page) ? "workspace" : "inspect";
}

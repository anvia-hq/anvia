import type { PatchMarkedSectionAction } from "../../../core/plan";
import { skillDescription } from "../discovery";

export const agentsSectionStart = "<!-- anvia-skills:start -->";
export const agentsSectionEnd = "<!-- anvia-skills:end -->";

export type AgentsDocActionOptions = {
  agentsPath: string;
  skillsDirectory: string;
  canonicalDir: string;
  skillNames: readonly string[];
  group: "agents" | "codex";
};

/**
 * Build a marker-scoped patch action for AGENTS.md so content outside the
 * `<!-- anvia-skills:* -->` markers is never touched.
 */
export function buildAgentsDocAction(options: AgentsDocActionOptions): PatchMarkedSectionAction {
  return {
    kind: "patch-marked-section",
    path: options.agentsPath,
    startMarker: agentsSectionStart,
    endMarker: agentsSectionEnd,
    section: agentsSkillsSection(options.skillsDirectory, options.canonicalDir, options.skillNames),
    createHeader: "# AGENTS.md",
    group: options.group,
    label: "AGENTS.md",
  };
}

export function agentsSkillsSection(
  skillsDirectory: string,
  canonicalDir: string,
  names: readonly string[],
): string {
  const lines = names.map(
    (name) => `- \`${canonicalDir}/${name}/SKILL.md\` — ${skillDescription(skillsDirectory, name)}`,
  );

  return [
    agentsSectionStart,
    "## Anvia Agent Skills",
    "",
    `This project keeps Anvia Agent Skills in \`${canonicalDir}/\`. When a task matches a skill, read`,
    "its `SKILL.md` first and follow it, including the `references/` files and `scripts/`",
    "it points to. Run skill scripts with `sh` when they help verify the work.",
    "",
    ...lines,
    agentsSectionEnd,
  ].join("\n");
}

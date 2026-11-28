import { join } from "node:path";

import type { WriteFileAction } from "../../../core/plan";
import { skillDescription } from "../discovery";

export type CursorRuleActionsOptions = {
  skillsDirectory: string;
  rulesDirectory: string;
  canonicalDir: string;
  skillNames: readonly string[];
  overwrite: boolean;
};

/**
 * Build write-file actions for `.cursor/rules/<skill>.mdc` pointer rules.
 */
export function buildCursorRuleActions(options: CursorRuleActionsOptions): WriteFileAction[] {
  return options.skillNames.map((name) => ({
    kind: "write-file",
    path: join(options.rulesDirectory, `${name}.mdc`),
    content: cursorRuleContent(options.skillsDirectory, name, options.canonicalDir),
    overwrite: options.overwrite,
    group: "cursor",
    label: `${name}.mdc`,
  }));
}

export function cursorRuleContent(
  skillsDirectory: string,
  name: string,
  canonicalDir: string,
): string {
  const description = skillDescription(skillsDirectory, name).replace(/"/g, '\\"');

  return [
    "---",
    `description: "${description}"`,
    "alwaysApply: false",
    "---",
    "",
    `When a task matches this skill, read \`${canonicalDir}/${name}/SKILL.md\` at the project root and`,
    "follow it, including the `references/` files and `scripts/` it points to. Run skill",
    "scripts with `sh` when they help verify the work.",
    "",
  ].join("\n");
}

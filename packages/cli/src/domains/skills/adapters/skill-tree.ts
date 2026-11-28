import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { WriteFileAction } from "../../../core/plan";
import { collectSkillFiles } from "../discovery";

export type SkillTreeActionsOptions = {
  skillsDirectory: string;
  targetRoot: string;
  skillNames: readonly string[];
  group: string;
  mode: "init" | "update";
  overwrite: boolean;
};

/**
 * Build write-file actions for a canonical `./skills/<name>/` tree or the
 * self-contained `.claude/skills/<name>/` tree, preserving POSIX file modes.
 */
export function buildSkillTreeActions(options: SkillTreeActionsOptions): WriteFileAction[] {
  const actions: WriteFileAction[] = [];

  for (const name of options.skillNames) {
    const sourceRoot = join(options.skillsDirectory, name);
    const targetRoot = join(options.targetRoot, name);
    const sourceFiles = collectSkillFiles(sourceRoot);

    if (options.mode === "update" && !isSkillInstalled(targetRoot, sourceFiles)) {
      continue;
    }

    for (const relativePath of sourceFiles) {
      const sourcePath = join(sourceRoot, relativePath);
      const targetPath = join(targetRoot, relativePath);

      actions.push({
        kind: "write-file",
        path: targetPath,
        content: readFileSync(sourcePath, "utf8"),
        mode: statSync(sourcePath).mode & 0o777,
        overwrite: options.overwrite,
        group: options.group,
        label: `${name}/${relativePath}`,
      });
    }
  }

  return actions;
}

function isSkillInstalled(targetRoot: string, sourceFiles: readonly string[]): boolean {
  return sourceFiles.some((file) => existsSync(join(targetRoot, file)));
}

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { agentsSectionStart } from "./adapters/agents-doc";
import type { SkillsTarget } from "./types";

const excludedBundledSkills = new Set(["release-notes"]);

export function bundledSkillsDirectory(): string {
  const distCandidate = fileURLToPath(new URL("./skills/", import.meta.url));

  if (existsSync(distCandidate)) {
    return distCandidate;
  }

  return fileURLToPath(new URL("../../../../../skills/", import.meta.url));
}

export function skillNames(options: { skillsDirectory?: string } = {}): string[] {
  const usingDefault = options.skillsDirectory === undefined;
  const directory = options.skillsDirectory ?? bundledSkillsDirectory();

  return readdirSync(directory, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && (!usingDefault || !excludedBundledSkills.has(entry.name)),
    )
    .map((entry) => entry.name)
    .sort();
}

/**
 * Validate and normalize a canonical skills directory so it stays strictly
 * inside `cwd` as a clean POSIX relative path (never empty, absolute, or escaping).
 */
export function normalizeSkillsDir(cwd: string, rawDir?: string): string {
  if (rawDir === undefined) {
    return "skills";
  }

  const trimmed = rawDir.trim();

  if (trimmed.length === 0) {
    throw new Error("Skills directory must be a non-empty relative path inside the project.");
  }

  if (isAbsolute(trimmed)) {
    throw new Error(`Skills directory "${rawDir}" must be a relative path inside the project.`);
  }

  const projectRoot = resolve(cwd);
  const resolvedTarget = resolve(projectRoot, trimmed);
  const rel = relative(projectRoot, resolvedTarget);

  if (rel.length === 0 || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(
      `Skills directory "${rawDir}" must resolve to a subdirectory inside the project.`,
    );
  }

  return rel.split(sep).join("/");
}

export function skillsTargetDirectory(options: { cwd?: string; dir?: string } = {}): string {
  const cwd = resolve(options.cwd ?? process.cwd());
  const normalized = normalizeSkillsDir(cwd, options.dir);

  return join(cwd, normalized);
}

export function collectSkillFiles(root: string): string[] {
  const files: string[] = [];

  const visit = (directory: string, prefix: string): void => {
    const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name),
    );

    for (const entry of entries) {
      if (entry.isDirectory()) {
        visit(join(directory, entry.name), `${prefix}${entry.name}/`);
      } else if (entry.isFile()) {
        files.push(`${prefix}${entry.name}`);
      }
    }
  };

  visit(root, "");

  return files;
}

export function skillDescription(skillsDirectory: string, name: string): string {
  const source = readFileSync(join(skillsDirectory, name, "SKILL.md"), "utf8");

  return (/^description:\s*(.+)$/m.exec(source)?.[1] ?? "").trim();
}

/**
 * Auto-detect Anvia coding-agent adapters actually configured in a project so
 * `anvia skills update` refreshes Anvia integrations without touching unrelated
 * `.claude/skills` or `.cursor/rules` directories.
 */
export function detectInstalledSkillTargets(
  cwd = process.cwd(),
  options: { skillsDirectory?: string } = {},
): SkillsTarget[] {
  const knownSkills = skillNames(options);
  const targets: SkillsTarget[] = [];

  const hasAnviaClaude = knownSkills.some((name) =>
    existsSync(join(cwd, ".claude", "skills", name)),
  );

  if (hasAnviaClaude) {
    targets.push("claude");
  }

  const hasAnviaCursor = knownSkills.some((name) =>
    existsSync(join(cwd, ".cursor", "rules", `${name}.mdc`)),
  );

  if (hasAnviaCursor) {
    targets.push("cursor");
  }

  const agentsPath = join(cwd, "AGENTS.md");

  if (existsSync(agentsPath)) {
    try {
      if (readFileSync(agentsPath, "utf8").includes(agentsSectionStart)) {
        targets.push("agents");
      }
    } catch {
      return targets;
    }
  }

  return targets;
}

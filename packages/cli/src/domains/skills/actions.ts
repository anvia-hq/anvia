import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { detectProjectContext } from "../../core/context";
import {
  evaluatePlan,
  executePlan,
  type ActionPlan,
  type PlanAction,
  type PlanExecutionResult,
} from "../../core/plan";
import { buildAgentsDocAction } from "./adapters/agents-doc";
import { buildCursorRuleActions } from "./adapters/cursor-rules";
import { buildSkillTreeActions } from "./adapters/skill-tree";
import {
  bundledSkillsDirectory,
  collectSkillFiles,
  detectInstalledSkillTargets,
  normalizeSkillsDir,
  skillNames,
  skillsTargetDirectory,
} from "./discovery";
import type { InstalledSkillReport, SkillsOptions, SkillsTarget } from "./types";

export type SkillsPlanResult = {
  report: InstalledSkillReport[];
  targets: SkillsTarget[];
  plan: ActionPlan;
};

export function inspectInstalledSkills(options: SkillsOptions = {}): InstalledSkillReport[] {
  const skillsDirectory = options.skillsDirectory ?? bundledSkillsDirectory();
  const target = skillsTargetDirectory(options);
  const selected = resolveSelectedSkills(skillsDirectory, options.skills);

  return selected.map((name) => {
    const files = collectSkillFiles(join(skillsDirectory, name)).map((relativePath) => {
      const path = join(target, name, relativePath);
      let status: InstalledSkillReport["files"][number]["status"] = "missing";

      if (existsSync(path)) {
        const installed = readFileSync(path, "utf8");
        const source = readFileSync(join(skillsDirectory, name, relativePath), "utf8");
        status = installed === source ? "up-to-date" : "modified";
      }

      return { relativePath, path, status };
    });

    return {
      name,
      installed: files.some((file) => file.status !== "missing"),
      complete: files.every((file) => file.status !== "missing"),
      files,
    };
  });
}

export function planSkillsSync(
  options: SkillsOptions & { mode: "init" | "update"; force?: boolean },
): SkillsPlanResult {
  const skillsDirectory = options.skillsDirectory ?? bundledSkillsDirectory();
  const cwd = options.cwd ?? process.cwd();
  const canonicalDir = normalizeSkillsDir(cwd, options.dir);
  const allSkillNames = skillNames({ skillsDirectory });
  const selectedSkills = resolveSelectedSkills(skillsDirectory, options.skills);
  const overwrite = options.mode === "update" || options.force === true;

  const fullReport = inspectInstalledSkills({
    cwd,
    dir: canonicalDir,
    skillsDirectory,
  });
  const allInstalledSet = new Set(
    fullReport.filter((skill) => skill.installed).map((skill) => skill.name),
  );
  const selectedReport =
    options.skills === undefined || options.skills.length === 0
      ? fullReport
      : fullReport.filter((skill) => selectedSkills.includes(skill.name));

  let requestedTargets: SkillsTarget[] = [];

  if (options.targets !== undefined) {
    requestedTargets = [...options.targets];
  } else if (options.mode === "update") {
    requestedTargets = detectInstalledSkillTargets(cwd, { skillsDirectory });
  }

  const targetSet = new Set<SkillsTarget>(["anvia", ...requestedTargets]);
  const targets = [...targetSet];
  const effectiveSkills =
    options.mode === "update"
      ? selectedSkills.filter((name) => allInstalledSet.has(name))
      : selectedSkills;
  const actions: PlanAction[] = [];

  if (effectiveSkills.length === 0) {
    return {
      report: selectedReport,
      targets,
      plan: evaluatePlan(actions),
    };
  }

  actions.push(
    ...buildSkillTreeActions({
      skillsDirectory,
      targetRoot: skillsTargetDirectory({ cwd, dir: canonicalDir }),
      skillNames: effectiveSkills,
      group: "skills",
      mode: options.mode,
      overwrite,
    }),
  );

  if (targetSet.has("claude")) {
    actions.push(
      ...buildSkillTreeActions({
        skillsDirectory,
        targetRoot: join(cwd, ".claude", "skills"),
        skillNames: effectiveSkills,
        group: "claude",
        mode: options.mode,
        overwrite,
      }),
    );
  }

  if (targetSet.has("cursor")) {
    actions.push(
      ...buildCursorRuleActions({
        skillsDirectory,
        rulesDirectory: join(cwd, ".cursor", "rules"),
        canonicalDir,
        skillNames: effectiveSkills,
        overwrite,
      }),
    );
  }

  if (targetSet.has("agents") || targetSet.has("codex")) {
    const agentsSkillSet = new Set<string>(allInstalledSet);

    if (options.mode === "init") {
      for (const name of effectiveSkills) {
        agentsSkillSet.add(name);
      }
    }

    const agentsSkillNames = allSkillNames.filter((name) => agentsSkillSet.has(name));

    if (agentsSkillNames.length > 0) {
      actions.push(
        buildAgentsDocAction({
          agentsPath: join(cwd, "AGENTS.md"),
          skillsDirectory,
          canonicalDir,
          skillNames: agentsSkillNames,
          group: targetSet.has("codex") ? "codex" : "agents",
        }),
      );
    }
  }

  return {
    report: selectedReport,
    targets,
    plan: evaluatePlan(actions),
  };
}

export async function initSkills(
  options: SkillsOptions & { force?: boolean } = {},
): Promise<SkillsPlanResult & { result: PlanExecutionResult }> {
  const cwd = options.cwd ?? process.cwd();
  const planned = planSkillsSync({ ...options, mode: "init" });
  const project = detectProjectContext(cwd);
  const result = await executePlan(planned.plan, {
    cwd,
    packageManager: project.packageManager,
  });

  return {
    report: inspectInstalledSkills(options),
    targets: planned.targets,
    plan: planned.plan,
    result,
  };
}

export async function updateSkills(
  options: SkillsOptions & { apply?: boolean } = {},
): Promise<SkillsPlanResult & { result?: PlanExecutionResult }> {
  const cwd = options.cwd ?? process.cwd();
  const planned = planSkillsSync({ ...options, mode: "update" });

  if (options.apply !== true) {
    return planned;
  }

  const project = detectProjectContext(cwd);
  const result = await executePlan(planned.plan, {
    cwd,
    packageManager: project.packageManager,
  });

  return {
    report: inspectInstalledSkills(options),
    targets: planned.targets,
    plan: planned.plan,
    result,
  };
}

function resolveSelectedSkills(
  skillsDirectory: string,
  requested: readonly string[] | undefined,
): string[] {
  const available = skillNames({ skillsDirectory });

  if (requested === undefined || requested.length === 0) {
    return available;
  }

  const availableSet = new Set(available);
  const selected: string[] = [];
  const seen = new Set<string>();

  for (const name of requested) {
    if (!availableSet.has(name)) {
      throw new Error(`Unknown skill "${name}". Available skills: ${available.join(", ")}.`);
    }

    if (!seen.has(name)) {
      seen.add(name);
      selected.push(name);
    }
  }

  return selected;
}

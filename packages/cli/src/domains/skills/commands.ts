import { renderJson, renderPlanPreview, renderPlanResult } from "../../core/output";
import { emptyPlanExecutionResult, executePlan } from "../../core/plan";
import { CliUsageError } from "../../core/router";
import type { CommandContext, DomainDefinition, ParsedOptionValues } from "../../core/types";
import { planSkillsSync } from "./actions";
import {
  bundledSkillsDirectory,
  detectInstalledSkillTargets,
  normalizeSkillsDir,
  skillDescription,
  skillNames,
} from "./discovery";
import type { SkillsTarget } from "./types";

const targetOptions = {
  claude: { type: "boolean" as const, description: "Sync self-contained skills to .claude/skills" },
  codex: { type: "boolean" as const, description: "Sync Anvia skills section in AGENTS.md" },
  cursor: { type: "boolean" as const, description: "Sync pointer rules to .cursor/rules" },
  agents: { type: "boolean" as const, description: "Sync Anvia skills section in AGENTS.md" },
  dir: {
    type: "string" as const,
    description: "Canonical skills directory relative to project root",
    valueName: "path",
  },
};

export const skillsDomain: DomainDefinition = {
  name: "skills",
  label: "Agent Skills",
  description: "Install and sync Anvia Agent Skills for coding agents",
  commands: [
    {
      name: "list",
      description: "List bundled Anvia Agent Skills",
      usage: "anvia skills list",
      run: runSkillsList,
    },
    {
      name: "init",
      description: "Install Anvia Agent Skills into your project",
      usage:
        "anvia skills init [skills...] [--claude] [--codex] [--cursor] [--agents] [--dir <path>] [--force]",
      options: {
        ...targetOptions,
        force: { type: "boolean", description: "Overwrite locally modified skill files" },
      },
      run: runSkillsInit,
    },
    {
      name: "update",
      description: "Preview or apply updates for installed Anvia Agent Skills",
      usage:
        "anvia skills update [skills...] [--claude] [--codex] [--cursor] [--agents] [--dir <path>] [--apply]",
      options: {
        ...targetOptions,
        apply: { type: "boolean", description: "Write out-of-date skill files to disk" },
      },
      run: runSkillsUpdate,
    },
  ],
};

async function runSkillsList(context: CommandContext): Promise<void> {
  const { runtime, positionals } = context;

  if (positionals.length > 0) {
    throw new CliUsageError("`anvia skills list` does not accept positional arguments.");
  }

  const directory = bundledSkillsDirectory();
  const entries = skillNames().map((name) => ({
    name,
    description: skillDescription(directory, name),
  }));

  if (runtime.json) {
    renderJson(runtime, { skills: entries });
    return;
  }

  for (const entry of entries) {
    runtime.writeStdout(`  ${entry.name.padEnd(18)} ${entry.description}`);
  }

  runtime.prompts.info(
    `${entries.length} skills available. Run \`anvia skills init\` to install them.`,
  );
}

async function runSkillsInit(context: CommandContext): Promise<void> {
  const { runtime, project, positionals, values } = context;
  const available = skillNames();
  validateRequestedSkills(positionals, available);

  let selectedTargets = parseTargetFlags(values);
  const selectedSkills: string[] | undefined = positionals.length > 0 ? positionals : undefined;
  let canonicalDir =
    typeof values.dir === "string" ? validateDirFlag(runtime.cwd, values.dir) : undefined;

  if (runtime.interactive && selectedTargets.length === 0) {
    const detected = detectInstalledSkillTargets(runtime.cwd);
    const detectedSet = new Set(detected);
    const chosen = await runtime.prompts.multiselect<Exclude<SkillsTarget, "anvia" | "codex">>({
      message: "Which coding-agent integrations should be configured?",
      initialValues: detected.filter(
        (target): target is "claude" | "cursor" | "agents" =>
          target === "claude" || target === "cursor" || target === "agents",
      ),
      required: false,
      options: [
        {
          value: "agents",
          label: "AGENTS.md (Codex / universal)",
          hint: detectedSet.has("agents") ? "detected" : "marker-managed section",
        },
        {
          value: "claude",
          label: "Claude Code",
          hint: detectedSet.has("claude") ? "detected" : ".claude/skills/",
        },
        {
          value: "cursor",
          label: "Cursor",
          hint: detectedSet.has("cursor") ? "detected" : ".cursor/rules/*.mdc",
        },
      ],
    });
    selectedTargets = chosen;
  }

  if (runtime.interactive && canonicalDir === undefined) {
    const answer = await runtime.prompts.text({
      message: "Where should canonical Anvia skills live?",
      defaultValue: "skills",
      placeholder: "skills",
      validate: (input) => {
        try {
          normalizeSkillsDir(runtime.cwd, input.trim() || "skills");
          return undefined;
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
    });
    canonicalDir = validateDirFlag(runtime.cwd, answer.trim() || "skills");
  }

  const planOptions: Parameters<typeof planSkillsSync>[0] = {
    cwd: runtime.cwd,
    mode: "init",
    force: values.force === true,
    targets: selectedTargets,
  };

  if (canonicalDir !== undefined) {
    planOptions.dir = canonicalDir;
  }

  if (selectedSkills !== undefined) {
    planOptions.skills = selectedSkills;
  }

  const { plan } = planSkillsSync(planOptions);
  const result = await executePlan(plan, {
    cwd: runtime.cwd,
    packageManager: project.packageManager,
    quiet: runtime.json,
  });

  renderPlanResult(runtime, result, {
    cwd: runtime.cwd,
    emptyMessage: "Anvia skills are already up to date.",
  });

  if (!runtime.json) {
    const dirLabel = canonicalDir ?? "skills";
    runtime.prompts.info(`Anvia skills are ready in ./${dirLabel}.`);
  }
}

async function runSkillsUpdate(context: CommandContext): Promise<void> {
  const { runtime, project, positionals, values } = context;
  const available = skillNames();
  validateRequestedSkills(positionals, available);

  const explicitTargets = parseTargetFlags(values);
  const canonicalDir =
    typeof values.dir === "string" ? validateDirFlag(runtime.cwd, values.dir) : undefined;
  const planOptions: Parameters<typeof planSkillsSync>[0] = {
    cwd: runtime.cwd,
    mode: "update",
  };

  if (explicitTargets.length > 0) {
    planOptions.targets = explicitTargets;
  }

  if (canonicalDir !== undefined) {
    planOptions.dir = canonicalDir;
  }

  if (positionals.length > 0) {
    planOptions.skills = positionals;
  }

  const { plan } = planSkillsSync(planOptions);
  const apply = values.apply === true;
  const emptyMessage = "No updates found for installed Anvia skills.";

  if (!plan.hasChanges) {
    if (apply) {
      renderPlanResult(runtime, emptyPlanExecutionResult(plan.items), {
        cwd: runtime.cwd,
        emptyMessage,
      });
      return;
    }

    renderPlanPreview(runtime, plan, { cwd: runtime.cwd, emptyMessage });
    return;
  }

  if (!apply) {
    renderPlanPreview(runtime, plan, {
      cwd: runtime.cwd,
      applyHint: `Found ${plan.changeCount} out-of-date ${plan.changeCount === 1 ? "file" : "files"}. Re-run with --apply to write.`,
    });

    if (!runtime.interactive) {
      return;
    }

    const confirmed = await runtime.prompts.confirm({
      message: `Apply ${plan.changeCount} skill ${plan.changeCount === 1 ? "update" : "updates"}?`,
      initialValue: false,
    });

    if (!confirmed) {
      runtime.prompts.info("No files were changed.");
      return;
    }
  }

  const result = await executePlan(plan, {
    cwd: runtime.cwd,
    packageManager: project.packageManager,
    quiet: runtime.json,
  });

  renderPlanResult(runtime, result, { cwd: runtime.cwd, emptyMessage });
}

function validateDirFlag(cwd: string, rawDir: string): string {
  try {
    return normalizeSkillsDir(cwd, rawDir);
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }
}

function parseTargetFlags(values: ParsedOptionValues): SkillsTarget[] {
  const targets: SkillsTarget[] = [];

  if (values.claude === true) {
    targets.push("claude");
  }

  if (values.codex === true) {
    targets.push("codex");
  }

  if (values.cursor === true) {
    targets.push("cursor");
  }

  if (values.agents === true) {
    targets.push("agents");
  }

  return targets;
}

function validateRequestedSkills(requested: readonly string[], available: readonly string[]): void {
  const availableSet = new Set(available);

  for (const name of requested) {
    if (!availableSet.has(name)) {
      throw new CliUsageError(
        `Unknown skill "${name}". Available skills: ${available.join(", ")}.`,
      );
    }
  }
}

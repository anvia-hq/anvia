import { existsSync } from "node:fs";
import { join } from "node:path";

import { renderJson, renderPlanPreview, renderPlanResult } from "../../core/output";
import { emptyPlanExecutionResult, executePlan } from "../../core/plan";
import { CliUsageError } from "../../core/router";
import type { CommandContext, DomainDefinition } from "../../core/types";
import { inspectInstalledUiItems, planUiUpdate } from "./actions";
import {
  closestRegistryItemName,
  isRegistryItemName,
  registryCatalog,
  registryItemNames,
  type RegistryItemName,
} from "./catalog";
import { addUiRegistryItem, initUiProject } from "./shadcn";

export const uiDomain: DomainDefinition = {
  name: "ui",
  label: "UI Components",
  description: "Initialize shadcn and manage editable Anvia React UI components",
  commands: [
    {
      name: "init",
      description: "Initialize shadcn UI configuration in a Next.js or Vite project",
      usage: "anvia ui init [next|vite] [--force]",
      options: {
        force: { type: "boolean", description: "Overwrite existing shadcn configuration" },
      },
      run: runUiInit,
    },
    {
      name: "list",
      description: "List available editable Anvia UI components",
      usage: "anvia ui list",
      run: runUiList,
    },
    {
      name: "add",
      description: "Install one or more editable Anvia UI components",
      usage: "anvia ui add [items...] [--force]",
      options: {
        force: { type: "boolean", description: "Overwrite existing component files" },
      },
      run: runUiAdd,
    },
    {
      name: "update",
      description: "Preview or apply updates for installed Anvia UI components",
      usage: "anvia ui update [items...] [--apply]",
      options: {
        apply: { type: "boolean", description: "Write out-of-date component files to disk" },
      },
      run: runUiUpdate,
    },
  ],
};

async function runUiInit(context: CommandContext): Promise<void> {
  const { runtime, project, positionals, values } = context;
  const rawTemplate = positionals[0];

  if (
    positionals.length > 1 ||
    (rawTemplate !== undefined && rawTemplate !== "next" && rawTemplate !== "vite")
  ) {
    throw new CliUsageError("The UI init template must be `next` or `vite`.");
  }

  let template: "next" | "vite" | undefined = rawTemplate;

  if (template === undefined && runtime.interactive) {
    const initial: "next" | "vite" = project.framework === "next" ? "next" : "vite";
    template = await runtime.prompts.select<"next" | "vite">({
      message: "Which React framework is this project using?",
      initialValue: initial,
      options: [
        {
          value: "next",
          label: "Next.js",
          hint: project.framework === "next" ? "detected" : "App or Pages Router",
        },
        {
          value: "vite",
          label: "Vite",
          hint: project.framework === "vite" ? "detected" : "Vite + React",
        },
      ],
    });
  } else if (template === undefined && project.framework !== "unknown") {
    template = project.framework;
  }

  const initOptions: Parameters<typeof initUiProject>[0] = {
    cwd: runtime.cwd,
    force: values.force === true,
    quiet: runtime.json,
  };

  if (template !== undefined) {
    initOptions.template = template;
  }

  initUiProject(initOptions);

  if (runtime.json) {
    renderJson(runtime, {
      status: "initialized",
      cwd: runtime.cwd,
      template: template ?? null,
    });
    return;
  }

  runtime.prompts.success("Anvia UI configuration is ready.");
}

async function runUiList(context: CommandContext): Promise<void> {
  const { runtime, positionals } = context;

  if (positionals.length > 0) {
    throw new CliUsageError("`anvia ui list` does not accept positional arguments.");
  }

  let installedByName = new Map<RegistryItemName, boolean>();

  if (existsSync(join(runtime.cwd, "components.json"))) {
    try {
      const report = inspectInstalledUiItems({ cwd: runtime.cwd });
      installedByName = new Map(
        report.map((entry) => {
          const primaryFile = `${entry.name}.tsx`;
          const primaryInstalled = entry.files.some(
            (file) => file.filename === primaryFile && file.status !== "missing",
          );

          return [entry.name, primaryInstalled];
        }),
      );
    } catch {
      installedByName = new Map();
    }
  }

  const entries = registryItemNames.map((name) => ({
    name,
    description: registryCatalog[name].description,
    files: [...registryCatalog[name].files],
    installed: installedByName.get(name) ?? false,
  }));

  if (runtime.json) {
    renderJson(runtime, { items: entries });
    return;
  }

  for (const entry of entries) {
    const status = entry.installed ? " [installed]" : "";
    runtime.writeStdout(`  ${entry.name.padEnd(15)} ${entry.description}${status}`);
  }

  runtime.prompts.info(
    `${entries.length} UI components available. Run \`anvia ui add <item>\` to install.`,
  );
}

async function runUiAdd(context: CommandContext): Promise<void> {
  const { runtime, positionals, values } = context;
  let items: RegistryItemName[];

  if (positionals.length === 0) {
    if (!runtime.interactive) {
      throw new CliUsageError(`Choose one or more items: ${registryItemNames.join(", ")}.`);
    }

    items = await runtime.prompts.multiselect({
      message: "Select Anvia UI components to add",
      required: true,
      options: registryItemNames.map((name) => ({
        value: name,
        label: name,
        hint: registryCatalog[name].description,
      })),
    });
  } else {
    items = parseRegistryItems(positionals);
  }

  const force = values.force === true;

  for (const item of items) {
    addUiRegistryItem(item, { cwd: runtime.cwd, force, quiet: runtime.json });
  }

  if (runtime.json) {
    renderJson(runtime, { added: items, cwd: runtime.cwd });
    return;
  }

  runtime.prompts.success(`Added Anvia UI: ${items.join(", ")}.`);
}

async function runUiUpdate(context: CommandContext): Promise<void> {
  const { runtime, project, positionals, values } = context;
  const items = positionals.length > 0 ? parseRegistryItems(positionals) : undefined;
  const planOptions: Parameters<typeof planUiUpdate>[0] = { cwd: runtime.cwd };

  if (items !== undefined) {
    planOptions.items = items;
  }

  const { report, plan } = planUiUpdate(planOptions);
  const apply = values.apply === true;
  const emptyMessage = "All installed Anvia UI components are up to date.";

  if (!runtime.json) {
    for (const item of report) {
      if (!item.installed && items !== undefined) {
        runtime.prompts.warn(
          `Anvia ${item.name} is not installed. Run \`anvia ui add ${item.name}\` first.`,
        );
      }
    }
  }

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
      message: `Apply ${plan.changeCount} UI component ${plan.changeCount === 1 ? "update" : "updates"}?`,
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

function parseRegistryItems(values: string[]): RegistryItemName[] {
  const seen = new Set<RegistryItemName>();
  const items: RegistryItemName[] = [];

  for (const value of values) {
    if (isRegistryItemName(value)) {
      if (!seen.has(value)) {
        seen.add(value);
        items.push(value);
      }

      continue;
    }

    const suggestion = closestRegistryItemName(value);
    const suffix = suggestion === undefined ? "" : ` Did you mean "${suggestion}"?`;
    throw new CliUsageError(
      `Unknown UI item "${value}".${suffix} Choose from: ${registryItemNames.join(", ")}.`,
    );
  }

  return items;
}

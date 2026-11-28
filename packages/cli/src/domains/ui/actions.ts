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
import { registryCatalog, registryItemNames, type RegistryItemName } from "./catalog";
import { bundledRegistryDirectory, resolveComponentsDirectory } from "./registry";

export type InstalledFileStatus = "up-to-date" | "modified" | "missing";

export type InstalledItemFile = {
  filename: string;
  path: string;
  status: InstalledFileStatus;
};

export type InstalledItemReport = {
  name: RegistryItemName;
  installed: boolean;
  complete: boolean;
  files: InstalledItemFile[];
};

export type UiInspectOptions = {
  cwd?: string;
  items?: readonly RegistryItemName[];
  registryDirectory?: string;
};

export function inspectInstalledUiItems(options: UiInspectOptions = {}): InstalledItemReport[] {
  const cwd = options.cwd ?? process.cwd();
  const names = options.items ?? registryItemNames;
  const directory = resolveComponentsDirectory(cwd);
  const registry = options.registryDirectory ?? bundledRegistryDirectory();

  return names.map((name) => {
    const entry = registryCatalog[name];
    const files = entry.files.map((filename) => {
      const path = join(directory, "anvia", filename);
      let status: InstalledFileStatus = "missing";

      if (existsSync(path)) {
        const installed = readFileSync(path, "utf8");
        const bundled = readFileSync(join(registry, filename), "utf8");
        status = installed === bundled ? "up-to-date" : "modified";
      }

      return { filename, path, status };
    });

    return {
      name,
      installed: files.some((file) => file.status !== "missing"),
      complete: files.every((file) => file.status !== "missing"),
      files,
    };
  });
}

export function planUiUpdate(options: UiInspectOptions = {}): {
  report: InstalledItemReport[];
  plan: ActionPlan;
} {
  const registry = options.registryDirectory ?? bundledRegistryDirectory();
  const report = inspectInstalledUiItems(options);
  const actions: PlanAction[] = [];

  for (const item of report) {
    if (!item.installed) {
      continue;
    }

    for (const file of item.files) {
      if (file.status === "up-to-date") {
        continue;
      }

      actions.push({
        kind: "write-file",
        path: file.path,
        content: readFileSync(join(registry, file.filename), "utf8"),
        overwrite: true,
        group: `ui:${item.name}`,
        label: file.filename,
      });
    }
  }

  return {
    report,
    plan: evaluatePlan(actions),
  };
}

export async function updateUiItems(options: UiInspectOptions & { apply?: boolean } = {}): Promise<{
  report: InstalledItemReport[];
  plan: ActionPlan;
  result?: PlanExecutionResult;
}> {
  const cwd = options.cwd ?? process.cwd();
  const { report, plan } = planUiUpdate(options);

  if (options.apply !== true) {
    return { report, plan };
  }

  const project = detectProjectContext(cwd);
  const result = await executePlan(plan, {
    cwd,
    packageManager: project.packageManager,
  });

  return { report, plan, result };
}

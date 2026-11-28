import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { installPackages } from "./pkg-manager";
import type { PackageManager } from "./types";

export type WriteFileAction = {
  kind: "write-file";
  path: string;
  content: string;
  mode?: number;
  overwrite?: boolean;
  group?: string;
  label?: string;
};

export type PatchMarkedSectionAction = {
  kind: "patch-marked-section";
  path: string;
  startMarker: string;
  endMarker: string;
  section: string;
  createHeader?: string;
  group?: string;
  label?: string;
};

export type InstallPackagesAction = {
  kind: "install-packages";
  packages: string[];
  dev?: boolean;
  group?: string;
};

export type RunTaskAction = {
  kind: "run-task";
  description: string;
  group?: string;
  run: () => Promise<void> | void;
};

export type PlanAction =
  | WriteFileAction
  | PatchMarkedSectionAction
  | InstallPackagesAction
  | RunTaskAction;

export type PlannedActionStatus = "create" | "update" | "unchanged" | "skip" | "install" | "run";

export type EvaluatedPlanItem = {
  action: PlanAction;
  status: PlannedActionStatus;
  path?: string;
  group?: string;
  detail: string;
  nextContent?: string;
};

export type ActionPlan = {
  items: EvaluatedPlanItem[];
  hasChanges: boolean;
  changeCount: number;
  skippedCount: number;
};

export type PlanExecutionResult = {
  created: string[];
  updated: string[];
  skipped: string[];
  installed: string[];
  ran: string[];
  items: EvaluatedPlanItem[];
};

export function emptyPlanExecutionResult(items: EvaluatedPlanItem[] = []): PlanExecutionResult {
  return {
    created: [],
    updated: [],
    skipped: [],
    installed: [],
    ran: [],
    items,
  };
}

/**
 * Evaluate a list of actions against disk without writing any files.
 * Duplicate file paths are deduplicated after path normalization by keeping the first action.
 */
export function evaluatePlan(actions: readonly PlanAction[]): ActionPlan {
  const seenPaths = new Set<string>();
  const items: EvaluatedPlanItem[] = [];

  for (const action of actions) {
    if (action.kind === "write-file") {
      const key = resolve(action.path);

      if (seenPaths.has(key)) {
        continue;
      }

      seenPaths.add(key);
      items.push(evaluateWriteFile(action));
      continue;
    }

    if (action.kind === "patch-marked-section") {
      const key = resolve(action.path);

      if (seenPaths.has(key)) {
        continue;
      }

      seenPaths.add(key);
      items.push(evaluatePatchMarkedSection(action));
      continue;
    }

    if (action.kind === "install-packages") {
      const item: EvaluatedPlanItem = {
        action,
        status: action.packages.length > 0 ? "install" : "unchanged",
        detail: `install ${action.packages.join(", ")}`,
      };

      if (action.group !== undefined) {
        item.group = action.group;
      }

      items.push(item);
      continue;
    }

    const item: EvaluatedPlanItem = {
      action,
      status: "run",
      detail: action.description,
    };

    if (action.group !== undefined) {
      item.group = action.group;
    }

    items.push(item);
  }

  let changeCount = 0;
  let skippedCount = 0;

  for (const item of items) {
    if (
      item.status === "create" ||
      item.status === "update" ||
      item.status === "install" ||
      item.status === "run"
    ) {
      changeCount += 1;
    } else if (item.status === "skip") {
      skippedCount += 1;
    }
  }

  return {
    items,
    hasChanges: changeCount > 0,
    changeCount,
    skippedCount,
  };
}

/**
 * Execute every actionable item in an evaluated plan.
 */
export async function executePlan(
  plan: ActionPlan,
  options: { cwd: string; packageManager: PackageManager; quiet?: boolean },
): Promise<PlanExecutionResult> {
  const created: string[] = [];
  const updated: string[] = [];
  const skipped: string[] = [];
  const installed: string[] = [];
  const ran: string[] = [];

  for (const item of plan.items) {
    if (item.status === "unchanged") {
      continue;
    }

    if (item.status === "skip") {
      if (item.path !== undefined) {
        skipped.push(item.path);
      }

      continue;
    }

    if (item.action.kind === "write-file") {
      mkdirSync(dirname(item.action.path), { recursive: true });
      writeFileSync(item.action.path, item.action.content);

      if (item.action.mode !== undefined) {
        chmodSync(item.action.path, item.action.mode);
      }

      if (item.status === "create") {
        created.push(item.action.path);
      } else {
        updated.push(item.action.path);
      }

      continue;
    }

    if (item.action.kind === "patch-marked-section") {
      const content = item.nextContent;

      if (content === undefined) {
        continue;
      }

      mkdirSync(dirname(item.action.path), { recursive: true });
      writeFileSync(item.action.path, content);

      if (item.status === "create") {
        created.push(item.action.path);
      } else {
        updated.push(item.action.path);
      }

      continue;
    }

    if (item.action.kind === "install-packages") {
      const installOptions: { dev?: boolean; quiet?: boolean } = {};

      if (item.action.dev !== undefined) {
        installOptions.dev = item.action.dev;
      }

      if (options.quiet !== undefined) {
        installOptions.quiet = options.quiet;
      }

      installPackages(options.cwd, options.packageManager, item.action.packages, installOptions);
      installed.push(...item.action.packages);
      continue;
    }

    await item.action.run();
    ran.push(item.action.description);
  }

  return {
    created,
    updated,
    skipped,
    installed,
    ran,
    items: plan.items,
  };
}

function evaluateWriteFile(action: WriteFileAction): EvaluatedPlanItem {
  const exists = existsSync(action.path);
  let status: PlannedActionStatus;

  if (!exists) {
    status = "create";
  } else if (readFileSync(action.path, "utf8") === action.content) {
    status = "unchanged";
  } else if (action.overwrite === true) {
    status = "update";
  } else {
    status = "skip";
  }

  const item: EvaluatedPlanItem = {
    action,
    status,
    path: action.path,
    detail: action.label ?? action.path,
  };

  if (action.group !== undefined) {
    item.group = action.group;
  }

  return item;
}

function evaluatePatchMarkedSection(action: PatchMarkedSectionAction): EvaluatedPlanItem {
  const exists = existsSync(action.path);

  if (!exists) {
    const header = action.createHeader ?? "";
    const nextContent =
      header.length > 0 ? `${header}\n\n${action.section}\n` : `${action.section}\n`;
    const item: EvaluatedPlanItem = {
      action,
      status: "create",
      path: action.path,
      detail: action.label ?? action.path,
      nextContent,
    };

    if (action.group !== undefined) {
      item.group = action.group;
    }

    return item;
  }

  const existing = readFileSync(action.path, "utf8");
  const startIndex = existing.indexOf(action.startMarker);
  const firstEndIndex = existing.indexOf(action.endMarker);
  let nextContent: string;

  if (startIndex === -1 && firstEndIndex === -1) {
    nextContent =
      existing.trim().length === 0
        ? `${action.section}\n`
        : `${existing.replace(/\n+$/, "")}\n\n${action.section}\n`;
  } else {
    if (startIndex === -1) {
      throw new Error(
        `Malformed marker section in ${action.path}: found ${action.endMarker} without ${action.startMarker}.`,
      );
    }

    if (firstEndIndex !== -1 && firstEndIndex < startIndex) {
      throw new Error(
        `Malformed marker section in ${action.path}: found ${action.endMarker} before ${action.startMarker}.`,
      );
    }

    const endIndex = existing.indexOf(action.endMarker, startIndex + action.startMarker.length);

    if (endIndex === -1) {
      throw new Error(
        `Malformed marker section in ${action.path}: found ${action.startMarker} without a matching ${action.endMarker}.`,
      );
    }

    nextContent =
      existing.slice(0, startIndex) +
      action.section +
      existing.slice(endIndex + action.endMarker.length);
  }

  const item: EvaluatedPlanItem = {
    action,
    status: nextContent === existing ? "unchanged" : "update",
    path: action.path,
    detail: action.label ?? action.path,
    nextContent,
  };

  if (action.group !== undefined) {
    item.group = action.group;
  }

  return item;
}

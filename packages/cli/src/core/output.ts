import { isAbsolute, relative, sep } from "node:path";

import type { ActionPlan, EvaluatedPlanItem, PlanExecutionResult } from "./plan";
import type { CliRuntime } from "./types";

export function renderJson(runtime: CliRuntime, payload: unknown): void {
  runtime.writeStdout(`${JSON.stringify(payload, null, 2)}`);
}

export function formatDisplayPath(path: string, cwd?: string): string {
  if (cwd === undefined) {
    return path;
  }

  const rel = relative(cwd, path);

  if (rel.length === 0) {
    return ".";
  }

  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return path;
  }

  return rel;
}

export function formatPlanLines(plan: ActionPlan, cwd?: string): string[] {
  const lines: string[] = [];

  for (const item of plan.items) {
    if (item.status === "unchanged") {
      continue;
    }

    lines.push(formatPlanItem(item, cwd));
  }

  return lines;
}

export function renderPlanPreview(
  runtime: CliRuntime,
  plan: ActionPlan,
  options: { cwd?: string; emptyMessage?: string; applyHint?: string } = {},
): void {
  const lines = formatPlanLines(plan, options.cwd);

  if (runtime.json) {
    renderJson(runtime, {
      mode: "preview",
      hasChanges: plan.hasChanges,
      changeCount: plan.changeCount,
      skippedCount: plan.skippedCount,
      items: plan.items
        .filter((item) => item.status !== "unchanged")
        .map((item) => ({
          status: item.status,
          group: item.group,
          path: item.path,
          detail: item.detail,
        })),
    });
    return;
  }

  if (lines.length === 0) {
    runtime.prompts.info(options.emptyMessage ?? "Everything is up to date.");
    return;
  }

  for (const line of lines) {
    runtime.writeStdout(line);
  }

  if (options.applyHint !== undefined && plan.hasChanges) {
    runtime.prompts.info(options.applyHint);
  }
}

export function renderPlanResult(
  runtime: CliRuntime,
  result: PlanExecutionResult,
  options: { cwd?: string; emptyMessage?: string } = {},
): void {
  if (runtime.json) {
    renderJson(runtime, {
      mode: "applied",
      created: result.created,
      updated: result.updated,
      skipped: result.skipped,
      installed: result.installed,
      ran: result.ran,
    });
    return;
  }

  const written = result.created.length + result.updated.length;

  if (
    written === 0 &&
    result.skipped.length === 0 &&
    result.installed.length === 0 &&
    result.ran.length === 0
  ) {
    runtime.prompts.info(options.emptyMessage ?? "Everything is up to date.");
    return;
  }

  for (const path of result.created) {
    runtime.writeStdout(`  + create  ${formatDisplayPath(path, options.cwd)}`);
  }

  for (const path of result.updated) {
    runtime.writeStdout(`  ~ update  ${formatDisplayPath(path, options.cwd)}`);
  }

  for (const path of result.skipped) {
    runtime.writeStdout(
      `  - skip    ${formatDisplayPath(path, options.cwd)} (modified; pass --force)`,
    );
  }

  for (const pkg of result.installed) {
    runtime.writeStdout(`  * install ${pkg}`);
  }

  for (const task of result.ran) {
    runtime.writeStdout(`  * ran     ${task}`);
  }

  const summaryParts: string[] = [];

  if (written > 0) {
    summaryParts.push(`wrote ${written} ${written === 1 ? "file" : "files"}`);
  }

  if (result.installed.length > 0) {
    summaryParts.push(
      `installed ${result.installed.length} ${result.installed.length === 1 ? "package" : "packages"}`,
    );
  }

  if (result.ran.length > 0) {
    summaryParts.push(`ran ${result.ran.length} ${result.ran.length === 1 ? "task" : "tasks"}`);
  }

  if (summaryParts.length > 0) {
    const skippedSuffix = result.skipped.length > 0 ? ` (${result.skipped.length} skipped)` : "";
    const sentence = summaryParts.join(", ");
    runtime.prompts.success(`${sentence[0]!.toUpperCase()}${sentence.slice(1)}${skippedSuffix}.`);
  } else if (result.skipped.length > 0) {
    runtime.prompts.warn(
      `Skipped ${result.skipped.length} modified ${result.skipped.length === 1 ? "file" : "files"}. Re-run with --force to overwrite.`,
    );
  }
}

function formatPlanItem(item: EvaluatedPlanItem, cwd?: string): string {
  const prefix = item.group !== undefined ? `[${item.group}] ` : "";
  const target = item.path !== undefined ? formatDisplayPath(item.path, cwd) : item.detail;

  if (item.status === "create") {
    return `  + create  ${prefix}${target}`;
  }

  if (item.status === "update") {
    return `  ~ update  ${prefix}${target}`;
  }

  if (item.status === "skip") {
    return `  - skip    ${prefix}${target} (modified; pass --force)`;
  }

  if (item.status === "install") {
    return `  * install ${prefix}${target}`;
  }

  return `  * run     ${prefix}${target}`;
}

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { RegistryItemName } from "./catalog";
import { createRegistryItem } from "./registry";

export type UiInitOptions = {
  cwd?: string;
  force?: boolean;
  template?: "next" | "vite";
  quiet?: boolean;
};

export type UiAddOptions = {
  cwd?: string;
  force?: boolean;
  quiet?: boolean;
};

export function initUiProject(options: UiInitOptions = {}): void {
  const cwd = options.cwd ?? process.cwd();
  const args = ["init", "--cwd", cwd, "--yes", "--no-monorepo", "--base", "radix"];

  if (options.template !== undefined) {
    args.push("--template", options.template);
  }

  if (options.force === true) {
    args.push("--force");
  }

  runShadcn(args, { quiet: options.quiet === true });
}

export function addUiRegistryItem(name: RegistryItemName, options: UiAddOptions = {}): void {
  const cwd = options.cwd ?? process.cwd();
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "anvia-registry-"));
  const itemPath = join(temporaryDirectory, `${name}.json`);

  try {
    writeFileSync(itemPath, `${JSON.stringify(createRegistryItem(name), null, 2)}\n`);

    const args = ["add", itemPath, "--cwd", cwd, "--yes"];

    if (options.force === true) {
      args.push("--overwrite");
    }

    runShadcn(args, { quiet: options.quiet === true });
  } finally {
    rmSync(temporaryDirectory, { force: true, recursive: true });
  }
}

function runShadcn(args: string[], options: { quiet: boolean }): void {
  const require = createRequire(import.meta.url);
  const shadcnEntry = require.resolve("shadcn");
  const result = spawnSync(process.execPath, [shadcnEntry, ...args], {
    encoding: "utf8",
    stdio: options.quiet ? "pipe" : "inherit",
  });

  if (result.error !== undefined) {
    throw result.error;
  }

  if (result.status !== 0) {
    const details = options.quiet ? (result.stderr || result.stdout || "").trim() : "";
    const suffix = details.length > 0 ? `\n${details}` : "";
    throw new Error(
      `shadcn ${args[0] ?? "command"} failed with exit code ${result.status}.${suffix}`,
    );
  }
}

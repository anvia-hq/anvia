import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { PackageManager } from "./types";

export type CommandInvocation = {
  command: string;
  args: string[];
};

export function packageInstallCommand(
  pm: PackageManager,
  packages: readonly string[],
  options: { dev?: boolean } = {},
): CommandInvocation {
  const dev = options.dev === true;

  if (pm === "npm") {
    return {
      command: "npm",
      args: dev ? ["install", "--save-dev", ...packages] : ["install", ...packages],
    };
  }

  if (pm === "yarn") {
    return {
      command: "yarn",
      args: dev ? ["add", "--dev", ...packages] : ["add", ...packages],
    };
  }

  if (pm === "bun") {
    return {
      command: "bun",
      args: dev ? ["add", "-d", ...packages] : ["add", ...packages],
    };
  }

  return {
    command: "pnpm",
    args: dev ? ["add", "-D", ...packages] : ["add", ...packages],
  };
}

export function packageExecCommand(
  pm: PackageManager,
  bin: string,
  args: readonly string[],
): CommandInvocation {
  if (pm === "npm") {
    return { command: "npx", args: [bin, ...args] };
  }

  if (pm === "yarn") {
    return { command: "yarn", args: ["dlx", bin, ...args] };
  }

  if (pm === "bun") {
    return { command: "bunx", args: [bin, ...args] };
  }

  return { command: "pnpm", args: ["dlx", bin, ...args] };
}

export function installPackages(
  cwd: string,
  pm: PackageManager,
  packages: readonly string[],
  options: { dev?: boolean; quiet?: boolean } = {},
): void {
  if (packages.length === 0) {
    return;
  }

  const invocation = packageInstallCommand(pm, packages, options);
  const command = resolveSpawnCommand(invocation.command);
  const quiet = options.quiet === true;
  const result = spawnSync(command, invocation.args, {
    cwd,
    encoding: "utf8",
    stdio: quiet ? "pipe" : "inherit",
  });

  if (result.error !== undefined) {
    throw result.error;
  }

  if (result.status !== 0) {
    const details = quiet ? (result.stderr || result.stdout || "").trim() : "";
    const suffix = details.length > 0 ? `\n${details}` : "";
    throw new Error(
      `${invocation.command} ${invocation.args.join(" ")} failed with exit code ${result.status}.${suffix}`,
    );
  }
}

function resolveSpawnCommand(command: string): string {
  if (
    process.platform === "win32" &&
    (command === "pnpm" || command === "npm" || command === "yarn" || command === "npx")
  ) {
    return `${command}.cmd`;
  }

  return command;
}

/**
 * Walk upward from `cwd` looking for `node_modules/<packageName>/<relativeEntry>`
 * and return its realpath so symlinked pnpm installs satisfy `import.meta.url`
 * entrypoint guards in delegated package CLIs.
 */
export function resolvePackageCliEntry(
  cwd: string,
  packageName: string,
  relativeEntry: string,
): string {
  const segments = packageName.split("/");
  let current = resolve(cwd);

  while (true) {
    const candidate = join(current, "node_modules", ...segments, relativeEntry);

    if (existsSync(candidate)) {
      return realpathSync(candidate);
    }

    const parent = dirname(current);

    if (parent === current) {
      break;
    }

    current = parent;
  }

  throw new Error(
    `Could not locate ${packageName} in ${cwd} or its parent node_modules. Install it first.`,
  );
}

import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { PrismaMajorVersion, SchemaPlacementMode } from "./catalog";

export type DrizzleSchemaCliOptions = {
  cwd: string;
  schemaPath?: string;
  placement?: SchemaPlacementMode;
  force?: boolean;
  quiet?: boolean;
};

export type PrismaSchemaCliOptions = {
  cwd: string;
  prismaVersion: PrismaMajorVersion;
  schemaPath?: string;
  contractPath?: string;
  placement?: SchemaPlacementMode;
  force?: boolean;
  quiet?: boolean;
};

export function buildDrizzleSchemaCliArgs(options: DrizzleSchemaCliOptions): string[] {
  const args = ["init", "--write"];

  if (options.schemaPath !== undefined) {
    args.push("--schema", options.schemaPath);
  }

  if (options.placement === "append") {
    args.push("--append-to-schema");
  }

  if (options.force === true) {
    args.push("--force");
  }

  return args;
}

export function buildPrismaSchemaCliArgs(options: PrismaSchemaCliOptions): string[] {
  const args = ["init", "--prisma-version", options.prismaVersion, "--write"];

  if (options.prismaVersion === "8") {
    if (options.contractPath !== undefined) {
      args.push("--contract", options.contractPath);
    }

    if (options.placement === "append") {
      args.push("--append-to-contract");
    }
  } else {
    if (options.schemaPath !== undefined) {
      args.push("--schema", options.schemaPath);
    }

    if (options.placement === "append") {
      args.push("--append-to-schema");
    }
  }

  if (options.force === true) {
    args.push("--force");
  }

  return args;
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
    `Could not locate ${packageName} in ${cwd} or its parent node_modules. Install it first or omit --no-install.`,
  );
}

export function runDrizzleSchemaCli(options: DrizzleSchemaCliOptions): void {
  const entry = resolvePackageCliEntry(options.cwd, "@anvia/memory-drizzle", "dist/cli.js");
  const args = buildDrizzleSchemaCliArgs(options);

  runNodeEntry(entry, args, options.cwd, options.quiet === true);
}

export function runPrismaSchemaCli(options: PrismaSchemaCliOptions): void {
  const entry = resolvePackageCliEntry(options.cwd, "@anvia/memory-prisma", "dist/cli.js");
  const args = buildPrismaSchemaCliArgs(options);

  runNodeEntry(entry, args, options.cwd, options.quiet === true);
}

function runNodeEntry(entry: string, args: string[], cwd: string, quiet: boolean): void {
  const result = spawnSync(process.execPath, [entry, ...args], {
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
    throw new Error(`Schema generator failed with exit code ${result.status}.${suffix}`);
  }
}

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { PackageManager, ProjectContext, UiFramework } from "./types";

type PackageManifest = {
  name?: unknown;
  packageManager?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

export function detectProjectContext(cwd = process.cwd()): ProjectContext {
  const root = resolve(cwd);
  const manifestPath = join(root, "package.json");
  const manifest = readPackageManifest(manifestPath);
  const dependencies = collectDependencies(manifest);
  const installedAnviaPackages = Object.keys(dependencies)
    .filter((name) => name.startsWith("@anvia/"))
    .sort();

  const context: ProjectContext = {
    cwd: root,
    packageManager: detectPackageManager(root, manifest),
    hasPackageJson: manifest !== undefined,
    framework: detectUiFramework(dependencies),
    hasTypeScript: existsSync(join(root, "tsconfig.json")) || "typescript" in dependencies,
    installedAnviaPackages,
    dependencies,
  };

  if (typeof manifest?.name === "string" && manifest.name.length > 0) {
    context.packageName = manifest.name;
  }

  return context;
}

export function detectPackageManager(cwd: string, manifest?: PackageManifest): PackageManager {
  const root = resolve(cwd);
  const resolvedManifest = manifest ?? readPackageManifest(join(root, "package.json"));
  const declared = parsePackageManagerName(resolvedManifest?.packageManager);

  if (declared !== undefined) {
    return declared;
  }

  let current = root;

  while (true) {
    const lockManager = detectLockfileInDir(current);

    if (lockManager !== undefined) {
      return lockManager;
    }

    const parent = dirname(current);

    if (parent === current) {
      break;
    }

    current = parent;
  }

  const userAgent = process.env.npm_config_user_agent ?? "";
  const fromAgent = parsePackageManagerName(userAgent);

  if (fromAgent !== undefined) {
    return fromAgent;
  }

  return "pnpm";
}

function detectLockfileInDir(directory: string): PackageManager | undefined {
  if (existsSync(join(directory, "pnpm-lock.yaml"))) {
    return "pnpm";
  }

  if (existsSync(join(directory, "bun.lock")) || existsSync(join(directory, "bun.lockb"))) {
    return "bun";
  }

  if (existsSync(join(directory, "yarn.lock"))) {
    return "yarn";
  }

  if (existsSync(join(directory, "package-lock.json"))) {
    return "npm";
  }

  return undefined;
}

function parsePackageManagerName(value: unknown): PackageManager | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const match = /^(pnpm|bun|yarn|npm)(?:[@/\s]|$)/i.exec(value.trim());

  if (match === null) {
    return undefined;
  }

  return match[1]!.toLowerCase() as PackageManager;
}

function detectUiFramework(dependencies: Record<string, string>): UiFramework {
  if ("next" in dependencies) {
    return "next";
  }

  if ("vite" in dependencies) {
    return "vite";
  }

  return "unknown";
}

function readPackageManifest(path: string): PackageManifest | undefined {
  if (!existsSync(path)) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return undefined;
    }

    return parsed as PackageManifest;
  } catch {
    return undefined;
  }
}

function collectDependencies(manifest: PackageManifest | undefined): Record<string, string> {
  if (manifest === undefined) {
    return {};
  }

  return {
    ...manifest.peerDependencies,
    ...manifest.devDependencies,
    ...manifest.dependencies,
  };
}

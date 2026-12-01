import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadTsConfig, parseJsonc } from "../../core/jsonc";
import {
  registryCatalog,
  revealCss,
  type RegistryCss,
  type RegistryItemName,
  type RegistryPackageKey,
} from "./catalog";

export type RegistryFile = {
  content: string;
  path: string;
  target: string;
  type: "registry:component";
};

export type AnviaRegistryItem = {
  $schema: string;
  css?: RegistryCss;
  dependencies: string[];
  description: string;
  files: RegistryFile[];
  name: RegistryItemName;
  title: string;
  type: "registry:block" | "registry:component";
};

export function bundledRegistryDirectory(): string {
  const distCandidate = fileURLToPath(new URL("./registry/", import.meta.url));

  if (existsSync(distCandidate)) {
    return distCandidate;
  }

  return fileURLToPath(new URL("../../../registry/", import.meta.url));
}

export function createRegistryItem(
  name: RegistryItemName,
  options: { packageVersion?: string; registryDirectory?: string } = {},
): AnviaRegistryItem {
  const entry = registryCatalog[name];
  const registryDirectory = options.registryDirectory ?? bundledRegistryDirectory();
  const packageManifest = tryReadRegistryPackageManifest(registryDirectory, entry.packageKey);
  const packageVersion = options.packageVersion ?? packageManifest?.version;

  if (packageVersion === undefined) {
    const manifestFilename = entry.packageKey === "rsi" ? "rsi.json" : "react.json";
    throw new Error(
      `Missing ${entry.packageKey} package version in ${join(registryDirectory, manifestFilename)}.`,
    );
  }

  const packageName = entry.packageKey === "rsi" ? "@anvia/rsi" : "@anvia/react";
  const dependencies = [`${packageName}@${packageVersion}`];

  if (entry.requiresZod) {
    dependencies.push(packageManifest?.zod !== undefined ? `zod@${packageManifest.zod}` : "zod");
  }

  const files: RegistryFile[] = entry.files.map((filename) => ({
    content: readFileSync(join(registryDirectory, filename), "utf8"),
    path: `registry/anvia/${filename}`,
    target: `@components/anvia/${filename}`,
    type: "registry:component",
  }));

  const item: AnviaRegistryItem = {
    $schema: "https://ui.shadcn.com/schema/registry-item.json",
    dependencies,
    description: entry.description,
    files,
    name,
    title: entry.title,
    type: files.length === 1 ? "registry:component" : "registry:block",
  };

  if (entry.hasRevealCss) {
    item.css = revealCss;
  }

  return item;
}

export function resolveComponentsDirectory(cwd = process.cwd()): string {
  const manifestPath = join(cwd, "components.json");
  let manifest: { aliases?: { components?: string } };

  try {
    manifest = parseJsonc<{ aliases?: { components?: string } }>(
      readFileSync(manifestPath, "utf8"),
    );
  } catch {
    throw new Error(
      `Missing or unreadable components.json in ${cwd}. Run \`anvia ui init\` first.`,
    );
  }

  const alias = manifest.aliases?.components ?? "@/components";
  const tsConfig = loadTsConfig(cwd);

  if (tsConfig === undefined) {
    throw new Error(
      `Cannot resolve the components alias "${alias}" from tsconfig.json or jsconfig.json in ${cwd}.`,
    );
  }

  const target = resolveAliasTarget(alias, tsConfig.paths);

  if (target === undefined) {
    throw new Error(
      `Cannot resolve the components alias "${alias}" from tsconfig.json or jsconfig.json in ${cwd}.`,
    );
  }

  return resolve(tsConfig.baseUrl ?? tsConfig.baseDir, target);
}

function resolveAliasTarget(alias: string, paths: Record<string, string[]>): string | undefined {
  const exactTargets = paths[alias];

  if (exactTargets !== undefined && exactTargets[0] !== undefined) {
    return exactTargets[0];
  }

  let bestPrefixLength = -1;
  let bestTarget: string | undefined;

  for (const [key, targets] of Object.entries(paths)) {
    const target = targets[0];

    if (target === undefined || !key.endsWith("/*")) {
      continue;
    }

    const prefix = key.slice(0, -2);

    if (alias === prefix && prefix.length > bestPrefixLength) {
      bestPrefixLength = prefix.length;
      bestTarget = target.replace(/\/\*$/, "");
      continue;
    }

    if (alias.startsWith(`${prefix}/`) && prefix.length > bestPrefixLength) {
      bestPrefixLength = prefix.length;
      bestTarget = join(target.replace(/\/\*$/, ""), alias.slice(prefix.length + 1));
    }
  }

  return bestTarget;
}

type RegistryPackageManifest = {
  version: string;
  zod?: string;
};

function tryReadRegistryPackageManifest(
  registryDirectory: string,
  packageKey: RegistryPackageKey,
): RegistryPackageManifest | undefined {
  const manifestFilename = packageKey === "rsi" ? "rsi.json" : "react.json";
  const manifestPath = join(registryDirectory, manifestFilename);

  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      version?: unknown;
      zod?: unknown;
    };

    if (typeof manifest.version === "string") {
      return typeof manifest.zod === "string"
        ? { version: manifest.version, zod: manifest.zod }
        : { version: manifest.version };
    }
  }

  const workspaceManifest = resolve(registryDirectory, `../../${packageKey}/package.json`);

  if (existsSync(workspaceManifest)) {
    const manifest = JSON.parse(readFileSync(workspaceManifest, "utf8")) as {
      version?: unknown;
      peerDependencies?: { zod?: unknown };
    };

    if (typeof manifest.version === "string") {
      const zod = manifest.peerDependencies?.zod;
      return typeof zod === "string"
        ? { version: manifest.version, zod }
        : { version: manifest.version };
    }
  }

  return undefined;
}

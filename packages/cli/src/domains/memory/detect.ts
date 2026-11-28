import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

import type { ProjectContext } from "../../core/types";
import {
  memoryBackendCatalog,
  memoryBackendNames,
  type MemoryBackendName,
  type PrismaMajorVersion,
} from "./catalog";

const drizzleConfigNames = [
  "drizzle.config.ts",
  "drizzle.config.mts",
  "drizzle.config.js",
  "drizzle.config.mjs",
];

const prismaConfigNames = [
  "prisma7.config.ts",
  "prisma7.config.mts",
  "prisma7.config.js",
  "prisma7.config.mjs",
  "prisma.config.ts",
  "prisma.config.mts",
  "prisma.config.js",
  "prisma.config.mjs",
];

const prisma8ConfigNames = [
  "prisma.config.ts",
  "prisma.config.mts",
  "prisma.config.js",
  "prisma.config.mjs",
];

const drizzleSchemaExtensions = new Set([".ts", ".js", ".mts", ".mjs", ".cts", ".cjs"]);

export function detectInstalledMemoryBackends(project: ProjectContext): MemoryBackendName[] {
  return memoryBackendNames.filter(
    (name) => memoryBackendCatalog[name].packageName in project.dependencies,
  );
}

export function detectRecommendedMemoryBackend(project: ProjectContext): MemoryBackendName {
  const deps = project.dependencies;

  if ("@anvia/memory-drizzle" in deps || "drizzle-orm" in deps) {
    return "drizzle";
  }

  if (
    "@anvia/memory-prisma" in deps ||
    "@prisma/client" in deps ||
    "@prisma/orm-postgres" in deps ||
    "prisma" in deps
  ) {
    return "prisma";
  }

  if ("@anvia/memory-postgres" in deps || "pg" in deps) {
    return "postgres";
  }

  return "sqlite";
}

export function detectPrismaMajorVersion(project: ProjectContext): PrismaMajorVersion {
  const deps = project.dependencies;

  if ("@prisma/orm-postgres" in deps) {
    return "8";
  }

  const prismaVersion = deps.prisma ?? deps["@prisma/client"] ?? "";

  if (/^[\^~>=<\s]*8\b/.test(prismaVersion)) {
    return "8";
  }

  return "7";
}

export function detectDrizzleSchemaPath(cwd: string): string {
  for (const filename of drizzleConfigNames) {
    const configPath = join(cwd, filename);

    if (!existsSync(configPath)) {
      continue;
    }

    const match = readFileSafe(configPath).match(/\bschema\s*:\s*["']([^"']+)["']/);

    if (match?.[1] === undefined || /[*?{}[\]]/.test(match[1])) {
      continue;
    }

    const raw = match[1];

    return drizzleSchemaExtensions.has(extname(raw)) ? raw : `${raw.replace(/\/+$/, "")}/schema.ts`;
  }

  for (const candidate of ["src/db/schema.ts", "db/schema.ts", "src/schema.ts"]) {
    if (existsSync(join(cwd, candidate))) {
      return candidate;
    }
  }

  return "src/db/schema.ts";
}

export function detectPrismaSchemaPath(cwd: string): string {
  for (const filename of prismaConfigNames) {
    const configPath = join(cwd, filename);

    if (!existsSync(configPath)) {
      continue;
    }

    const match = readFileSafe(configPath).match(/\bschema\s*:\s*["']([^"']+)["']/);

    if (match?.[1] === undefined) {
      continue;
    }

    const raw = match[1];

    return raw.endsWith(".prisma") ? raw : `${raw.replace(/\/+$/, "")}/schema.prisma`;
  }

  return "prisma/schema.prisma";
}

export function detectPrismaContractPath(cwd: string): string {
  for (const filename of prisma8ConfigNames) {
    const configPath = join(cwd, filename);

    if (!existsSync(configPath)) {
      continue;
    }

    const match = readFileSafe(configPath).match(/\bcontract\s*:\s*["']([^"']+)["']/);

    if (match?.[1] !== undefined && match[1].endsWith(".prisma")) {
      return match[1];
    }
  }

  for (const candidate of [
    "src/prisma/contract.prisma",
    "prisma/contract.prisma",
    "contract.prisma",
  ]) {
    if (existsSync(join(cwd, candidate))) {
      return candidate;
    }
  }

  return existsSync(join(cwd, "src")) ? "src/prisma/contract.prisma" : "prisma/contract.prisma";
}

export function defaultMemoryHelperPath(project: ProjectContext): string {
  const ext = project.hasTypeScript ? "ts" : "mjs";

  if (existsSync(join(project.cwd, "src"))) {
    return `src/anvia/memory.${ext}`;
  }

  return `anvia/memory.${ext}`;
}

export function defaultDrizzleGeneratedFile(schemaPath: string): string {
  const dir = dirname(schemaPath);

  return dir === "." ? "anvia-memory.ts" : `${dir}/anvia-memory.ts`;
}

export function defaultPrismaGeneratedFile(schemaPath: string): string {
  const dir = dirname(schemaPath);

  return dir === "." ? "models/anvia-memory.prisma" : `${dir}/models/anvia-memory.prisma`;
}

export function hasDrizzleMemorySchema(content: string): boolean {
  return (
    content.includes("@anvia/memory-drizzle") ||
    content.includes("// BEGIN ANVIA MEMORY DRIZZLE SCHEMA") ||
    /\bagentMemorySessions\b/.test(content)
  );
}

export function hasPrisma7MemoryModels(content: string): boolean {
  return (
    content.includes("@anvia/memory-prisma") ||
    content.includes("// BEGIN ANVIA MEMORY PRISMA MODELS") ||
    /\bmodel\s+AgentMemorySession\b/.test(content)
  );
}

export function hasPrisma8MemoryModels(content: string): boolean {
  return (
    content.includes("// BEGIN ANVIA MEMORY PRISMA 8 MODELS") ||
    content.includes("@anvia/memory-prisma") ||
    /\bmodel\s+AgentMemorySession\b/.test(content)
  );
}

/**
 * Validate and normalize a project-relative file path so generated files and
 * schema paths cannot escape `cwd`.
 */
export function normalizeProjectRelativePath(cwd: string, rawPath: string, label: string): string {
  const trimmed = rawPath.trim();

  if (trimmed.length === 0) {
    throw new Error(`${label} must be a non-empty relative path inside the project.`);
  }

  if (isAbsolute(trimmed)) {
    throw new Error(`${label} "${rawPath}" must be a relative path inside the project.`);
  }

  const root = resolve(cwd);
  const resolved = resolve(root, trimmed);
  const rel = relative(root, resolved);

  if (rel.length === 0 || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`${label} "${rawPath}" must resolve inside the project directory.`);
  }

  return rel.split(sep).join("/");
}

export function validatePrisma8ContractPath(cwd: string, rawPath: string): string {
  const normalized = normalizeProjectRelativePath(cwd, rawPath, "Prisma 8 contract path");

  if (!normalized.endsWith(".prisma")) {
    throw new Error(
      `Prisma 8 contract path "${rawPath}" must end with ".prisma" (for example src/prisma/contract.prisma).`,
    );
  }

  return normalized;
}

export function validateEnvVarName(value: string): string {
  const trimmed = value.trim();

  if (!/^[A-Z_][A-Z0-9_]*$/.test(trimmed)) {
    throw new Error(
      `Invalid environment variable name "${value}". Use uppercase letters, digits, and underscores (for example DATABASE_URL).`,
    );
  }

  return trimmed;
}

/**
 * Return env variable names that have a non-empty value defined in `.env` or `.env.local`.
 */
export function readEnvFileKeys(cwd: string): Set<string> {
  const keys = new Set<string>();

  for (const filename of [".env", ".env.local"]) {
    const filePath = join(cwd, filename);

    if (!existsSync(filePath)) {
      continue;
    }

    for (const line of readFileSafe(filePath).split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=(.*)$/.exec(line);

      if (match?.[1] === undefined) {
        continue;
      }

      const value = stripWrappingQuotes((match[2] ?? "").trim());

      if (value.length > 0) {
        keys.add(match[1]);
      }
    }
  }

  return keys;
}

function stripWrappingQuotes(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1).trim();
  }

  return value;
}

function readFileSafe(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { detectProjectContext } from "../../core/context";
import type { ProjectContext } from "../../core/types";
import { memoryBackendCatalog, type MemoryBackendName, type PrismaMajorVersion } from "./catalog";
import {
  defaultDrizzleGeneratedFile,
  defaultPrismaGeneratedFile,
  detectDrizzleSchemaPath,
  detectInstalledMemoryBackends,
  detectPrismaContractPath,
  detectPrismaMajorVersion,
  detectPrismaSchemaPath,
  hasDrizzleMemorySchema,
  hasPrisma7MemoryModels,
  hasPrisma8MemoryModels,
  normalizeProjectRelativePath,
  readEnvFileKeys,
  validateEnvVarName,
  validatePrisma8ContractPath,
} from "./detect";

export type MemoryCheckStatus = "pass" | "warn" | "fail";

export type MemoryCheckItem = {
  id: string;
  status: MemoryCheckStatus;
  message: string;
  hint?: string;
};

export type MemoryCheckReport = {
  ok: boolean;
  backends: MemoryBackendName[];
  checks: MemoryCheckItem[];
};

export type MemoryCheckOptions = {
  cwd?: string;
  backend?: MemoryBackendName;
  envVar?: string;
  schemaPath?: string;
  contractPath?: string;
  prismaVersion?: PrismaMajorVersion;
};

export function checkMemorySetup(options: MemoryCheckOptions = {}): MemoryCheckReport {
  const cwd = resolve(options.cwd ?? process.cwd());
  const project = detectProjectContext(cwd);
  const installed = detectInstalledMemoryBackends(project);
  const backends: MemoryBackendName[] =
    options.backend !== undefined ? [options.backend] : installed;
  const checks: MemoryCheckItem[] = [];

  if ("@anvia/core" in project.dependencies) {
    checks.push({
      id: "core-package",
      status: "pass",
      message: "@anvia/core is installed.",
    });
  } else {
    checks.push({
      id: "core-package",
      status: "fail",
      message: "@anvia/core is not listed in package.json.",
      hint: "Run `anvia memory init` or install `@anvia/core`.",
    });
  }

  if (backends.length === 0) {
    checks.push({
      id: "memory-backend",
      status: "fail",
      message: "No @anvia/memory-* package is installed in package.json.",
      hint: "Run `anvia memory init` to configure SQLite, PostgreSQL, Drizzle, or Prisma memory.",
    });

    return { ok: false, backends, checks };
  }

  for (const backend of backends) {
    const entry = memoryBackendCatalog[backend];

    if (entry.packageName in project.dependencies) {
      checks.push({
        id: `${backend}-package`,
        status: "pass",
        message: `${entry.packageName} is installed.`,
      });
    } else {
      checks.push({
        id: `${backend}-package`,
        status: "fail",
        message: `${entry.packageName} is not listed in package.json.`,
        hint: `Run \`anvia memory init ${backend}\` to install it.`,
      });
    }

    if (backend === "sqlite") {
      checks.push(checkSqliteRuntime());
    } else if (backend === "postgres") {
      checks.push(...checkPostgresSetup(cwd, options.envVar ?? "DATABASE_URL"));
    } else if (backend === "drizzle") {
      checks.push(...checkDrizzleSetup(cwd, project.dependencies, options.schemaPath));
    } else {
      checks.push(
        ...checkPrismaSetup(cwd, project, {
          prismaVersion: options.prismaVersion,
          schemaPath: options.schemaPath,
          contractPath: options.contractPath,
        }),
      );
    }
  }

  return {
    ok: checks.every((check) => check.status !== "fail"),
    backends,
    checks,
  };
}

export function supportsUnflaggedNodeSqlite(nodeVersion: string): boolean {
  const [majorRaw, minorRaw] = nodeVersion.split(".");
  const major = Number(majorRaw ?? 0);
  const minor = Number(minorRaw ?? 0);

  return (major === 22 && minor >= 13) || (major === 23 && minor >= 4) || major > 23;
}

function checkSqliteRuntime(): MemoryCheckItem {
  if ("bun" in process.versions) {
    return {
      id: "sqlite-runtime",
      status: "pass",
      message: "Bun SQLite runtime is available.",
    };
  }

  if (supportsUnflaggedNodeSqlite(process.versions.node)) {
    return {
      id: "sqlite-runtime",
      status: "pass",
      message: `Node.js v${process.versions.node} supports node:sqlite.`,
    };
  }

  return {
    id: "sqlite-runtime",
    status: "warn",
    message: `Node.js v${process.versions.node} does not expose node:sqlite without --experimental-sqlite.`,
    hint: "Use Node.js >= 22.13 (or >= 23.4) or Bun for @anvia/memory-sqlite.",
  };
}

function checkPostgresSetup(cwd: string, envVarRaw: string): MemoryCheckItem[] {
  const envVar = validateEnvVarName(envVarRaw);
  const envKeys = readEnvFileKeys(cwd);
  const hasEnv =
    (typeof process.env[envVar] === "string" && process.env[envVar]!.trim().length > 0) ||
    envKeys.has(envVar);

  if (hasEnv) {
    return [
      {
        id: "postgres-env",
        status: "pass",
        message: `${envVar} is configured in the environment or .env file.`,
      },
    ];
  }

  return [
    {
      id: "postgres-env",
      status: "warn",
      message: `${envVar} was not found in the environment or .env/.env.local.`,
      hint: `Set ${envVar} to your PostgreSQL connection string before running the app.`,
    },
  ];
}

function checkDrizzleSetup(
  cwd: string,
  dependencies: Record<string, string>,
  explicitSchema?: string,
): MemoryCheckItem[] {
  const checks: MemoryCheckItem[] = [];

  if ("drizzle-orm" in dependencies) {
    checks.push({
      id: "drizzle-peer",
      status: "pass",
      message: "drizzle-orm is installed.",
    });
  } else {
    checks.push({
      id: "drizzle-peer",
      status: "fail",
      message: "drizzle-orm is missing from package.json.",
      hint: "Install drizzle-orm alongside @anvia/memory-drizzle.",
    });
  }

  const schemaRel = normalizeProjectRelativePath(
    cwd,
    explicitSchema ?? detectDrizzleSchemaPath(cwd),
    "Drizzle schema path",
  );
  const schemaPath = join(cwd, schemaRel);
  const generatedRel = defaultDrizzleGeneratedFile(schemaRel);
  const generatedPath = join(cwd, generatedRel);
  const hasGenerated =
    existsSync(generatedPath) && hasDrizzleMemorySchema(readFileSync(generatedPath, "utf8"));
  const hasAppended =
    existsSync(schemaPath) && hasDrizzleMemorySchema(readFileSync(schemaPath, "utf8"));

  if (hasGenerated || hasAppended) {
    checks.push({
      id: "drizzle-schema",
      status: "pass",
      message: hasGenerated
        ? `Found generated Drizzle memory schema at ${generatedRel}.`
        : `Found Anvia memory schema exports in ${schemaRel}.`,
    });
  } else {
    checks.push({
      id: "drizzle-schema",
      status: "warn",
      message: `Anvia Drizzle memory tables not detected (checked ${generatedRel} and ${schemaRel}).`,
      hint: `Run \`anvia memory init drizzle --schema ${schemaRel}\` to generate them.`,
    });
  }

  return checks;
}

function checkPrismaSetup(
  cwd: string,
  project: ProjectContext,
  options: {
    prismaVersion: PrismaMajorVersion | undefined;
    schemaPath: string | undefined;
    contractPath: string | undefined;
  },
): MemoryCheckItem[] {
  const checks: MemoryCheckItem[] = [];
  let prismaVersion = options.prismaVersion;

  if (prismaVersion === undefined) {
    if (options.contractPath !== undefined) {
      prismaVersion = "8";
    } else if (options.schemaPath !== undefined) {
      prismaVersion = "7";
    } else {
      prismaVersion = detectPrismaMajorVersion(project);
    }
  }

  const peerName = prismaVersion === "8" ? "@prisma/orm-postgres" : "@prisma/client";

  if (peerName in project.dependencies) {
    checks.push({
      id: "prisma-peer",
      status: "pass",
      message: `${peerName} (Prisma ${prismaVersion}) is installed.`,
    });
  } else {
    checks.push({
      id: "prisma-peer",
      status: "fail",
      message: `${peerName} is missing from package.json.`,
      hint: `Install ${peerName} for @anvia/memory-prisma (Prisma ${prismaVersion}).`,
    });
  }

  if (prismaVersion === "8") {
    const contractRel = validatePrisma8ContractPath(
      cwd,
      options.contractPath ?? detectPrismaContractPath(cwd),
    );
    const contractPath = join(cwd, contractRel);
    const hasModels =
      existsSync(contractPath) && hasPrisma8MemoryModels(readFileSync(contractPath, "utf8"));

    if (hasModels) {
      checks.push({
        id: "prisma-schema",
        status: "pass",
        message: `Found Anvia Prisma 8 memory models in ${contractRel}.`,
      });
    } else {
      checks.push({
        id: "prisma-schema",
        status: "warn",
        message: `Anvia Prisma 8 memory models not detected in ${contractRel}.`,
        hint: `Run \`anvia memory init prisma --prisma-version 8 --contract ${contractRel}\`.`,
      });
    }

    return checks;
  }

  const schemaRel = normalizeProjectRelativePath(
    cwd,
    options.schemaPath ?? detectPrismaSchemaPath(cwd),
    "Prisma schema path",
  );
  const schemaPath = join(cwd, schemaRel);
  const generatedRel = defaultPrismaGeneratedFile(schemaRel);
  const generatedPath = join(cwd, generatedRel);
  const hasGenerated =
    existsSync(generatedPath) && hasPrisma7MemoryModels(readFileSync(generatedPath, "utf8"));
  const hasAppended =
    existsSync(schemaPath) && hasPrisma7MemoryModels(readFileSync(schemaPath, "utf8"));

  if (hasGenerated || hasAppended) {
    checks.push({
      id: "prisma-schema",
      status: "pass",
      message: hasGenerated
        ? `Found generated Prisma memory models at ${generatedRel}.`
        : `Found Anvia memory models in ${schemaRel}.`,
    });
  } else {
    checks.push({
      id: "prisma-schema",
      status: "warn",
      message: `Anvia Prisma memory models not detected (checked ${generatedRel} and ${schemaRel}).`,
      hint: `Run \`anvia memory init prisma --schema ${schemaRel}\` to generate them.`,
    });
  }

  return checks;
}

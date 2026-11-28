import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { detectProjectContext } from "../../core/context";
import {
  evaluatePlan,
  executePlan,
  type ActionPlan,
  type PlanAction,
  type PlanExecutionResult,
} from "../../core/plan";
import type { PackageManager, ProjectContext } from "../../core/types";
import {
  memoryBackendCatalog,
  type MemoryBackendName,
  type PrismaMajorVersion,
  type SchemaPlacementMode,
} from "./catalog";
import { runDrizzleSchemaCli, runPrismaSchemaCli } from "./delegate";
import {
  defaultDrizzleGeneratedFile,
  defaultMemoryHelperPath,
  defaultPrismaGeneratedFile,
  detectDrizzleSchemaPath,
  detectPrismaContractPath,
  detectPrismaMajorVersion,
  detectPrismaSchemaPath,
  hasDrizzleMemorySchema,
  hasPrisma7MemoryModels,
  hasPrisma8MemoryModels,
  normalizeProjectRelativePath,
  validateEnvVarName,
  validatePrisma8ContractPath,
} from "./detect";
import {
  envSectionEnd,
  envSectionStart,
  gitignoreSectionEnd,
  gitignoreSectionStart,
  renderMemoryHelperFile,
  renderPostgresEnvSection,
  renderSqliteGitignoreSection,
} from "./templates";

export type MemoryInitOptions = {
  cwd?: string;
  backend: MemoryBackendName;
  outputPath?: string;
  dbPath?: string;
  envVar?: string;
  prismaVersion?: PrismaMajorVersion;
  schemaPath?: string;
  contractPath?: string;
  placement?: SchemaPlacementMode;
  install?: boolean;
  runSchemaGenerator?: boolean;
  force?: boolean;
  quiet?: boolean;
};

export type MemoryPlanResult = {
  backend: MemoryBackendName;
  outputPath: string;
  packagesToInstall: string[];
  plan: ActionPlan;
  nextSteps: string[];
};

export function missingMemoryPackages(
  project: ProjectContext,
  backend: MemoryBackendName,
): string[] {
  const packages: string[] = [];
  const pkgName = memoryBackendCatalog[backend].packageName;

  if (!("@anvia/core" in project.dependencies)) {
    packages.push("@anvia/core");
  }

  if (!(pkgName in project.dependencies)) {
    packages.push(pkgName);
  }

  return packages;
}

export function planMemoryInit(
  options: MemoryInitOptions,
  providedProject?: ProjectContext,
): MemoryPlanResult {
  const cwd = resolve(options.cwd ?? process.cwd());
  const project = providedProject ?? detectProjectContext(cwd);
  const catalog = memoryBackendCatalog[options.backend];
  const outputRel = normalizeProjectRelativePath(
    cwd,
    options.outputPath ?? defaultMemoryHelperPath(project),
    "Output path",
  );
  const outputPath = join(cwd, outputRel);
  const shouldInstall = options.install !== false && project.hasPackageJson;
  const packagesToInstall = shouldInstall ? missingMemoryPackages(project, options.backend) : [];
  const actions: PlanAction[] = [];

  if (packagesToInstall.length > 0) {
    actions.push({
      kind: "install-packages",
      packages: packagesToInstall,
      group: `memory:${options.backend}`,
    });
  }

  const nextSteps: string[] = [];

  if (options.install !== false && !project.hasPackageJson) {
    nextSteps.push(
      `Initialize package.json first, then install @anvia/core and ${catalog.packageName}.`,
    );
  }

  const templateOptions: Parameters<typeof renderMemoryHelperFile>[0] = {
    backend: options.backend,
    typescript: project.hasTypeScript,
  };

  if (options.backend === "sqlite") {
    planSqlite(cwd, outputPath, outputRel, options, templateOptions, actions, nextSteps);
  } else if (options.backend === "postgres") {
    planPostgres(cwd, outputPath, outputRel, options, templateOptions, actions, nextSteps);
  } else if (options.backend === "drizzle") {
    planDrizzle(
      cwd,
      project,
      outputPath,
      outputRel,
      shouldInstall,
      options,
      templateOptions,
      actions,
      nextSteps,
    );
  } else {
    planPrisma(
      cwd,
      project,
      outputPath,
      outputRel,
      shouldInstall,
      options,
      templateOptions,
      actions,
      nextSteps,
    );
  }

  return {
    backend: options.backend,
    outputPath,
    packagesToInstall,
    plan: evaluatePlan(actions),
    nextSteps,
  };
}

export async function initMemory(
  options: MemoryInitOptions & { dryRun?: boolean },
): Promise<MemoryPlanResult & { result?: PlanExecutionResult }> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const project = detectProjectContext(cwd);
  const planned = planMemoryInit(options, project);

  if (options.dryRun === true) {
    return planned;
  }

  const executeOptions: Parameters<typeof executePlan>[1] = {
    cwd,
    packageManager: project.packageManager,
  };

  if (options.quiet !== undefined) {
    executeOptions.quiet = options.quiet;
  }

  const result = await executePlan(planned.plan, executeOptions);

  return {
    ...planned,
    result,
  };
}

function planSqlite(
  cwd: string,
  outputPath: string,
  outputRel: string,
  options: MemoryInitOptions,
  templateOptions: Parameters<typeof renderMemoryHelperFile>[0],
  actions: PlanAction[],
  nextSteps: string[],
): void {
  const rawDbPath = options.dbPath ?? "data/anvia-memory.sqlite";
  const dbPath =
    rawDbPath === ":memory:"
      ? ":memory:"
      : normalizeProjectRelativePath(cwd, rawDbPath, "SQLite database path");
  templateOptions.dbPath = dbPath;

  actions.push({
    kind: "write-file",
    path: outputPath,
    content: renderMemoryHelperFile(templateOptions),
    overwrite: options.force === true,
    group: "memory:sqlite",
    label: outputRel,
  });

  if (dbPath !== ":memory:") {
    actions.push({
      kind: "patch-marked-section",
      path: join(cwd, ".gitignore"),
      startMarker: gitignoreSectionStart,
      endMarker: gitignoreSectionEnd,
      section: renderSqliteGitignoreSection(dbPath),
      group: "memory:sqlite",
      label: ".gitignore",
    });
  }

  nextSteps.push(
    `Import createMemoryStore from "./${outputRel}" and pass store to Agent({ memory: { store } }).`,
  );
}

function planPostgres(
  cwd: string,
  outputPath: string,
  outputRel: string,
  options: MemoryInitOptions,
  templateOptions: Parameters<typeof renderMemoryHelperFile>[0],
  actions: PlanAction[],
  nextSteps: string[],
): void {
  const envVar = validateEnvVarName(options.envVar ?? "DATABASE_URL");
  templateOptions.envVar = envVar;

  actions.push({
    kind: "write-file",
    path: outputPath,
    content: renderMemoryHelperFile(templateOptions),
    overwrite: options.force === true,
    group: "memory:postgres",
    label: outputRel,
  });

  actions.push({
    kind: "patch-marked-section",
    path: join(cwd, ".env.example"),
    startMarker: envSectionStart,
    endMarker: envSectionEnd,
    section: renderPostgresEnvSection(envVar),
    group: "memory:postgres",
    label: ".env.example",
  });

  nextSteps.push(`Set ${envVar} in your .env file pointing to a PostgreSQL database.`);
  nextSteps.push(
    `Import createMemoryStore from "./${outputRel}" and pass store to Agent({ memory: { store } }).`,
  );
}

function planDrizzle(
  cwd: string,
  project: ProjectContext,
  outputPath: string,
  outputRel: string,
  shouldInstall: boolean,
  options: MemoryInitOptions,
  templateOptions: Parameters<typeof renderMemoryHelperFile>[0],
  actions: PlanAction[],
  nextSteps: string[],
): void {
  const exec = formatExecPrefix(project.packageManager);
  const schemaRel = normalizeProjectRelativePath(
    cwd,
    options.schemaPath ?? detectDrizzleSchemaPath(cwd),
    "Drizzle schema path",
  );
  const placement = options.placement ?? "separate";

  actions.push({
    kind: "write-file",
    path: outputPath,
    content: renderMemoryHelperFile(templateOptions),
    overwrite: options.force === true,
    group: "memory:drizzle",
    label: outputRel,
  });

  if (!("drizzle-orm" in project.dependencies)) {
    nextSteps.push(
      `Install peer dependency: ${formatAddCommand(project.packageManager, "drizzle-orm")}`,
    );
  }

  const schemaAbs = join(cwd, schemaRel);
  const generatedRel = defaultDrizzleGeneratedFile(schemaRel);
  const generatedAbs = join(cwd, generatedRel);
  const alreadyPresent =
    placement === "append"
      ? existsSync(schemaAbs) && hasDrizzleMemorySchema(readFileSync(schemaAbs, "utf8"))
      : existsSync(generatedAbs);
  const hasPackage = shouldInstall || "@anvia/memory-drizzle" in project.dependencies;

  if (options.runSchemaGenerator !== false && existsSync(schemaAbs) && hasPackage) {
    if (!alreadyPresent || options.force === true) {
      actions.push({
        kind: "run-task",
        description: `Generate Drizzle memory schema (${placement === "append" ? schemaRel : generatedRel})`,
        group: "memory:drizzle",
        run: () => {
          runDrizzleSchemaCli({
            cwd,
            schemaPath: schemaRel,
            placement,
            force: options.force === true,
            quiet: options.quiet === true,
          });
        },
      });
    } else {
      nextSteps.push(
        `Drizzle memory schema already exists (${placement === "append" ? schemaRel : generatedRel}); pass --force to regenerate.`,
      );
    }
  } else if (options.runSchemaGenerator !== false) {
    const appendFlag = placement === "append" ? " --append-to-schema" : "";
    nextSteps.push(
      `Generate schema tables once ${schemaRel} exists: ${exec} anvia-memory-drizzle init --schema ${schemaRel} --write${appendFlag}`,
    );
  }

  nextSteps.push(
    `Run your Drizzle migrations: ${exec} drizzle-kit generate && ${exec} drizzle-kit migrate`,
  );
  nextSteps.push(`Pass your Drizzle db instance to createMemoryStore(db) from "./${outputRel}".`);
}

function planPrisma(
  cwd: string,
  project: ProjectContext,
  outputPath: string,
  outputRel: string,
  shouldInstall: boolean,
  options: MemoryInitOptions,
  templateOptions: Parameters<typeof renderMemoryHelperFile>[0],
  actions: PlanAction[],
  nextSteps: string[],
): void {
  const exec = formatExecPrefix(project.packageManager);
  const prismaVersion = options.prismaVersion ?? detectPrismaMajorVersion(project);
  templateOptions.prismaVersion = prismaVersion;

  const peerName = prismaVersion === "8" ? "@prisma/orm-postgres" : "@prisma/client";

  if (!(peerName in project.dependencies)) {
    nextSteps.push(
      `Install peer dependency: ${formatAddCommand(project.packageManager, peerName)}`,
    );
  }

  actions.push({
    kind: "write-file",
    path: outputPath,
    content: renderMemoryHelperFile(templateOptions),
    overwrite: options.force === true,
    group: "memory:prisma",
    label: outputRel,
  });

  const hasPackage = shouldInstall || "@anvia/memory-prisma" in project.dependencies;

  if (prismaVersion === "8") {
    const contractRel = validatePrisma8ContractPath(
      cwd,
      options.contractPath ?? detectPrismaContractPath(cwd),
    );
    const contractAbs = join(cwd, contractRel);
    const contractExists = existsSync(contractAbs);
    const effectivePlacement: SchemaPlacementMode =
      options.placement ?? (contractExists ? "append" : "separate");

    if (effectivePlacement === "append" && !contractExists) {
      throw new Error(
        `Prisma 8 contract not found at ${contractRel}. Omit --append to create a new contract.`,
      );
    }

    if (effectivePlacement === "separate" && contractExists) {
      throw new Error(
        `Prisma 8 contract already exists at ${contractRel}. Pass --append to add Anvia memory models to it.`,
      );
    }

    const alreadyHasModels =
      contractExists && hasPrisma8MemoryModels(readFileSync(contractAbs, "utf8"));

    if (options.runSchemaGenerator !== false && hasPackage) {
      if (!alreadyHasModels || options.force === true) {
        actions.push({
          kind: "run-task",
          description: `Generate Prisma 8 memory contract (${contractRel})`,
          group: "memory:prisma",
          run: () => {
            runPrismaSchemaCli({
              cwd,
              prismaVersion: "8",
              contractPath: contractRel,
              placement: effectivePlacement,
              force: options.force === true,
              quiet: options.quiet === true,
            });
          },
        });
      } else {
        nextSteps.push(
          `Prisma 8 memory models already exist in ${contractRel}; pass --force to regenerate.`,
        );
      }
    } else if (options.runSchemaGenerator !== false) {
      const appendFlag = effectivePlacement === "append" ? " --append-to-contract" : "";
      nextSteps.push(
        `Generate Prisma 8 contract: ${exec} anvia-memory-prisma init --prisma-version 8 --contract ${contractRel} --write${appendFlag}`,
      );
    }

    nextSteps.push(
      `Emit your Prisma 8 client and update your database: ${exec} prisma contract emit && ${exec} prisma db update`,
    );
    nextSteps.push(`Pass your Prisma client to createMemoryStore(prisma) from "./${outputRel}".`);
    return;
  }

  const schemaRel = normalizeProjectRelativePath(
    cwd,
    options.schemaPath ?? detectPrismaSchemaPath(cwd),
    "Prisma schema path",
  );
  const placement = options.placement ?? "separate";
  const schemaAbs = join(cwd, schemaRel);
  const generatedRel = defaultPrismaGeneratedFile(schemaRel);
  const generatedAbs = join(cwd, generatedRel);
  const alreadyPresent =
    placement === "append"
      ? existsSync(schemaAbs) && hasPrisma7MemoryModels(readFileSync(schemaAbs, "utf8"))
      : existsSync(generatedAbs);

  if (options.runSchemaGenerator !== false && existsSync(schemaAbs) && hasPackage) {
    if (!alreadyPresent || options.force === true) {
      actions.push({
        kind: "run-task",
        description: `Generate Prisma 7 memory models (${placement === "append" ? schemaRel : generatedRel})`,
        group: "memory:prisma",
        run: () => {
          runPrismaSchemaCli({
            cwd,
            prismaVersion: "7",
            schemaPath: schemaRel,
            placement,
            force: options.force === true,
            quiet: options.quiet === true,
          });
        },
      });
    } else {
      nextSteps.push(
        `Prisma memory models already exist (${placement === "append" ? schemaRel : generatedRel}); pass --force to regenerate.`,
      );
    }
  } else if (options.runSchemaGenerator !== false) {
    const appendFlag = placement === "append" ? " --append-to-schema" : "";
    nextSteps.push(
      `Generate Prisma models once ${schemaRel} exists: ${exec} anvia-memory-prisma init --schema ${schemaRel} --write${appendFlag}`,
    );
  }

  nextSteps.push(
    `Run Prisma validation and migration: ${exec} prisma validate && ${exec} prisma migrate dev --name add_anvia_memory`,
  );
  nextSteps.push(`Pass your Prisma client to createMemoryStore(prisma) from "./${outputRel}".`);
}

function formatExecPrefix(pm: PackageManager): string {
  if (pm === "pnpm") {
    return "pnpm exec";
  }

  if (pm === "yarn") {
    return "yarn";
  }

  if (pm === "bun") {
    return "bunx";
  }

  return "npx";
}

function formatAddCommand(pm: PackageManager, pkg: string): string {
  if (pm === "npm") {
    return `npm install ${pkg}`;
  }

  return `${pm} add ${pkg}`;
}

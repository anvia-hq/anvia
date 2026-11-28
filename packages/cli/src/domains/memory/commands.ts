import { existsSync } from "node:fs";
import { join } from "node:path";

import { renderJson, renderPlanPreview, renderPlanResult } from "../../core/output";
import { executePlan } from "../../core/plan";
import { CliUsageError } from "../../core/router";
import type {
  CommandContext,
  DomainDefinition,
  ParsedOptionValues,
  ProjectContext,
} from "../../core/types";
import { missingMemoryPackages, planMemoryInit, type MemoryInitOptions } from "./actions";
import {
  isMemoryBackendName,
  memoryBackendCatalog,
  memoryBackendNames,
  type MemoryBackendName,
  type PrismaMajorVersion,
  type SchemaPlacementMode,
} from "./catalog";
import { checkMemorySetup } from "./check";
import {
  defaultMemoryHelperPath,
  detectDrizzleSchemaPath,
  detectInstalledMemoryBackends,
  detectPrismaContractPath,
  detectPrismaMajorVersion,
  detectPrismaSchemaPath,
  detectRecommendedMemoryBackend,
  normalizeProjectRelativePath,
  validateEnvVarName,
  validatePrisma8ContractPath,
} from "./detect";

export const memoryDomain: DomainDefinition = {
  name: "memory",
  label: "Session Memory",
  description: "Configure durable agent session memory (SQLite, PostgreSQL, Drizzle, Prisma)",
  commands: [
    {
      name: "list",
      description: "List supported Anvia memory backends and installation status",
      usage: "anvia memory list",
      run: runMemoryList,
    },
    {
      name: "init",
      description: "Scaffold and configure a durable Anvia memory backend",
      usage:
        "anvia memory init [sqlite|postgres|drizzle|prisma] [--output <path>] [--db-path <path>] [--env-var <name>] [--schema <path>] [--contract <path>] [--prisma-version <7|8>] [--append] [--no-install] [--skip-schema] [--force] [--dry-run]",
      options: {
        output: {
          type: "string",
          description: "Path for the generated memory helper file",
          valueName: "path",
        },
        "db-path": {
          type: "string",
          description: "SQLite database path or :memory:",
          valueName: "path",
        },
        "env-var": {
          type: "string",
          description: "PostgreSQL connection string environment variable name",
          valueName: "name",
        },
        schema: {
          type: "string",
          description: "Drizzle or Prisma 7 schema file path",
          valueName: "path",
        },
        contract: {
          type: "string",
          description: "Prisma 8 contract file path (.prisma)",
          valueName: "path",
        },
        "prisma-version": {
          type: "string",
          description: "Prisma major version (7 or 8)",
          valueName: "7|8",
        },
        append: {
          type: "boolean",
          description: "Append generated tables/models to your existing schema/contract",
        },
        "no-install": {
          type: "boolean",
          description: "Skip installing npm packages",
        },
        "skip-schema": {
          type: "boolean",
          description: "Skip running the Drizzle or Prisma schema generator",
        },
        force: {
          type: "boolean",
          description: "Overwrite existing helper or generated schema files",
        },
        "dry-run": {
          type: "boolean",
          description: "Preview planned changes without writing files or installing packages",
        },
      },
      run: runMemoryInit,
    },
    {
      name: "check",
      description: "Check installed memory packages, runtime prerequisites, and schema setup",
      usage:
        "anvia memory check [sqlite|postgres|drizzle|prisma] [--env-var <name>] [--schema <path>] [--contract <path>] [--prisma-version <7|8>]",
      options: {
        "env-var": {
          type: "string",
          description: "PostgreSQL connection string environment variable name",
          valueName: "name",
        },
        schema: {
          type: "string",
          description: "Drizzle or Prisma 7 schema file path",
          valueName: "path",
        },
        contract: {
          type: "string",
          description: "Prisma 8 contract file path (.prisma)",
          valueName: "path",
        },
        "prisma-version": {
          type: "string",
          description: "Prisma major version (7 or 8)",
          valueName: "7|8",
        },
      },
      run: runMemoryCheck,
    },
  ],
};

async function runMemoryList(context: CommandContext): Promise<void> {
  const { runtime, project, positionals } = context;

  if (positionals.length > 0) {
    throw new CliUsageError("`anvia memory list` does not accept positional arguments.");
  }

  const installedSet = new Set(detectInstalledMemoryBackends(project));
  const recommended = detectRecommendedMemoryBackend(project);
  const backends = memoryBackendNames.map((name) => {
    const entry = memoryBackendCatalog[name];

    return {
      name: entry.name,
      label: entry.label,
      packageName: entry.packageName,
      description: entry.description,
      installed: installedSet.has(name),
      recommended: name === recommended,
    };
  });

  if (runtime.json) {
    renderJson(runtime, { backends });
    return;
  }

  for (const backend of backends) {
    const tags: string[] = [];

    if (backend.installed) {
      tags.push("installed");
    }

    if (backend.recommended) {
      tags.push("recommended");
    }

    const suffix = tags.length > 0 ? ` [${tags.join(", ")}]` : "";
    runtime.writeStdout(
      `  ${backend.name.padEnd(10)} ${backend.packageName.padEnd(24)} ${backend.description}${suffix}`,
    );
  }

  runtime.prompts.info(
    "Run `anvia memory init` to configure a backend interactively or pass a backend name.",
  );
}

async function runMemoryInit(context: CommandContext): Promise<void> {
  const { runtime, project, positionals, values } = context;

  if (positionals.length > 1) {
    throw new CliUsageError(`Choose at most one backend: ${memoryBackendNames.join(", ")}.`);
  }

  const backend = await resolveBackend(runtime, project, positionals[0]);
  validateBackendFlags(backend, values);

  const initOptions: MemoryInitOptions = {
    cwd: runtime.cwd,
    backend,
    force: values.force === true,
    quiet: runtime.json,
  };

  if (values["no-install"] === true) {
    initOptions.install = false;
  }

  if (values["skip-schema"] === true) {
    initOptions.runSchemaGenerator = false;
  }

  if (backend === "sqlite") {
    await resolveSqliteOptions(runtime, values, initOptions);
  } else if (backend === "postgres") {
    await resolvePostgresOptions(runtime, values, initOptions);
  } else if (backend === "drizzle") {
    await resolveDrizzleOptions(runtime, values, initOptions);
  } else {
    await resolvePrismaOptions(runtime, project, values, initOptions);
  }

  const defaultOutput = defaultMemoryHelperPath(project);
  let outputPath = typeof values.output === "string" ? values.output : undefined;

  if (outputPath === undefined && runtime.interactive) {
    const answer = await runtime.prompts.text({
      message: "Where should the Anvia memory helper file be written?",
      defaultValue: defaultOutput,
      placeholder: defaultOutput,
      validate: (input) =>
        validateRelativePathInput(runtime.cwd, input.trim() || defaultOutput, "Output path"),
    });
    outputPath = answer.trim() || defaultOutput;
  }

  if (outputPath !== undefined) {
    initOptions.outputPath = validateRelativePathOrThrow(runtime.cwd, outputPath, "Output path");
  }

  if (
    runtime.interactive &&
    initOptions.install === undefined &&
    project.hasPackageJson &&
    missingMemoryPackages(project, backend).length > 0
  ) {
    initOptions.install = await runtime.prompts.confirm({
      message: `Install missing packages with ${project.packageManager}?`,
      initialValue: true,
    });
  }

  const planned = planMemoryInitOrThrow(initOptions, project);
  const dryRun = values["dry-run"] === true;

  if (dryRun) {
    renderPlanPreview(runtime, planned.plan, {
      cwd: runtime.cwd,
      emptyMessage: "Memory setup is already up to date.",
    });
    return;
  }

  if (runtime.interactive && planned.plan.hasChanges) {
    renderPlanPreview(runtime, planned.plan, { cwd: runtime.cwd });

    const confirmed = await runtime.prompts.confirm({
      message: `Apply ${memoryBackendCatalog[backend].label} memory setup?`,
      initialValue: true,
    });

    if (!confirmed) {
      runtime.prompts.info("No files were changed.");
      return;
    }
  }

  const result = await executePlan(planned.plan, {
    cwd: runtime.cwd,
    packageManager: project.packageManager,
    quiet: runtime.json,
  });

  if (runtime.json) {
    renderJson(runtime, {
      mode: "applied",
      backend: planned.backend,
      outputPath: planned.outputPath,
      created: result.created,
      updated: result.updated,
      skipped: result.skipped,
      installed: result.installed,
      ran: result.ran,
      nextSteps: planned.nextSteps,
    });
    return;
  }

  renderPlanResult(runtime, result, {
    cwd: runtime.cwd,
    emptyMessage: "Memory setup is already up to date.",
  });

  if (planned.nextSteps.length > 0) {
    runtime.prompts.note(planned.nextSteps.map((step) => `- ${step}`).join("\n"), "Next steps");
  }
}

async function runMemoryCheck(context: CommandContext): Promise<void> {
  const { runtime, positionals, values } = context;

  if (positionals.length > 1) {
    throw new CliUsageError(`Choose at most one backend: ${memoryBackendNames.join(", ")}.`);
  }

  const prismaVersion = parsePrismaVersionOption(values["prisma-version"]);

  if (prismaVersion === "8" && typeof values.schema === "string") {
    throw new CliUsageError("Prisma 8 uses --contract instead of --schema.");
  }

  if (prismaVersion === "7" && typeof values.contract === "string") {
    throw new CliUsageError("--contract requires --prisma-version 8.");
  }

  const checkOptions: Parameters<typeof checkMemorySetup>[0] = { cwd: runtime.cwd };

  if (positionals[0] !== undefined) {
    checkOptions.backend = parseBackendName(positionals[0]);
  }

  if (prismaVersion !== undefined) {
    checkOptions.prismaVersion = prismaVersion;
  }

  if (typeof values["env-var"] === "string") {
    checkOptions.envVar = validateEnvVarOrThrow(values["env-var"]);
  }

  if (typeof values.schema === "string") {
    checkOptions.schemaPath = validateRelativePathOrThrow(
      runtime.cwd,
      values.schema,
      "Schema path",
    );
  }

  if (typeof values.contract === "string") {
    checkOptions.contractPath = validateContractPathOrThrow(runtime.cwd, values.contract);
  }

  const report = checkMemorySetup(checkOptions);

  if (!report.ok) {
    runtime.setExitCode(1);
  }

  if (runtime.json) {
    renderJson(runtime, report);
    return;
  }

  for (const check of report.checks) {
    const tag = formatCheckTag(check.status);
    runtime.writeStdout(`  ${tag} ${check.message}`);

    if (check.hint !== undefined) {
      runtime.writeStdout(`         ${check.hint}`);
    }
  }

  if (report.ok) {
    runtime.prompts.success("Memory configuration checks passed.");
  } else {
    runtime.prompts.warn("One or more memory checks failed.");
  }
}

async function resolveBackend(
  runtime: CommandContext["runtime"],
  project: ProjectContext,
  positional: string | undefined,
): Promise<MemoryBackendName> {
  if (positional !== undefined) {
    return parseBackendName(positional);
  }

  const recommended = detectRecommendedMemoryBackend(project);

  if (!runtime.interactive) {
    return recommended;
  }

  return runtime.prompts.select<MemoryBackendName>({
    message: "Which session memory backend do you want to configure?",
    initialValue: recommended,
    options: memoryBackendNames.map((name) => {
      const entry = memoryBackendCatalog[name];

      return {
        value: name,
        label: entry.label,
        hint: name === recommended ? `recommended — ${entry.packageName}` : entry.packageName,
      };
    }),
  });
}

function validateBackendFlags(backend: MemoryBackendName, values: ParsedOptionValues): void {
  if (backend !== "sqlite" && typeof values["db-path"] === "string") {
    throw new CliUsageError("--db-path is only supported with the `sqlite` backend.");
  }

  if (backend !== "postgres" && typeof values["env-var"] === "string") {
    throw new CliUsageError("--env-var is only supported with the `postgres` backend.");
  }

  if (backend !== "prisma" && values["prisma-version"] !== undefined) {
    throw new CliUsageError("--prisma-version is only supported with the `prisma` backend.");
  }

  if (backend !== "prisma" && typeof values.contract === "string") {
    throw new CliUsageError("--contract is only supported with the `prisma` backend.");
  }

  if (backend !== "drizzle" && backend !== "prisma" && typeof values.schema === "string") {
    throw new CliUsageError("--schema is only supported with `drizzle` or `prisma`.");
  }

  if (backend !== "drizzle" && backend !== "prisma" && values.append === true) {
    throw new CliUsageError("--append is only supported with `drizzle` or `prisma`.");
  }
}

async function resolveSqliteOptions(
  runtime: CommandContext["runtime"],
  values: ParsedOptionValues,
  initOptions: MemoryInitOptions,
): Promise<void> {
  let dbPath = typeof values["db-path"] === "string" ? values["db-path"] : undefined;

  if (dbPath === undefined && runtime.interactive) {
    const answer = await runtime.prompts.text({
      message: "SQLite database path",
      defaultValue: "data/anvia-memory.sqlite",
      placeholder: "data/anvia-memory.sqlite",
      validate: (input) =>
        validateSqliteDbPathInput(runtime.cwd, input.trim() || "data/anvia-memory.sqlite"),
    });
    dbPath = answer.trim() || "data/anvia-memory.sqlite";
  }

  if (dbPath !== undefined) {
    initOptions.dbPath = validateSqliteDbPathOrThrow(runtime.cwd, dbPath);
  }
}

async function resolvePostgresOptions(
  runtime: CommandContext["runtime"],
  values: ParsedOptionValues,
  initOptions: MemoryInitOptions,
): Promise<void> {
  let envVar = typeof values["env-var"] === "string" ? values["env-var"] : undefined;

  if (envVar === undefined && runtime.interactive) {
    const answer = await runtime.prompts.text({
      message: "PostgreSQL connection string environment variable",
      defaultValue: "DATABASE_URL",
      placeholder: "DATABASE_URL",
      validate: (input) => {
        try {
          validateEnvVarName(input.trim() || "DATABASE_URL");
          return undefined;
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
    });
    envVar = answer.trim() || "DATABASE_URL";
  }

  if (envVar !== undefined) {
    initOptions.envVar = validateEnvVarOrThrow(envVar);
  }
}

async function resolveDrizzleOptions(
  runtime: CommandContext["runtime"],
  values: ParsedOptionValues,
  initOptions: MemoryInitOptions,
): Promise<void> {
  const defaultSchema = detectDrizzleSchemaPath(runtime.cwd);
  let schemaPath = typeof values.schema === "string" ? values.schema : undefined;

  if (schemaPath === undefined && runtime.interactive) {
    const answer = await runtime.prompts.text({
      message: "Path to your Drizzle schema file",
      defaultValue: defaultSchema,
      placeholder: defaultSchema,
      validate: (input) =>
        validateRelativePathInput(
          runtime.cwd,
          input.trim() || defaultSchema,
          "Drizzle schema path",
        ),
    });
    schemaPath = answer.trim() || defaultSchema;
  }

  if (schemaPath !== undefined) {
    initOptions.schemaPath = validateRelativePathOrThrow(
      runtime.cwd,
      schemaPath,
      "Drizzle schema path",
    );
  }

  initOptions.placement = await resolveSchemaPlacement(
    runtime,
    values.append === true,
    "How should Drizzle memory tables be added?",
    "Create sibling anvia-memory.ts file (recommended)",
    "Append marker block to your existing schema file",
  );
}

async function resolvePrismaOptions(
  runtime: CommandContext["runtime"],
  project: ProjectContext,
  values: ParsedOptionValues,
  initOptions: MemoryInitOptions,
): Promise<void> {
  let prismaVersion = parsePrismaVersionOption(values["prisma-version"]);

  if (prismaVersion === undefined) {
    if (typeof values.contract === "string") {
      prismaVersion = "8";
    } else if (typeof values.schema === "string") {
      prismaVersion = "7";
    } else {
      const detectedVersion = detectPrismaMajorVersion(project);

      if (runtime.interactive) {
        prismaVersion = await runtime.prompts.select<PrismaMajorVersion>({
          message: "Which Prisma version does this project use?",
          initialValue: detectedVersion,
          options: [
            {
              value: "7",
              label: "Prisma 7",
              hint: detectedVersion === "7" ? "detected — @prisma/client" : "@prisma/client",
            },
            {
              value: "8",
              label: "Prisma 8 (PostgreSQL)",
              hint:
                detectedVersion === "8"
                  ? "detected — @prisma/orm-postgres"
                  : "@prisma/orm-postgres",
            },
          ],
        });
      } else {
        prismaVersion = detectedVersion;
      }
    }
  }

  initOptions.prismaVersion = prismaVersion;

  if (prismaVersion === "8" && typeof values.schema === "string") {
    throw new CliUsageError(
      "Prisma 8 uses --contract instead of --schema. Pass --contract <path.prisma>.",
    );
  }

  if (prismaVersion === "7" && typeof values.contract === "string") {
    throw new CliUsageError(
      "--contract requires --prisma-version 8. Pass --schema <path> for Prisma 7.",
    );
  }

  if (prismaVersion === "8") {
    const defaultContract = detectPrismaContractPath(runtime.cwd);
    let contractPath = typeof values.contract === "string" ? values.contract : undefined;

    if (contractPath === undefined && runtime.interactive) {
      const answer = await runtime.prompts.text({
        message: "Path for your Prisma 8 contract (.prisma)",
        defaultValue: defaultContract,
        placeholder: defaultContract,
        validate: (input) =>
          validateContractPathInput(runtime.cwd, input.trim() || defaultContract),
      });
      contractPath = answer.trim() || defaultContract;
    }

    const validatedContract = validateContractPathOrThrow(
      runtime.cwd,
      contractPath ?? defaultContract,
    );
    initOptions.contractPath = validatedContract;

    const contractExists = existsSync(join(runtime.cwd, validatedContract));

    if (values.append === true) {
      initOptions.placement = "append";
    } else if (contractExists) {
      if (runtime.interactive) {
        const shouldAppend = await runtime.prompts.confirm({
          message: `${validatedContract} already exists. Append Anvia memory models to it?`,
          initialValue: true,
        });

        if (!shouldAppend) {
          throw new CliUsageError(
            `Choose a different --contract path or pass --append to modify ${validatedContract}.`,
          );
        }

        initOptions.placement = "append";
      } else {
        initOptions.placement = "separate";
      }
    } else {
      initOptions.placement = "separate";
    }

    return;
  }

  const defaultSchema = detectPrismaSchemaPath(runtime.cwd);
  let schemaPath = typeof values.schema === "string" ? values.schema : undefined;

  if (schemaPath === undefined && runtime.interactive) {
    const answer = await runtime.prompts.text({
      message: "Path to your schema.prisma file",
      defaultValue: defaultSchema,
      placeholder: defaultSchema,
      validate: (input) =>
        validateRelativePathInput(runtime.cwd, input.trim() || defaultSchema, "Prisma schema path"),
    });
    schemaPath = answer.trim() || defaultSchema;
  }

  if (schemaPath !== undefined) {
    initOptions.schemaPath = validateRelativePathOrThrow(
      runtime.cwd,
      schemaPath,
      "Prisma schema path",
    );
  }

  initOptions.placement = await resolveSchemaPlacement(
    runtime,
    values.append === true,
    "How should Prisma 7 memory models be added?",
    "Create prisma/models/anvia-memory.prisma (recommended)",
    "Append marker block to schema.prisma",
  );
}

async function resolveSchemaPlacement(
  runtime: CommandContext["runtime"],
  appendFlag: boolean,
  message: string,
  separateHint: string,
  appendHint: string,
): Promise<SchemaPlacementMode> {
  if (appendFlag) {
    return "append";
  }

  if (!runtime.interactive) {
    return "separate";
  }

  return runtime.prompts.select<SchemaPlacementMode>({
    message,
    initialValue: "separate",
    options: [
      { value: "separate", label: "Separate generated file", hint: separateHint },
      { value: "append", label: "Append to existing file", hint: appendHint },
    ],
  });
}

function parseBackendName(value: string): MemoryBackendName {
  if (isMemoryBackendName(value)) {
    return value;
  }

  throw new CliUsageError(
    `Unknown memory backend "${value}". Choose from: ${memoryBackendNames.join(", ")}.`,
  );
}

function parsePrismaVersionOption(
  value: string | boolean | undefined,
): PrismaMajorVersion | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (value === "7" || value === "8") {
    return value;
  }

  throw new CliUsageError("--prisma-version must be `7` or `8`.");
}

function validateRelativePathInput(
  cwd: string,
  rawPath: string,
  label: string,
): string | undefined {
  try {
    normalizeProjectRelativePath(cwd, rawPath, label);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function validateRelativePathOrThrow(cwd: string, rawPath: string, label: string): string {
  try {
    return normalizeProjectRelativePath(cwd, rawPath, label);
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }
}

function validateContractPathInput(cwd: string, rawPath: string): string | undefined {
  try {
    validatePrisma8ContractPath(cwd, rawPath);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function validateContractPathOrThrow(cwd: string, rawPath: string): string {
  try {
    return validatePrisma8ContractPath(cwd, rawPath);
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }
}

function validateSqliteDbPathInput(cwd: string, rawPath: string): string | undefined {
  if (rawPath === ":memory:") {
    return undefined;
  }

  return validateRelativePathInput(cwd, rawPath, "SQLite database path");
}

function validateSqliteDbPathOrThrow(cwd: string, rawPath: string): string {
  if (rawPath === ":memory:") {
    return ":memory:";
  }

  return validateRelativePathOrThrow(cwd, rawPath, "SQLite database path");
}

function validateEnvVarOrThrow(raw: string): string {
  try {
    return validateEnvVarName(raw);
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }
}

function planMemoryInitOrThrow(options: MemoryInitOptions, project: ProjectContext) {
  try {
    return planMemoryInit(options, project);
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }
}

function formatCheckTag(status: "pass" | "warn" | "fail"): string {
  if (status === "pass") {
    return "[pass]";
  }

  if (status === "warn") {
    return "[warn]";
  }

  return "[fail]";
}

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const delegateMocks = vi.hoisted(() => ({
  runDrizzleSchemaCli: vi.fn(),
  runPrismaSchemaCli: vi.fn(),
}));

const pkgMocks = vi.hoisted(() => ({
  installPackages: vi.fn(),
}));

vi.mock("../src/domains/memory/delegate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/domains/memory/delegate")>()),
  ...delegateMocks,
}));

vi.mock("../src/core/pkg-manager", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/pkg-manager")>()),
  ...pkgMocks,
}));

import {
  CliUsageError,
  buildDrizzleSchemaCliArgs,
  buildPrismaSchemaCliArgs,
  checkMemorySetup,
  detectDrizzleSchemaPath,
  detectPrismaContractPath,
  detectPrismaMajorVersion,
  detectPrismaSchemaPath,
  detectProjectContext,
  detectRecommendedMemoryBackend,
  initMemory,
  normalizeProjectRelativePath,
  planMemoryInit,
  renderMemoryHelperFile,
  resolvePackageCliEntry,
  runCli,
  supportsUnflaggedNodeSqlite,
  validateEnvVarName,
  validatePrisma8ContractPath,
  type PromptAdapter,
} from "../src";

function makeTempProject(manifest?: Record<string, unknown>): string {
  const cwd = mkdtempSync(join(tmpdir(), "anvia-memory-cli-"));

  if (manifest !== undefined) {
    writeFileSync(join(cwd, "package.json"), JSON.stringify(manifest, null, 2));
  }

  return cwd;
}

function createTestPrompts(overrides: Partial<PromptAdapter> = {}): PromptAdapter {
  return {
    intro: vi.fn(),
    outro: vi.fn(),
    cancel: vi.fn(),
    note: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    select: vi.fn(async (options) => options.options[0]!.value),
    multiselect: vi.fn(async (options) => options.initialValues ?? []),
    confirm: vi.fn(async () => true),
    text: vi.fn(async (options) => options.defaultValue ?? ""),
    ...overrides,
  };
}

function captureRun(
  args: string[],
  options: { cwd?: string; interactive?: boolean; prompts?: PromptAdapter } = {},
) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  let exitCode = 0;
  const prompts = options.prompts ?? createTestPrompts();

  return runCli(args, {
    interactive: false,
    ...options,
    prompts,
    writeStdout: (line) => stdout.push(line),
    writeStderr: (line) => stderr.push(line),
    setExitCode: (code) => {
      exitCode = code;
    },
  }).then(() => ({
    stdout: stdout.join("\n"),
    stderr: stderr.join("\n"),
    exitCode,
    prompts,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("memory detection, validation, delegation, and templates", () => {
  it("recommends backend, Prisma version, and contract/schema paths from config files", () => {
    const cwd = makeTempProject({
      dependencies: { "drizzle-orm": "^0.45.4" },
    });

    try {
      writeFileSync(
        join(cwd, "drizzle.config.ts"),
        'export default { schema: "./src/database/schema.ts" };\n',
      );
      expect(detectRecommendedMemoryBackend(detectProjectContext(cwd))).toBe("drizzle");
      expect(detectDrizzleSchemaPath(cwd)).toBe("./src/database/schema.ts");

      writeFileSync(
        join(cwd, "package.json"),
        JSON.stringify({ dependencies: { "@prisma/orm-postgres": "8.0.0-rc.20" } }),
      );
      writeFileSync(
        join(cwd, "prisma.config.ts"),
        'export default { schema: "db/schema.prisma", contract: "src/prisma/contract.prisma" };\n',
      );
      const prismaProject = detectProjectContext(cwd);
      expect(detectRecommendedMemoryBackend(prismaProject)).toBe("prisma");
      expect(detectPrismaMajorVersion(prismaProject)).toBe("8");
      expect(detectPrismaSchemaPath(cwd)).toBe("db/schema.prisma");
      expect(detectPrismaContractPath(cwd)).toBe("src/prisma/contract.prisma");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("validates relative paths, Prisma 8 .prisma contracts, and env var names strictly", () => {
    const cwd = makeTempProject();

    try {
      expect(normalizeProjectRelativePath(cwd, "./src/anvia/memory.ts", "Output path")).toBe(
        "src/anvia/memory.ts",
      );
      expect(() => normalizeProjectRelativePath(cwd, "../escape.ts", "Output path")).toThrow(
        /inside the project/,
      );
      expect(() => normalizeProjectRelativePath(cwd, "", "Output path")).toThrow(/non-empty/);
      expect(() => normalizeProjectRelativePath(cwd, "/etc/passwd", "Output path")).toThrow(
        /relative path/,
      );

      expect(validatePrisma8ContractPath(cwd, "src/prisma/contract.prisma")).toBe(
        "src/prisma/contract.prisma",
      );
      expect(() => validatePrisma8ContractPath(cwd, "prisma/contract.psl")).toThrow(
        /must end with "\.prisma"/,
      );

      expect(validateEnvVarName("CUSTOM_PG_URL")).toBe("CUSTOM_PG_URL");
      expect(() => validateEnvVarName("bad-name")).toThrow(/Invalid environment variable/);

      expect(supportsUnflaggedNodeSqlite("22.5.0")).toBe(false);
      expect(supportsUnflaggedNodeSqlite("22.12.0")).toBe(false);
      expect(supportsUnflaggedNodeSqlite("22.13.0")).toBe(true);
      expect(supportsUnflaggedNodeSqlite("23.3.0")).toBe(false);
      expect(supportsUnflaggedNodeSqlite("23.4.0")).toBe(true);
      expect(supportsUnflaggedNodeSqlite("24.0.0")).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("resolves hoisted and symlinked delegated package CLIs to their realpath", () => {
    const root = makeTempProject();

    try {
      const realPkgDir = join(root, ".store", "memory-drizzle", "dist");
      mkdirSync(realPkgDir, { recursive: true });
      const realCli = join(realPkgDir, "cli.js");
      writeFileSync(realCli, "export {};\n");

      const hoistedScope = join(root, "node_modules", "@anvia");
      mkdirSync(hoistedScope, { recursive: true });
      symlinkSync(
        join(root, ".store", "memory-drizzle"),
        join(hoistedScope, "memory-drizzle"),
        process.platform === "win32" ? "junction" : "dir",
      );

      const nestedApp = join(root, "apps", "web");
      mkdirSync(nestedApp, { recursive: true });

      const resolved = resolvePackageCliEntry(nestedApp, "@anvia/memory-drizzle", "dist/cli.js");
      expect(resolved).toBe(realpathSync(realCli));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("renders strict-TS-safe backend helpers and builds accurate delegated CLI arguments", () => {
    expect(renderMemoryHelperFile({ backend: "sqlite", typescript: true })).toContain(
      "SqliteMemoryClient",
    );
    expect(
      renderMemoryHelperFile({ backend: "postgres", typescript: true, envVar: "PG_URL" }),
    ).toContain("connectionString: string | undefined = process.env.PG_URL");
    expect(renderMemoryHelperFile({ backend: "drizzle", typescript: false })).toContain(
      "DrizzleMemoryStore",
    );

    const prisma7 = renderMemoryHelperFile({
      backend: "prisma",
      typescript: true,
      prismaVersion: "7",
    });
    expect(prisma7).toContain('NonNullable<PrismaMemoryStoreOptions["client"]>');

    const prisma8 = renderMemoryHelperFile({
      backend: "prisma",
      typescript: true,
      prismaVersion: "8",
    });
    expect(prisma8).toContain("@anvia/memory-prisma/v8");
    expect(prisma8).toContain('NonNullable<PrismaMemoryStoreOptions["client"]>');

    expect(
      buildDrizzleSchemaCliArgs({
        cwd: "/tmp/app",
        schemaPath: "src/db/schema.ts",
        placement: "append",
        force: true,
      }),
    ).toEqual(["init", "--write", "--schema", "src/db/schema.ts", "--append-to-schema", "--force"]);

    expect(
      buildPrismaSchemaCliArgs({
        cwd: "/tmp/app",
        prismaVersion: "8",
        contractPath: "src/prisma/contract.prisma",
        placement: "append",
      }),
    ).toEqual([
      "init",
      "--prisma-version",
      "8",
      "--write",
      "--contract",
      "src/prisma/contract.prisma",
      "--append-to-contract",
    ]);
  });
});

describe("planMemoryInit, initMemory, and checkMemorySetup", () => {
  it("plans and executes sqlite setup with .gitignore marker block and respects :memory:", async () => {
    const cwd = makeTempProject({
      dependencies: { "@anvia/core": "^0.5.0", "@anvia/memory-sqlite": "^1.0.0" },
      devDependencies: { typescript: "^5.9.0" },
    });
    mkdirSync(join(cwd, "src"), { recursive: true });

    try {
      const dryRun = await initMemory({
        cwd,
        backend: "sqlite",
        dbPath: "data/sessions.sqlite",
        dryRun: true,
      });
      expect(dryRun.result).toBeUndefined();
      expect(existsSync(join(cwd, "src", "anvia", "memory.ts"))).toBe(false);

      const applied = await initMemory({
        cwd,
        backend: "sqlite",
        dbPath: "data/sessions.sqlite",
      });
      expect(applied.result?.created).toContain(join(cwd, "src", "anvia", "memory.ts"));
      expect(readFileSync(join(cwd, "src", "anvia", "memory.ts"), "utf8")).toContain(
        '"data/sessions.sqlite"',
      );
      expect(readFileSync(join(cwd, ".gitignore"), "utf8")).toContain("data/sessions.sqlite-wal");

      const inMemoryPlan = planMemoryInit({ cwd, backend: "sqlite", dbPath: ":memory:" });
      expect(inMemoryPlan.plan.items.some((item) => item.path?.endsWith(".gitignore"))).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("scaffolds postgres helper and patches .env.example cleanly", async () => {
    const cwd = makeTempProject({
      dependencies: { "@anvia/core": "^0.5.0", "@anvia/memory-postgres": "^1.0.0" },
      devDependencies: { typescript: "^5.9.0" },
    });
    writeFileSync(join(cwd, ".env.example"), "OPENAI_API_KEY=sk-test\n");

    try {
      await initMemory({
        cwd,
        backend: "postgres",
        envVar: "ANVIA_DATABASE_URL",
      });

      const envDoc = readFileSync(join(cwd, ".env.example"), "utf8");
      expect(envDoc).toContain("OPENAI_API_KEY=sk-test");
      expect(envDoc).toContain("ANVIA_DATABASE_URL=postgresql://");
      expect(readFileSync(join(cwd, "anvia", "memory.ts"), "utf8")).toContain(
        "process.env.ANVIA_DATABASE_URL",
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("is idempotent on re-running Drizzle init without --force and delegates when forced or missing", async () => {
    const cwd = makeTempProject({
      dependencies: {
        "@anvia/core": "^0.5.0",
        "@anvia/memory-drizzle": "^1.2.1",
        "drizzle-orm": "^0.45.4",
      },
      devDependencies: { typescript: "^5.9.0" },
    });
    mkdirSync(join(cwd, "src", "db"), { recursive: true });
    writeFileSync(join(cwd, "src", "db", "schema.ts"), "export const users = {};\n");

    try {
      await initMemory({
        cwd,
        backend: "drizzle",
        schemaPath: "src/db/schema.ts",
        placement: "separate",
        quiet: true,
      });
      expect(delegateMocks.runDrizzleSchemaCli).toHaveBeenCalledTimes(1);

      writeFileSync(
        join(cwd, "src", "db", "anvia-memory.ts"),
        "// Generated by @anvia/memory-drizzle\nexport const agentMemorySessions = {};\n",
      );
      delegateMocks.runDrizzleSchemaCli.mockClear();

      const rerun = await initMemory({
        cwd,
        backend: "drizzle",
        schemaPath: "src/db/schema.ts",
        placement: "separate",
      });
      expect(delegateMocks.runDrizzleSchemaCli).not.toHaveBeenCalled();
      expect(rerun.plan.hasChanges).toBe(false);

      await initMemory({
        cwd,
        backend: "drizzle",
        schemaPath: "src/db/schema.ts",
        placement: "separate",
        force: true,
      });
      expect(delegateMocks.runDrizzleSchemaCli).toHaveBeenCalledTimes(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("enforces Prisma 8 contract file existence rules for create vs append", async () => {
    const cwd = makeTempProject({
      dependencies: {
        "@anvia/core": "^0.5.0",
        "@anvia/memory-prisma": "^1.4.1",
        "@prisma/orm-postgres": "8.0.0-rc.20",
      },
      devDependencies: { typescript: "^5.9.0" },
    });
    mkdirSync(join(cwd, "src", "prisma"), { recursive: true });

    try {
      expect(() =>
        planMemoryInit({
          cwd,
          backend: "prisma",
          prismaVersion: "8",
          contractPath: "src/prisma/contract.prisma",
          placement: "append",
        }),
      ).toThrow(/contract not found/);

      await initMemory({
        cwd,
        backend: "prisma",
        prismaVersion: "8",
        contractPath: "src/prisma/contract.prisma",
        placement: "separate",
      });
      expect(delegateMocks.runPrismaSchemaCli).toHaveBeenCalledWith({
        cwd,
        prismaVersion: "8",
        contractPath: "src/prisma/contract.prisma",
        placement: "separate",
        force: false,
        quiet: false,
      });

      writeFileSync(join(cwd, "src", "prisma", "contract.prisma"), "model User {}\n");
      expect(() =>
        planMemoryInit({
          cwd,
          backend: "prisma",
          prismaVersion: "8",
          contractPath: "src/prisma/contract.prisma",
          placement: "separate",
        }),
      ).toThrow(/already exists.*--append/);

      delegateMocks.runPrismaSchemaCli.mockClear();
      await initMemory({
        cwd,
        backend: "prisma",
        prismaVersion: "8",
        contractPath: "src/prisma/contract.prisma",
        placement: "append",
      });
      expect(delegateMocks.runPrismaSchemaCli).toHaveBeenCalledWith({
        cwd,
        prismaVersion: "8",
        contractPath: "src/prisma/contract.prisma",
        placement: "append",
        force: false,
        quiet: false,
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("checks appended Drizzle/Prisma 7 markers, Prisma 8 contract content, and non-empty .env values", () => {
    const cwd = makeTempProject({
      dependencies: {
        "@anvia/core": "^0.5.0",
        "@anvia/memory-postgres": "^1.0.0",
        "@anvia/memory-drizzle": "^1.2.1",
        "drizzle-orm": "^0.45.4",
        "@anvia/memory-prisma": "^1.4.1",
        "@prisma/client": "^7.10.0",
        "@prisma/orm-postgres": "8.0.0-rc.20",
      },
    });
    writeFileSync(join(cwd, ".env"), "DATABASE_URL=\n");
    mkdirSync(join(cwd, "src", "db"), { recursive: true });
    writeFileSync(
      join(cwd, "src", "db", "schema.ts"),
      "export const users = {};\n// BEGIN ANVIA MEMORY DRIZZLE SCHEMA\nexport const agentMemorySessions = {};\n",
    );
    mkdirSync(join(cwd, "prisma"), { recursive: true });
    writeFileSync(
      join(cwd, "prisma", "schema.prisma"),
      "model User {}\n// BEGIN ANVIA MEMORY PRISMA MODELS\nmodel AgentMemorySession {}\n",
    );
    mkdirSync(join(cwd, "src", "prisma"), { recursive: true });
    writeFileSync(join(cwd, "src", "prisma", "contract.prisma"), "model User {}\n");

    try {
      const pgReport = checkMemorySetup({ cwd, backend: "postgres" });
      expect(pgReport.checks.find((check) => check.id === "postgres-env")?.status).toBe("warn");

      const drizzleReport = checkMemorySetup({ cwd, backend: "drizzle" });
      expect(drizzleReport.checks.find((check) => check.id === "drizzle-schema")?.status).toBe(
        "pass",
      );

      const prisma7Report = checkMemorySetup({
        cwd,
        backend: "prisma",
        prismaVersion: "7",
        schemaPath: "prisma/schema.prisma",
      });
      expect(prisma7Report.checks.find((check) => check.id === "prisma-schema")?.status).toBe(
        "pass",
      );

      const prisma8MissingModels = checkMemorySetup({
        cwd,
        backend: "prisma",
        prismaVersion: "8",
        contractPath: "src/prisma/contract.prisma",
      });
      expect(
        prisma8MissingModels.checks.find((check) => check.id === "prisma-schema")?.status,
      ).toBe("warn");

      writeFileSync(
        join(cwd, "src", "prisma", "contract.prisma"),
        "model User {}\n// BEGIN ANVIA MEMORY PRISMA 8 MODELS\nmodel AgentMemorySession {}\n",
      );
      const prisma8WithModels = checkMemorySetup({
        cwd,
        backend: "prisma",
        prismaVersion: "8",
        contractPath: "src/prisma/contract.prisma",
      });
      expect(prisma8WithModels.checks.find((check) => check.id === "prisma-schema")?.status).toBe(
        "pass",
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("anvia memory CLI commands", () => {
  it("lists memory backends as JSON with installed and recommended flags", async () => {
    const cwd = makeTempProject({
      dependencies: { "@anvia/memory-postgres": "^1.0.0", pg: "^8.14.0" },
    });

    try {
      const result = await captureRun(["memory", "list", "--cwd", cwd, "--json"]);
      const parsed = JSON.parse(result.stdout) as {
        backends: Array<{ name: string; installed: boolean; recommended: boolean }>;
      };
      const postgres = parsed.backends.find((entry) => entry.name === "postgres");
      expect(postgres?.installed).toBe(true);
      expect(postgres?.recommended).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("runs interactive wizard (normalizing whitespace input and supporting decline), --dry-run, and check exitCode", async () => {
    const cwd = makeTempProject({
      packageManager: "pnpm@10.0.0",
      dependencies: {},
      devDependencies: { typescript: "^5.9.0" },
    });
    mkdirSync(join(cwd, "src"), { recursive: true });

    try {
      const declinePrompts = createTestPrompts({
        select: vi.fn(async () => "sqlite") as unknown as PromptAdapter["select"],
        text: vi.fn().mockResolvedValueOnce("   ").mockResolvedValueOnce("   "),
        confirm: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false),
      });
      await captureRun(["memory", "init", "--cwd", cwd], {
        interactive: true,
        prompts: declinePrompts,
      });
      expect(existsSync(join(cwd, "src", "anvia", "memory.ts"))).toBe(false);

      const acceptPrompts = createTestPrompts({
        select: vi.fn(async () => "sqlite") as unknown as PromptAdapter["select"],
        text: vi.fn().mockResolvedValueOnce("   ").mockResolvedValueOnce("src/anvia/memory.ts"),
        confirm: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true),
      });
      await captureRun(["memory", "init", "--cwd", cwd], {
        interactive: true,
        prompts: acceptPrompts,
      });
      expect(pkgMocks.installPackages).toHaveBeenCalledWith(
        cwd,
        "pnpm",
        ["@anvia/core", "@anvia/memory-sqlite"],
        { quiet: false },
      );
      expect(readFileSync(join(cwd, "src", "anvia", "memory.ts"), "utf8")).toContain(
        '"data/anvia-memory.sqlite"',
      );

      const dryRunOut = await captureRun([
        "memory",
        "init",
        "postgres",
        "--cwd",
        cwd,
        "--output",
        "src/anvia/pg-memory.ts",
        "--no-install",
        "--dry-run",
        "--json",
      ]);
      expect(JSON.parse(dryRunOut.stdout).mode).toBe("preview");
      expect(existsSync(join(cwd, "src", "anvia", "pg-memory.ts"))).toBe(false);

      const checkOut = await captureRun(["memory", "check", "postgres", "--cwd", cwd, "--json"]);
      const checkJson = JSON.parse(checkOut.stdout) as { ok: boolean; backends: string[] };
      expect(checkJson.ok).toBe(false);
      expect(checkOut.exitCode).toBe(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it.each([
    [["memory", "init", "redis"], 'Unknown memory backend "redis"'],
    [["memory", "init", "sqlite", "postgres"], "Choose at most one backend"],
    [["memory", "init", "sqlite", "--prisma-version", "8"], "--prisma-version is only supported"],
    [["memory", "init", "postgres", "--db-path", "a.sqlite"], "--db-path is only supported"],
    [["memory", "init", "prisma", "--prisma-version", "9"], "--prisma-version must be `7` or `8`"],
    [
      ["memory", "init", "prisma", "--prisma-version", "8", "--schema", "prisma/schema.prisma"],
      "Prisma 8 uses --contract",
    ],
    [
      [
        "memory",
        "init",
        "prisma",
        "--prisma-version",
        "7",
        "--contract",
        "src/prisma/contract.prisma",
      ],
      "--contract requires --prisma-version 8",
    ],
    [
      ["memory", "init", "prisma", "--prisma-version", "8", "--contract", "prisma/contract.psl"],
      'must end with ".prisma"',
    ],
    [["memory", "init", "sqlite", "--output", "../escape.ts"], "must resolve inside the project"],
    [["memory", "init", "postgres", "--env-var", "not-valid"], "Invalid environment variable"],
    [["memory", "list", "extra"], "does not accept positional arguments"],
  ] as const)("rejects invalid memory CLI arguments: %j", async (args, expectedMessage) => {
    await expect(captureRun([...args])).rejects.toThrow(CliUsageError);
    await expect(captureRun([...args])).rejects.toThrow(expectedMessage);
  });
});

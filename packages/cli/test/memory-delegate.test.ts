import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { runDrizzleSchemaCli, runPrismaSchemaCli } from "../src";

const workspacePackagesDir = join(import.meta.dirname, "../..");
const drizzlePkgDir = join(workspacePackagesDir, "memory-drizzle");
const prismaPkgDir = join(workspacePackagesDir, "memory-prisma");
const hasBuiltDelegatedClis =
  existsSync(join(drizzlePkgDir, "dist", "cli.js")) &&
  existsSync(join(prismaPkgDir, "dist", "cli.js"));

describe.runIf(hasBuiltDelegatedClis)(
  "real delegated memory schema CLIs via symlinked node_modules",
  () => {
    it("generates real Drizzle memory schema through a pnpm-style symlink", () => {
      const cwd = mkdtempSync(join(tmpdir(), "anvia-delegate-drizzle-"));

      try {
        mkdirSync(join(cwd, "node_modules", "@anvia"), { recursive: true });
        symlinkSync(
          drizzlePkgDir,
          join(cwd, "node_modules", "@anvia", "memory-drizzle"),
          process.platform === "win32" ? "junction" : "dir",
        );
        mkdirSync(join(cwd, "src", "db"), { recursive: true });
        writeFileSync(join(cwd, "src", "db", "schema.ts"), "export const users = {};\n");

        runDrizzleSchemaCli({
          cwd,
          schemaPath: "src/db/schema.ts",
          placement: "separate",
          quiet: true,
        });

        const generated = join(cwd, "src", "db", "anvia-memory.ts");
        expect(existsSync(generated)).toBe(true);
        expect(readFileSync(generated, "utf8")).toContain("@anvia/memory-drizzle");
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    });

    it("generates real Prisma 7 and Prisma 8 schemas through a pnpm-style symlink", () => {
      const cwd = mkdtempSync(join(tmpdir(), "anvia-delegate-prisma-"));

      try {
        mkdirSync(join(cwd, "node_modules", "@anvia"), { recursive: true });
        symlinkSync(
          prismaPkgDir,
          join(cwd, "node_modules", "@anvia", "memory-prisma"),
          process.platform === "win32" ? "junction" : "dir",
        );
        mkdirSync(join(cwd, "prisma"), { recursive: true });
        writeFileSync(
          join(cwd, "prisma", "schema.prisma"),
          'datasource db {\n  provider = "postgresql"\n}\n',
        );

        runPrismaSchemaCli({
          cwd,
          prismaVersion: "7",
          schemaPath: "prisma/schema.prisma",
          placement: "separate",
          quiet: true,
        });
        expect(
          readFileSync(join(cwd, "prisma", "models", "anvia-memory.prisma"), "utf8"),
        ).toContain("@anvia/memory-prisma");

        runPrismaSchemaCli({
          cwd,
          prismaVersion: "8",
          contractPath: "src/prisma/contract.prisma",
          placement: "separate",
          quiet: true,
        });
        expect(readFileSync(join(cwd, "src", "prisma", "contract.prisma"), "utf8")).toContain(
          "AgentMemorySession",
        );
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    });
  },
);

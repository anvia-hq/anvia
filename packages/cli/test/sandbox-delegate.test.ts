import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { runSandboxCreateImageCli } from "../src";

const sandboxPkgDir = join(import.meta.dirname, "../../tool-sandbox");
const hasBuiltSandboxCli = existsSync(join(sandboxPkgDir, "dist", "cli.js"));

describe.runIf(hasBuiltSandboxCli)(
  "real delegated @anvia/sandbox create-image CLI via symlink",
  () => {
    it("runs create-image --dry-run through a pnpm-style symlinked node_modules entry", () => {
      const cwd = mkdtempSync(join(tmpdir(), "anvia-delegate-sandbox-"));

      try {
        mkdirSync(join(cwd, "node_modules", "@anvia"), { recursive: true });
        symlinkSync(
          sandboxPkgDir,
          join(cwd, "node_modules", "@anvia", "sandbox"),
          process.platform === "win32" ? "junction" : "dir",
        );

        const outcome = runSandboxCreateImageCli({
          cwd,
          args: ["--name", "reports", "--runtime", "node", "--no-build", "--dry-run"],
          quiet: true,
        });

        expect(outcome.exitCode).toBe(0);
        expect(outcome.stdout).toContain("Dockerfile");
        expect(outcome.stdout).toContain("anvia-sandbox.json");
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    });
  },
);

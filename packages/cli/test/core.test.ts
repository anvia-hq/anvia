import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  createPlainPrompts,
  detectPackageManager,
  detectProjectContext,
  evaluatePlan,
  executePlan,
  formatDisplayPath,
  loadTsConfig,
  packageExecCommand,
  packageInstallCommand,
  parseJsonc,
  renderPlanResult,
} from "../src";

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("JSONC and tsconfig resolution", () => {
  it("parses comments, trailing commas, escaped quotes, and escaped backslashes", () => {
    const raw = `{
      // line comment
      "url": "https://example.com/*not-a-comment*/",
      "escaped": "quote \\" // still inside string \\\\",
      /* block
         comment */
      "items": [1, 2,],
    }`;

    expect(parseJsonc<{ url: string; escaped: string; items: number[] }>(raw)).toEqual({
      url: "https://example.com/*not-a-comment*/",
      escaped: 'quote " // still inside string \\',
      items: [1, 2],
    });
  });

  it("handles array extends, cross-directory baseUrl, directory collisions, and null tsconfig", () => {
    const cwd = makeTempDir("anvia-tsconfig-");

    try {
      mkdirSync(join(cwd, "configs"), { recursive: true });
      mkdirSync(join(cwd, "base"), { recursive: true });
      writeFileSync(
        join(cwd, "base.json"),
        `{
          "compilerOptions": {
            "baseUrl": "./src",
            "paths": { "@/*": ["./*"], },
          },
        }\n`,
      );
      writeFileSync(
        join(cwd, "configs", "strict.json"),
        `{ "compilerOptions": { "strict": true } }\n`,
      );
      writeFileSync(
        join(cwd, "tsconfig.json"),
        `{
          "extends": ["./base", "./configs/strict"],
          "compilerOptions": {
            "paths": { "@ui/*": ["./ui/*"], },
          },
        }\n`,
      );

      const resolved = loadTsConfig(cwd);
      expect(resolved?.baseUrl).toBe(join(cwd, "src"));
      expect(resolved?.paths).toEqual({
        "@/*": ["./*"],
        "@ui/*": ["./ui/*"],
      });

      writeFileSync(join(cwd, "tsconfig.json"), "null\n");
      expect(loadTsConfig(cwd)).toBeUndefined();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("detectProjectContext and detectPackageManager", () => {
  it("detects package manager standalone, walks up lockfiles, and survives null package.json", () => {
    const cwd = makeTempDir("anvia-context-");

    try {
      writeFileSync(join(cwd, "yarn.lock"), "");
      const nested = join(cwd, "apps", "web");
      mkdirSync(nested, { recursive: true });
      writeFileSync(
        join(nested, "package.json"),
        JSON.stringify({
          name: "demo-app",
          packageManager: "bun@1.2.0",
          dependencies: {
            vite: "^6.0.0",
            "@anvia/core": "^0.5.0",
            "@anvia/react": "^0.5.0",
          },
          devDependencies: {
            typescript: "^5.9.0",
          },
        }),
      );

      expect(detectPackageManager(nested)).toBe("bun");

      const context = detectProjectContext(nested);
      expect(context.packageName).toBe("demo-app");
      expect(context.packageManager).toBe("bun");
      expect(context.framework).toBe("vite");
      expect(context.hasTypeScript).toBe(true);
      expect(context.installedAnviaPackages).toEqual(["@anvia/core", "@anvia/react"]);

      writeFileSync(join(nested, "package.json"), "null\n");
      expect(detectPackageManager(nested)).toBe("yarn");
      expect(detectProjectContext(nested).hasPackageJson).toBe(false);

      const emptyDir = makeTempDir("anvia-context-fallback-");
      const previousAgent = process.env.npm_config_user_agent;
      delete process.env.npm_config_user_agent;

      try {
        expect(detectPackageManager(emptyDir)).toBe("bun");
      } finally {
        if (previousAgent === undefined) {
          delete process.env.npm_config_user_agent;
        } else {
          process.env.npm_config_user_agent = previousAgent;
        }

        rmSync(emptyDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("package manager command builders", () => {
  it("builds install and exec invocations for every supported package manager", () => {
    expect(packageInstallCommand("pnpm", ["@anvia/core"])).toEqual({
      command: "pnpm",
      args: ["add", "@anvia/core"],
    });
    expect(packageInstallCommand("npm", ["@anvia/cli"], { dev: true })).toEqual({
      command: "npm",
      args: ["install", "--save-dev", "@anvia/cli"],
    });
    expect(packageInstallCommand("yarn", ["@anvia/cli"], { dev: true })).toEqual({
      command: "yarn",
      args: ["add", "--dev", "@anvia/cli"],
    });
    expect(packageInstallCommand("bun", ["@anvia/cli"], { dev: true })).toEqual({
      command: "bun",
      args: ["add", "-d", "@anvia/cli"],
    });
    expect(packageExecCommand("pnpm", "shadcn", ["init"])).toEqual({
      command: "pnpm",
      args: ["dlx", "shadcn", "init"],
    });
    expect(packageExecCommand("npm", "shadcn", ["init"])).toEqual({
      command: "npx",
      args: ["shadcn", "init"],
    });
  });
});

describe("action plan engine and output rendering", () => {
  it("deduplicates normalized paths, preserves modes, replaces markers idempotently, and renders tasks", async () => {
    const cwd = makeTempDir("anvia-plan-");

    try {
      const scriptPath = join(cwd, "scripts", "check.sh");
      const duplicateScriptPath = join(cwd, ".", "scripts", "check.sh");
      const keptPath = join(cwd, "kept.txt");
      const docPath = join(cwd, "AGENTS.md");
      const emptyDocPath = join(cwd, "EMPTY.md");
      writeFileSync(keptPath, "local edit\n");
      writeFileSync(docPath, "# Team Notes\n\nKeep me.\n");
      writeFileSync(emptyDocPath, "   \n");

      let ranTask = false;
      const plan = evaluatePlan([
        { kind: "write-file", path: scriptPath, content: "#!/bin/sh\necho ok\n", mode: 0o755 },
        { kind: "write-file", path: duplicateScriptPath, content: "duplicate ignored\n" },
        { kind: "write-file", path: keptPath, content: "upstream\n", overwrite: false },
        {
          kind: "patch-marked-section",
          path: docPath,
          startMarker: "<!-- start -->",
          endMarker: "<!-- end -->",
          section: "<!-- start -->\nv1\n<!-- end -->",
        },
        {
          kind: "patch-marked-section",
          path: emptyDocPath,
          startMarker: "<!-- start -->",
          endMarker: "<!-- end -->",
          section: "<!-- start -->\nfresh\n<!-- end -->",
        },
        {
          kind: "run-task",
          description: "verify setup",
          run: () => {
            ranTask = true;
          },
        },
      ]);

      expect(plan.hasChanges).toBe(true);
      expect(plan.changeCount).toBe(4);
      expect(plan.skippedCount).toBe(1);
      expect(existsSync(scriptPath)).toBe(false);

      const result = await executePlan(plan, { cwd, packageManager: "pnpm" });
      expect(ranTask).toBe(true);
      expect(result.created).toEqual([scriptPath]);
      expect(result.updated).toEqual([docPath, emptyDocPath]);
      expect(result.skipped).toEqual([keptPath]);
      expect(result.ran).toEqual(["verify setup"]);
      expect(readFileSync(emptyDocPath, "utf8")).toBe("<!-- start -->\nfresh\n<!-- end -->\n");

      const replacedPlan = evaluatePlan([
        {
          kind: "patch-marked-section",
          path: docPath,
          startMarker: "<!-- start -->",
          endMarker: "<!-- end -->",
          section: "<!-- start -->\nv2\n<!-- end -->",
        },
      ]);
      await executePlan(replacedPlan, { cwd, packageManager: "pnpm" });
      expect(readFileSync(docPath, "utf8")).toContain("Keep me.");
      expect(readFileSync(docPath, "utf8")).toContain("<!-- start -->\nv2\n<!-- end -->");
      expect(readFileSync(docPath, "utf8")).not.toContain("v1");

      const unchangedPlan = evaluatePlan([
        {
          kind: "patch-marked-section",
          path: docPath,
          startMarker: "<!-- start -->",
          endMarker: "<!-- end -->",
          section: "<!-- start -->\nv2\n<!-- end -->",
        },
      ]);
      expect(unchangedPlan.hasChanges).toBe(false);

      const stdout: string[] = [];
      const stderr: string[] = [];
      renderPlanResult(
        {
          cwd,
          interactive: false,
          json: false,
          prompts: createPlainPrompts(
            (line) => stdout.push(line),
            (line) => stderr.push(line),
          ),
          writeStdout: (line) => stdout.push(line),
          writeStderr: (line) => stderr.push(line),
          setExitCode: () => {},
        },
        { ...result, installed: ["@anvia/core"] },
        { cwd },
      );
      expect(stdout.join("\n")).toContain("* install @anvia/core");
      expect(stdout.join("\n")).toContain("* ran     verify setup");
      expect(formatDisplayPath(join(cwd, "..notes.md"), cwd)).toBe("..notes.md");

      if (process.platform !== "win32") {
        expect(statSync(scriptPath).mode & 0o111).not.toBe(0);
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it.each([
    ["orphan start marker", "# Notes\n<!-- start -->\nuser content\n"],
    ["orphan end marker", "# Notes\n<!-- end -->\nuser content\n"],
    ["reversed markers", "# Notes\n<!-- end -->\nuser content\n<!-- start -->\n"],
  ])("rejects %s instead of corrupting user content", (_label, content) => {
    const cwd = makeTempDir("anvia-marker-");

    try {
      const docPath = join(cwd, "AGENTS.md");
      writeFileSync(docPath, content);

      expect(() =>
        evaluatePlan([
          {
            kind: "patch-marked-section",
            path: docPath,
            startMarker: "<!-- start -->",
            endMarker: "<!-- end -->",
            section: "<!-- start -->\nupdated\n<!-- end -->",
          },
        ]),
      ).toThrow(/Malformed marker section/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

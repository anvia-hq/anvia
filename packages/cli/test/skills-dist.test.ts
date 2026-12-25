import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const distCli = join(import.meta.dirname, "../dist/cli.js");

function run(args: string[]) {
  return spawnSync(process.execPath, [distCli, ...args], { encoding: "utf8" });
}

function snapshot(root: string): Record<string, { content: string; mode: number; mtime: number }> {
  const files: Record<string, { content: string; mode: number; mtime: number }> = {};

  function visit(dir: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);

      if (entry.isDirectory()) {
        visit(path);
      } else {
        const stat = statSync(path);
        files[path] = {
          content: readFileSync(path, "utf8"),
          mode: stat.mode,
          mtime: stat.mtimeMs,
        };
      }
    }
  }

  visit(root);

  return files;
}

describe.runIf(existsSync(distCli))("built CLI contract", () => {
  it("lists bundled skills without cookbook demo skills and supports --json and --version", () => {
    const version = run(["--version"]);
    expect(version.status).toBe(0);
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);

    const listed = run(["skills", "list", "--json"]);
    expect(listed.status).toBe(0);
    const parsed = JSON.parse(listed.stdout) as { skills: Array<{ name: string }> };
    const names = parsed.skills.map((skill) => skill.name);
    expect(names).toContain("anvia-agent");
    expect(names).toContain("anvia-durable");
    expect(names).not.toContain("release-notes");
  });

  it("previews and applies skills updates with adapter auto-detection", () => {
    const cwd = mkdtempSync(join(tmpdir(), "anvia-cli-preview-"));

    try {
      const init = run([
        "skills",
        "init",
        "--cwd",
        cwd,
        "--dir",
        "knowledge",
        "--claude",
        "--cursor",
        "--codex",
      ]);
      expect(init.status).toBe(0);

      const canonical = join(cwd, "knowledge", "anvia-agent", "SKILL.md");
      const agents = join(cwd, "AGENTS.md");
      writeFileSync(canonical, "# local skill\n");
      writeFileSync(
        agents,
        "# project instructions\n<!-- anvia-skills:start -->\nstale\n<!-- anvia-skills:end -->\n",
      );

      const before = snapshot(cwd);
      const preview = run(["skills", "update", "--cwd", cwd, "--dir", "knowledge"]);
      expect(preview.status).toBe(0);
      expect(preview.stdout).toContain("--apply");
      expect(snapshot(cwd)).toEqual(before);

      const applied = run(["skills", "update", "--cwd", cwd, "--dir", "knowledge", "--apply"]);
      expect(applied.status).toBe(0);
      expect(readFileSync(canonical, "utf8")).not.toBe("# local skill\n");
      expect(readFileSync(agents, "utf8")).toContain("# project instructions");
      expect(readFileSync(agents, "utf8")).toContain("knowledge/anvia-agent/SKILL.md");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 20_000);

  it("previews and applies UI updates cleanly", () => {
    const cwd = mkdtempSync(join(tmpdir(), "anvia-cli-ui-"));

    try {
      writeFileSync(
        join(cwd, "components.json"),
        JSON.stringify({ aliases: { components: "@/components" } }),
      );
      writeFileSync(
        join(cwd, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
      );
      const directory = join(cwd, "src", "components", "anvia");
      mkdirSync(directory, { recursive: true });
      const path = join(directory, "markdown.tsx");
      writeFileSync(path, "// local component\n");

      const before = snapshot(cwd);
      const preview = run(["ui", "update", "markdown", "--cwd", cwd]);
      expect(preview.status).toBe(0);
      expect(preview.stdout).toContain("--apply");
      expect(snapshot(cwd)).toEqual(before);

      const applied = run(["ui", "update", "markdown", "--cwd", cwd, "--apply"]);
      expect(applied.status).toBe(0);
      expect(readFileSync(path, "utf8")).toBe(
        readFileSync(join(import.meta.dirname, "../registry/markdown.tsx"), "utf8"),
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("returns exit code 1 for unknown commands and options", () => {
    expect(run(["unknown"]).status).toBe(1);
    const invalid = run(["skills", "update", "--aply"]);
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain("--aply");
  });

  it("uses the bundled React and RSI versions independently of the CLI version", async () => {
    const { createRegistryItem } = await import(join(import.meta.dirname, "../dist/index.js"));
    const reactPkg = JSON.parse(
      readFileSync(join(import.meta.dirname, "../../react/package.json"), "utf8"),
    ) as { version: string };
    const rsiPkg = JSON.parse(
      readFileSync(join(import.meta.dirname, "../../rsi/package.json"), "utf8"),
    ) as { version: string; peerDependencies: { zod: string } };

    expect(createRegistryItem("chat").dependencies).toEqual([`@anvia/react@${reactPkg.version}`]);
    expect(createRegistryItem("rsi-feedback").dependencies).toEqual([
      `@anvia/rsi@${rsiPkg.version}`,
    ]);
    expect(createRegistryItem("rsi-console").dependencies).toEqual([
      `@anvia/rsi@${rsiPkg.version}`,
      `zod@${rsiPkg.peerDependencies.zod}`,
    ]);
  });
});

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

import {
  detectInstalledSkillTargets,
  initSkills,
  inspectInstalledSkills,
  normalizeSkillsDir,
  skillNames,
  updateSkills,
} from "../src";

const skillsDirectory = join(import.meta.dirname, "../../../skills");

function createProject(): string {
  return mkdtempSync(join(tmpdir(), "anvia-skills-"));
}

function skillPath(cwd: string, name: string, relativePath: string, dir = "skills"): string {
  return join(cwd, dir, name, relativePath);
}

function skillSource(name: string, relativePath: string): string {
  return readFileSync(join(skillsDirectory, name, relativePath), "utf8");
}

function expectExecutableScript(path: string): void {
  if (process.platform === "win32") return;

  expect(statSync(path).mode & 0o111).not.toBe(0);
}

describe("skillNames and normalizeSkillsDir", () => {
  it("discovers sorted skill directories while skipping plain files", () => {
    const dir = createProject();

    try {
      mkdirSync(join(dir, "zeta"));
      mkdirSync(join(dir, "alpha"));
      writeFileSync(join(dir, "README.md"), "# ignore\n");
      expect(skillNames({ skillsDirectory: dir })).toEqual(["alpha", "zeta"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("normalizes clean relative paths and rejects escaping, empty, or absolute paths", () => {
    const cwd = createProject();

    try {
      expect(normalizeSkillsDir(cwd)).toBe("skills");
      expect(normalizeSkillsDir(cwd, "./agent-skills/")).toBe("agent-skills");
      expect(() => normalizeSkillsDir(cwd, "")).toThrow(/non-empty/);
      expect(() => normalizeSkillsDir(cwd, ".")).toThrow(/subdirectory/);
      expect(() => normalizeSkillsDir(cwd, "../escape")).toThrow(/subdirectory/);
      expect(() => normalizeSkillsDir(cwd, "/tmp/escape")).toThrow(/relative path/);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("initSkills", () => {
  it("copies every skill with executable scripts and no folder README", async () => {
    const cwd = createProject();

    try {
      const bundled = skillNames({ skillsDirectory });
      const { result, report } = await initSkills({ cwd, skillsDirectory });
      expect(result.created.length).toBeGreaterThan(0);
      expect(bundled.length).toBeGreaterThan(0);
      expect(report.map((skill) => skill.name)).toEqual(bundled);
      expect(report.every((skill) => skill.installed && skill.complete)).toBe(true);
      expect(existsSync(skillPath(cwd, "anvia-agent", "SKILL.md"))).toBe(true);
      expectExecutableScript(skillPath(cwd, "anvia-agent", "scripts/check-agent.sh"));
      expectExecutableScript(skillPath(cwd, "anvia-durable", "scripts/check-durable.sh"));
      expect(existsSync(join(cwd, "skills", "README.md"))).toBe(false);
      expect(readFileSync(skillPath(cwd, "anvia-rag", "SKILL.md"), "utf8")).toBe(
        skillSource("anvia-rag", "SKILL.md"),
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("preserves previously installed skills in AGENTS.md during incremental init", async () => {
    const cwd = createProject();

    try {
      await initSkills({
        cwd,
        skills: ["anvia-agent"],
        targets: ["agents"],
        skillsDirectory,
      });
      await initSkills({
        cwd,
        skills: ["anvia-rag"],
        targets: ["agents"],
        skillsDirectory,
      });

      const doc = readFileSync(join(cwd, "AGENTS.md"), "utf8");
      expect(doc).toContain("skills/anvia-agent/SKILL.md");
      expect(doc).toContain("skills/anvia-rag/SKILL.md");
      expect(doc).not.toContain("skills/anvia-mcp/SKILL.md");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("is idempotent when nothing changed and skips modified files unless forced", async () => {
    const cwd = createProject();

    try {
      await initSkills({ cwd, skills: ["anvia-agent"], skillsDirectory });
      const second = await initSkills({ cwd, skills: ["anvia-agent"], skillsDirectory });
      expect(second.result.created).toEqual([]);
      expect(second.result.updated).toEqual([]);

      const targetFile = skillPath(cwd, "anvia-agent", "SKILL.md");
      writeFileSync(targetFile, "# locally edited\n");

      const blocked = await initSkills({ cwd, skills: ["anvia-agent"], skillsDirectory });
      expect(blocked.result.updated).toEqual([]);
      expect(blocked.result.skipped).toEqual([targetFile]);
      expect(readFileSync(targetFile, "utf8")).toBe("# locally edited\n");

      const forced = await initSkills({
        cwd,
        skills: ["anvia-agent"],
        force: true,
        skillsDirectory,
      });
      expect(forced.result.updated).toEqual([targetFile]);
      expect(readFileSync(targetFile, "utf8")).toBe(skillSource("anvia-agent", "SKILL.md"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("updateSkills and adapter targets", () => {
  it("reports three-state file status via inspectInstalledSkills", async () => {
    const cwd = createProject();

    try {
      await initSkills({ cwd, skills: ["anvia-evals"], skillsDirectory });
      writeFileSync(skillPath(cwd, "anvia-evals", "SKILL.md"), "# locally edited\n");
      rmSync(skillPath(cwd, "anvia-evals", "references/metrics.md"), { force: true });

      const report = inspectInstalledSkills({ cwd, skills: ["anvia-evals"], skillsDirectory });
      const evals = report[0];
      const statuses = new Map(evals?.files.map((file) => [file.relativePath, file.status]));
      expect(statuses.get("SKILL.md")).toBe("modified");
      expect(statuses.get("references/metrics.md")).toBe("missing");
      expect(statuses.get("references/judges.md")).toBe("up-to-date");
      expect(evals?.complete).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("ignores unrelated .cursor/rules and .claude/skills directories during target detection", async () => {
    const cwd = createProject();

    try {
      mkdirSync(join(cwd, ".cursor", "rules"), { recursive: true });
      writeFileSync(join(cwd, ".cursor", "rules", "my-custom-rule.mdc"), "# custom\n");
      mkdirSync(join(cwd, ".claude", "skills", "custom-skill"), { recursive: true });

      expect(detectInstalledSkillTargets(cwd, { skillsDirectory })).toEqual([]);

      await initSkills({ cwd, skills: ["anvia-agent"], skillsDirectory });
      await updateSkills({ cwd, apply: true, skillsDirectory });

      expect(existsSync(join(cwd, ".cursor", "rules", "anvia-agent.mdc"))).toBe(false);
      expect(existsSync(join(cwd, ".claude", "skills", "anvia-agent"))).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("never leaks uninstalled skills or drops installed skills during selective update", async () => {
    const cwd = createProject();

    try {
      const emptyPreview = await updateSkills({
        cwd,
        targets: ["claude", "cursor", "agents"],
        skillsDirectory,
      });
      expect(readdirSync(cwd)).toEqual([]);
      expect(emptyPreview.plan.hasChanges).toBe(false);

      await initSkills({
        cwd,
        dir: "knowledge",
        skills: ["anvia-agent", "anvia-rag"],
        targets: ["claude", "cursor", "agents"],
        skillsDirectory,
      });

      expect(detectInstalledSkillTargets(cwd, { skillsDirectory })).toEqual([
        "claude",
        "cursor",
        "agents",
      ]);

      const canonical = skillPath(cwd, "anvia-agent", "SKILL.md", "knowledge");
      const claude = join(cwd, ".claude", "skills", "anvia-agent", "SKILL.md");
      const cursor = join(cwd, ".cursor", "rules", "anvia-agent.mdc");
      const agents = join(cwd, "AGENTS.md");

      writeFileSync(canonical, "# local canonical\n");
      writeFileSync(claude, "# local claude\n");
      writeFileSync(
        agents,
        "# local instructions\n<!-- anvia-skills:start -->\nstale\n<!-- anvia-skills:end -->\n",
      );
      rmSync(cursor);

      const preview = await updateSkills({
        cwd,
        dir: "knowledge",
        skills: ["anvia-agent"],
        skillsDirectory,
      });
      const plannedPaths = preview.plan.items
        .filter((item) => item.status === "create" || item.status === "update")
        .map((item) => item.path)
        .sort();
      expect(plannedPaths).toEqual([canonical, claude, cursor, agents].sort());
      expect(existsSync(cursor)).toBe(false);

      const applied = await updateSkills({
        cwd,
        dir: "knowledge",
        skills: ["anvia-agent"],
        skillsDirectory,
        apply: true,
      });
      const written = [
        ...(applied.result?.created ?? []),
        ...(applied.result?.updated ?? []),
      ].sort();
      expect(written).toEqual([canonical, claude, cursor, agents].sort());
      expect(readFileSync(canonical, "utf8")).toBe(skillSource("anvia-agent", "SKILL.md"));
      expect(readFileSync(claude, "utf8")).toBe(skillSource("anvia-agent", "SKILL.md"));

      const updatedDoc = readFileSync(agents, "utf8");
      expect(updatedDoc).toContain("# local instructions");
      expect(updatedDoc).toContain("knowledge/anvia-agent/SKILL.md");
      expect(updatedDoc).toContain("knowledge/anvia-rag/SKILL.md");
      expect(updatedDoc).not.toContain("knowledge/anvia-mcp/SKILL.md");

      const fullUpdate = await updateSkills({
        cwd,
        dir: "knowledge",
        skillsDirectory,
        apply: true,
      });
      expect(fullUpdate.result?.created).toEqual([]);
      expect(existsSync(join(cwd, ".cursor", "rules", "anvia-mcp.mdc"))).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

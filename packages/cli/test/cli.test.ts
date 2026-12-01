import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const shadcnMocks = vi.hoisted(() => ({
  initUiProject: vi.fn(),
  addUiRegistryItem: vi.fn(),
}));

vi.mock("../src/domains/ui/shadcn", () => shadcnMocks);

import {
  CliCancelError,
  CliUsageError,
  cliPackageVersion,
  runCli,
  type PromptAdapter,
} from "../src";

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
    confirm: vi.fn(async () => false),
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
  const prompts = options.prompts ?? createTestPrompts();

  return runCli(args, {
    interactive: false,
    ...options,
    prompts,
    writeStdout: (line) => stdout.push(line),
    writeStderr: (line) => stderr.push(line),
  }).then(() => ({ stdout: stdout.join("\n"), stderr: stderr.join("\n"), prompts }));
}

function createUiProject(): string {
  const cwd = mkdtempSync(join(tmpdir(), "anvia-cli-ui-test-"));
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "ui-app", dependencies: { next: "^15.0.0" } }),
  );
  writeFileSync(
    join(cwd, "components.json"),
    JSON.stringify({ aliases: { components: "@/components" } }),
  );
  writeFileSync(
    join(cwd, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
  );
  mkdirSync(join(cwd, "src", "components", "anvia"), { recursive: true });

  return cwd;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("CLI router, help, global flags, and version", () => {
  it.for([[], ["--help"], ["-h"], ["--help", "--cwd", "."]])(
    "shows root help in non-interactive mode for %j",
    async (args) => {
      const { stdout } = await captureRun([...args]);
      expect(stdout).toContain("anvia v");
      expect(stdout).toContain("ui");
      expect(stdout).toContain("skills");
    },
  );

  it.for([["--version"], ["-v"]])("prints package version for %j", async (args) => {
    const { stdout } = await captureRun([...args]);
    expect(stdout).toBe(cliPackageVersion());
  });

  it.each(["ui", "skills"])("shows %s domain help", async (domain) => {
    const { stdout } = await captureRun([domain, "--help"]);
    expect(stdout).toContain(`anvia ${domain}`);
  });

  it("supports global flags before <domain>, between <domain> and <command>, and resolves relative --cwd", async () => {
    const parent = mkdtempSync(join(tmpdir(), "anvia-cli-global-"));
    const child = join(parent, "sub");
    mkdirSync(child, { recursive: true });
    writeFileSync(
      join(child, "package.json"),
      JSON.stringify({ name: "sub-app", dependencies: { vite: "^6.0.0" } }),
    );

    try {
      const beforeDomain = await captureRun(["--cwd", "./sub", "--json", "ui", "init"], {
        cwd: parent,
      });
      expect(JSON.parse(beforeDomain.stdout)).toEqual({
        status: "initialized",
        cwd: child,
        template: "vite",
      });
      expect(shadcnMocks.initUiProject).toHaveBeenCalledWith({
        cwd: child,
        template: "vite",
        force: false,
        quiet: true,
      });

      await captureRun(["ui", "--cwd=./sub", "add", "chat", "--json"], { cwd: parent });
      expect(shadcnMocks.addUiRegistryItem).toHaveBeenCalledWith("chat", {
        cwd: child,
        force: false,
        quiet: true,
      });
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it("launches the interactive root wizard when invoked with no arguments in a TTY", async () => {
    const select = vi.fn().mockResolvedValueOnce("ui").mockResolvedValueOnce("list");
    const prompts = createTestPrompts({ select: select as unknown as PromptAdapter["select"] });
    const { stdout } = await captureRun([], { interactive: true, prompts });

    expect(prompts.intro).toHaveBeenCalledTimes(1);
    expect(prompts.outro).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledTimes(2);
    expect(stdout).toContain("chat");
  });

  it("disables interactive prompts when --yes is passed in a TTY", async () => {
    const cwd = createUiProject();

    try {
      const markdownPath = join(cwd, "src", "components", "anvia", "markdown.tsx");
      writeFileSync(markdownPath, "// local edit\n");

      const prompts = createTestPrompts();
      await captureRun(["ui", "update", "markdown", "--cwd", cwd, "--yes"], {
        interactive: true,
        prompts,
      });

      expect(prompts.confirm).not.toHaveBeenCalled();
      expect(readFileSync(markdownPath, "utf8")).toBe("// local edit\n");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it.each([
    [["unknown"], 'Unknown command "unknown"'],
    [["init"], 'Unknown command "init"'],
    [["ui", "unknown"], 'Unknown command "ui unknown"'],
    [["skills", "add"], 'Unknown command "skills add"'],
    [["ui", "update", "--aply"], "Unknown option '--aply'"],
    [["ui", "add", "unknown"], 'Unknown UI item "unknown"'],
    [["ui", "add", "thred"], 'Did you mean "thread"'],
    [["ui", "add", "rsi-consol"], 'Did you mean "rsi-console"'],
    [["ui", "init", "astro"], "must be `next` or `vite`"],
    [["skills", "list", "extra"], "does not accept positional arguments"],
    [["ui", "list", "--cwd", ""], "--cwd requires a non-empty path"],
    [["skills", "init", "--dir", "../escape"], "must resolve to a subdirectory"],
    [["skills", "init", "--dir", ""], "must be a non-empty relative path"],
  ] as const)("rejects invalid CLI arguments: %j", async (args, expectedMessage) => {
    await expect(captureRun([...args])).rejects.toThrow(CliUsageError);
    await expect(captureRun([...args])).rejects.toThrow(expectedMessage);
  });
});

describe("anvia ui commands", () => {
  it("initializes UI with detected framework and quiet mode under --json", async () => {
    const cwd = createUiProject();

    try {
      const output = await captureRun(["ui", "init", "--cwd", cwd, "--force", "--json"]);
      expect(JSON.parse(output.stdout)).toEqual({
        status: "initialized",
        cwd,
        template: "next",
      });
      expect(shadcnMocks.initUiProject).toHaveBeenCalledWith({
        cwd,
        template: "next",
        force: true,
        quiet: true,
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("prompts for framework in interactive ui init and pre-selects detected framework", async () => {
    const cwd = createUiProject();

    try {
      const select = vi.fn(async () => "vite");
      const prompts = createTestPrompts({
        select: select as unknown as PromptAdapter["select"],
      });
      await captureRun(["ui", "init", "--cwd", cwd], { interactive: true, prompts });

      expect(select).toHaveBeenCalledWith(expect.objectContaining({ initialValue: "next" }));
      expect(shadcnMocks.initUiProject).toHaveBeenCalledWith({
        cwd,
        template: "vite",
        force: false,
        quiet: false,
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("reports only items whose primary component file exists as installed in ui list", async () => {
    const cwd = createUiProject();

    try {
      writeFileSync(join(cwd, "src", "components", "anvia", "markdown.tsx"), "// installed\n");

      const listed = await captureRun(["ui", "list", "--cwd", cwd, "--json"]);
      const parsed = JSON.parse(listed.stdout) as {
        items: Array<{ name: string; installed: boolean }>;
      };
      const byName = new Map(parsed.items.map((item) => [item.name, item.installed]));
      expect(byName.get("markdown")).toBe(true);
      expect(byName.get("chat")).toBe(false);
      expect(byName.get("thread")).toBe(false);
      expect(byName.get("message")).toBe(false);
      expect(byName.get("rsi-feedback")).toBe(false);
      expect(byName.get("rsi-console")).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("supports adding multiple items", async () => {
    const cwd = createUiProject();

    try {
      await captureRun(["ui", "add", "composer", "markdown", "--cwd", cwd, "--force"]);
      expect(shadcnMocks.addUiRegistryItem).toHaveBeenNthCalledWith(1, "composer", {
        cwd,
        force: true,
        quiet: false,
      });
      expect(shadcnMocks.addUiRegistryItem).toHaveBeenNthCalledWith(2, "markdown", {
        cwd,
        force: true,
        quiet: false,
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("handles preview, decline, cancel, interactive confirm, and no-op --apply --json on ui update", async () => {
    const cwd = createUiProject();

    try {
      const markdownPath = join(cwd, "src", "components", "anvia", "markdown.tsx");
      writeFileSync(markdownPath, "// local edit\n");

      const declinePrompts = createTestPrompts({ confirm: vi.fn(async () => false) });
      await captureRun(["ui", "update", "markdown", "--cwd", cwd], {
        interactive: true,
        prompts: declinePrompts,
      });
      expect(readFileSync(markdownPath, "utf8")).toBe("// local edit\n");

      const cancelPrompts = createTestPrompts({
        confirm: vi.fn(async () => {
          throw new CliCancelError();
        }),
      });
      await expect(
        captureRun(["ui", "update", "markdown", "--cwd", cwd], {
          interactive: true,
          prompts: cancelPrompts,
        }),
      ).rejects.toThrow(CliCancelError);
      expect(readFileSync(markdownPath, "utf8")).toBe("// local edit\n");

      const confirmPrompts = createTestPrompts({ confirm: vi.fn(async () => true) });
      await captureRun(["ui", "update", "markdown", "--cwd", cwd], {
        interactive: true,
        prompts: confirmPrompts,
      });
      expect(readFileSync(markdownPath, "utf8")).not.toBe("// local edit\n");

      const noopApply = await captureRun([
        "ui",
        "update",
        "markdown",
        "--cwd",
        cwd,
        "--apply",
        "--json",
      ]);
      expect(JSON.parse(noopApply.stdout)).toEqual({
        mode: "applied",
        created: [],
        updated: [],
        skipped: [],
        installed: [],
        ran: [],
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("anvia skills commands", () => {
  it("excludes release-notes in skills list and runs interactive skills init wizard", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "anvia-cli-skills-test-"));

    try {
      const listed = await captureRun(["skills", "list", "--json"]);
      const parsed = JSON.parse(listed.stdout) as { skills: Array<{ name: string }> };
      const names = parsed.skills.map((entry) => entry.name);
      expect(names).toContain("anvia-agent");
      expect(names).not.toContain("release-notes");

      const prompts = createTestPrompts({
        multiselect: vi.fn(async () => ["agents"]) as unknown as PromptAdapter["multiselect"],
        text: vi.fn(async () => "knowledge"),
      });

      await captureRun(["skills", "init", "anvia-agent", "--cwd", cwd], {
        interactive: true,
        prompts,
      });

      expect(readFileSync(join(cwd, "knowledge", "anvia-agent", "SKILL.md"), "utf8")).toContain(
        "anvia-agent",
      );
      expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toContain(
        "knowledge/anvia-agent/SKILL.md",
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("auto-detects configured adapters during skills update and emits applied JSON on no-op --apply", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "anvia-cli-skills-update-"));

    try {
      await captureRun(["skills", "init", "anvia-agent", "--cwd", cwd, "--codex", "--yes"]);
      writeFileSync(
        join(cwd, "AGENTS.md"),
        "# Custom notes\n<!-- anvia-skills:start -->\nstale\n<!-- anvia-skills:end -->\n",
      );

      const preview = await captureRun(["skills", "update", "--cwd", cwd, "--json"]);
      const parsed = JSON.parse(preview.stdout) as {
        mode: string;
        items: Array<{ path?: string }>;
      };
      expect(parsed.mode).toBe("preview");
      expect(parsed.items.map((item) => item.path)).toContain(join(cwd, "AGENTS.md"));

      await captureRun(["skills", "update", "--cwd", cwd, "--apply"]);
      expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toContain("skills/anvia-agent/SKILL.md");

      const noopApply = await captureRun(["skills", "update", "--cwd", cwd, "--apply", "--json"]);
      expect(JSON.parse(noopApply.stdout)).toEqual({
        mode: "applied",
        created: [],
        updated: [],
        skipped: [],
        installed: [],
        ran: [],
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const delegateMocks = vi.hoisted(() => ({
  resolveSandboxCliEntry: vi.fn(),
  runSandboxCreateImageCli: vi.fn(),
  probeDockerCli: vi.fn(),
  probeDockerDaemon: vi.fn(),
  probeDockerImage: vi.fn(),
}));

const pkgMocks = vi.hoisted(() => ({
  installPackages: vi.fn(),
}));

vi.mock("../src/domains/sandbox/delegate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/domains/sandbox/delegate")>()),
  ...delegateMocks,
}));

vi.mock("../src/core/pkg-manager", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/pkg-manager")>()),
  ...pkgMocks,
}));

import {
  CliUsageError,
  checkSandboxSetup,
  detectRecommendedSandboxMode,
  detectSandboxImageManifests,
  initSandbox,
  planSandboxInit,
  readSandboxEnvValues,
  renderSandboxHelperFile,
  runCli,
  supportsSandboxNodeVersion,
  validateDockerImageRef,
  validateDockerVolumeName,
  validateHubPort,
  validateSandboxId,
  type PromptAdapter,
} from "../src";

const sandboxEnvKeys = ["ANVIA_CONTROL_URL", "ANVIA_SANDBOX_TOKEN", "ANVIA_SANDBOX_HUB_PORT"];
const savedEnv = new Map<string, string | undefined>();

function makeTempProject(manifest?: Record<string, unknown>): string {
  const cwd = mkdtempSync(join(tmpdir(), "anvia-sandbox-cli-"));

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

  for (const key of sandboxEnvKeys) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }

  delegateMocks.probeDockerCli.mockReturnValue({ ok: true, output: "Docker version 28.0.0" });
  delegateMocks.probeDockerDaemon.mockReturnValue({ ok: true, output: "28.0.0" });
  delegateMocks.probeDockerImage.mockReturnValue({ ok: true, output: "sha256:abc" });
  delegateMocks.resolveSandboxCliEntry.mockReturnValue(
    "/mock/node_modules/@anvia/sandbox/dist/cli.js",
  );
  delegateMocks.runSandboxCreateImageCli.mockReturnValue({
    exitCode: 0,
    stdout: "ok\n",
    stderr: "",
  });
});

afterEach(() => {
  for (const key of sandboxEnvKeys) {
    const previous = savedEnv.get(key);

    if (previous === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = previous;
    }
  }
});

describe("sandbox validation, detection, env parsing, and templates", () => {
  it("validates image refs (rejecting flag injection), volumes, IDs, ports, and Node versions", () => {
    expect(validateDockerImageRef("node:22-bookworm")).toBe("node:22-bookworm");
    expect(validateDockerImageRef("ghcr.io/anvia-hq/desktop:latest")).toBe(
      "ghcr.io/anvia-hq/desktop:latest",
    );
    expect(() => validateDockerImageRef("--help")).toThrow(/Invalid Docker image/);
    expect(() => validateDockerImageRef("--format={{.Id}}")).toThrow(/Invalid Docker image/);
    expect(() => validateDockerImageRef("bad image")).toThrow(/Invalid Docker image/);

    expect(validateDockerVolumeName("anvia-workspace_1")).toBe("anvia-workspace_1");
    expect(() => validateDockerVolumeName("-bad")).toThrow(/Invalid Docker volume/);

    expect(validateSandboxId("desktop-1")).toBe("desktop-1");
    expect(() => validateSandboxId("bad id")).toThrow(/Invalid sandbox ID/);

    expect(validateHubPort("8787")).toBe(8787);
    expect(() => validateHubPort("0")).toThrow(/Invalid hub port/);
    expect(() => validateHubPort("70000")).toThrow(/Invalid hub port/);
    expect(() => validateHubPort("abc")).toThrow(/Invalid hub port/);

    expect(supportsSandboxNodeVersion("20.11.0")).toBe(false);
    expect(supportsSandboxNodeVersion("20.12.0")).toBe(true);
    expect(supportsSandboxNodeVersion("v22.14.0")).toBe(true);
  });

  it("enforces .env.local > .env precedence, strips inline comments, and excludes unrelated secrets", () => {
    const cwd = makeTempProject();

    try {
      writeFileSync(
        join(cwd, ".env"),
        "OPENAI_API_KEY=sk-secret\nANVIA_SANDBOX_TOKEN=from-env\nANVIA_CONTROL_URL=ws://127.0.0.1:8787/daemon # local\n",
      );
      writeFileSync(join(cwd, ".env.local"), "ANVIA_SANDBOX_TOKEN=from-local\n");

      const parsed = readSandboxEnvValues(cwd, {});
      expect(parsed.get("ANVIA_SANDBOX_TOKEN")).toBe("from-local");
      expect(parsed.get("ANVIA_CONTROL_URL")).toBe("ws://127.0.0.1:8787/daemon");
      expect(parsed.has("OPENAI_API_KEY")).toBe(false);

      expect(detectRecommendedSandboxMode(cwd, {})).toBe("remote");

      const imageDir = join(cwd, ".anvia", "sandbox-images", "reports");
      mkdirSync(imageDir, { recursive: true });
      writeFileSync(join(imageDir, "anvia-sandbox.json"), "{}\n");
      expect(detectSandboxImageManifests(cwd)).toEqual([".anvia/sandbox-images/reports"]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("handles non-directory .anvia/sandbox-images safely without throwing", () => {
    const cwd = makeTempProject();

    try {
      mkdirSync(join(cwd, ".anvia"), { recursive: true });
      writeFileSync(join(cwd, ".anvia", "sandbox-images"), "not a dir\n");
      expect(detectSandboxImageManifests(cwd)).toEqual([]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("renders Docker and Remote helpers with timingSafeEqual and bound port return", () => {
    const dockerTs = renderSandboxHelperFile({
      mode: "docker",
      typescript: true,
      image: "python:3.12-slim",
      pull: "always",
      workspace: "docker-volume",
      volumeName: "coder-vol",
      network: "bridge",
      approveExec: true,
    });
    expect(dockerTs).toContain("DockerSandboxClient");
    expect(dockerTs).toContain('"python:3.12-slim"');
    expect(dockerTs).toContain('type: "docker-volume" as const, name: "coder-vol"');
    expect(dockerTs).toContain("requiresApproval: { exec_command: true }");

    const remoteTs = renderSandboxHelperFile({
      mode: "remote",
      typescript: true,
      hubPort: 9000,
      sandboxId: "desktop-1",
      desktop: true,
      approveExec: true,
    });
    expect(remoteTs).toContain('import { timingSafeEqual } from "node:crypto";');
    expect(remoteTs).toContain('import { desktopToolkit, sandboxToolkit } from "@anvia/sandbox";');
    expect(remoteTs).toContain('import { RemoteSandboxHub } from "@anvia/sandbox/remote";');
    expect(remoteTs).toContain("desktopToolkit({ sandbox: hub.desktop(sandboxId) })");
    expect(remoteTs).toContain("const { port } = await hub.listen(");
    expect(remoteTs).toContain("return 9000;");

    const remoteJs = renderSandboxHelperFile({
      mode: "remote",
      typescript: false,
      desktop: false,
    });
    expect(remoteJs).toContain('import { sandboxToolkit } from "@anvia/sandbox";');
    expect(remoteJs).not.toContain("desktopToolkit");
  });
});

describe("planSandboxInit, initSandbox, and checkSandboxSetup", () => {
  it("plans and writes Docker helper with scoped @anvia/cli next step and dry-run support", async () => {
    const cwd = makeTempProject();
    mkdirSync(join(cwd, "src"), { recursive: true });

    try {
      const dryRun = await initSandbox({ cwd, mode: "docker", dryRun: true });
      expect(dryRun.packagesToInstall).toEqual([]);
      expect(dryRun.result).toBeUndefined();
      expect(
        dryRun.nextSteps.some((step) => step.includes("@anvia/cli sandbox create-image")),
      ).toBe(true);
      expect(dryRun.nextSteps.some((step) => step.includes("new Agent("))).toBe(true);
      expect(existsSync(join(cwd, "src", "anvia", "sandbox.mjs"))).toBe(false);

      const applied = await initSandbox({
        cwd,
        mode: "docker",
        image: "node:22-bookworm",
        approveExec: true,
      });
      expect(applied.result?.created).toEqual([join(cwd, "src", "anvia", "sandbox.mjs")]);
      expect(readFileSync(join(cwd, "src", "anvia", "sandbox.mjs"), "utf8")).toContain(
        "DockerSandboxClient",
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("scaffolds remote sandbox helper and patches .env.example cleanly", async () => {
    const cwd = makeTempProject({
      dependencies: { "@anvia/core": "^0.5.0", "@anvia/sandbox": "^1.5.0" },
      devDependencies: { typescript: "^5.9.0" },
    });
    writeFileSync(join(cwd, ".env.example"), "OPENAI_API_KEY=sk-test\n");

    try {
      const planned = planSandboxInit({
        cwd,
        mode: "remote",
        hubPort: 8899,
        desktop: true,
      });
      expect(planned.packagesToInstall).toEqual([]);

      await initSandbox({
        cwd,
        mode: "remote",
        hubPort: 8899,
        desktop: true,
      });

      const envDoc = readFileSync(join(cwd, ".env.example"), "utf8");
      expect(envDoc).toContain("OPENAI_API_KEY=sk-test");
      expect(envDoc).toContain("ANVIA_SANDBOX_HUB_PORT=8899");
      expect(envDoc).toContain("ANVIA_CONTROL_URL=ws://127.0.0.1:8899/daemon");
      expect(readFileSync(join(cwd, "anvia", "sandbox.ts"), "utf8")).toContain("desktopToolkit");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("checks Docker probes, infers docker on --image, validates ws URLs, and redacts URL secrets", () => {
    const cwd = makeTempProject({
      dependencies: { "@anvia/core": "^0.5.0", "@anvia/sandbox": "^1.5.0" },
    });

    try {
      writeFileSync(
        join(cwd, ".env"),
        "ANVIA_SANDBOX_TOKEN=dev-token\nANVIA_CONTROL_URL=wss://user:supersecret@hub.example.com:8443/daemon?token=leak\n",
      );

      const inferredDocker = checkSandboxSetup({
        cwd,
        image: "node:22-bookworm",
        probes: {
          dockerCli: () => ({ ok: true, output: "Docker version 28.0.0" }),
          dockerDaemon: () => ({ ok: true, output: "28.0.0" }),
          dockerImage: () => ({ ok: false, output: "No such image" }),
          nodeVersion: "22.14.0",
        },
      });
      expect(inferredDocker.mode).toBe("docker");
      expect(inferredDocker.ok).toBe(true);
      expect(inferredDocker.checks.find((check) => check.id === "docker-image")?.status).toBe(
        "warn",
      );

      const badNodeAndCli = checkSandboxSetup({
        cwd,
        mode: "docker",
        probes: {
          dockerCli: () => ({ ok: false, output: "spawn docker ENOENT" }),
          nodeVersion: "20.11.0",
        },
      });
      expect(badNodeAndCli.ok).toBe(false);
      expect(badNodeAndCli.checks.find((check) => check.id === "node-runtime")?.status).toBe(
        "fail",
      );
      expect(badNodeAndCli.checks.find((check) => check.id === "docker-cli")?.message).toContain(
        "ENOENT",
      );

      const redactedRemote = checkSandboxSetup({ cwd, mode: "remote", probes: { processEnv: {} } });
      expect(redactedRemote.ok).toBe(true);
      const urlCheck = redactedRemote.checks.find((check) => check.id === "remote-control-url");
      expect(urlCheck?.status).toBe("pass");
      expect(urlCheck?.message).toContain("wss://hub.example.com:8443/daemon");
      expect(urlCheck?.message).not.toContain("supersecret");
      expect(urlCheck?.message).not.toContain("leak");

      writeFileSync(join(cwd, ".env"), "ANVIA_SANDBOX_TOKEN=dev\nANVIA_CONTROL_URL=ws://\n");
      const malformedWs = checkSandboxSetup({ cwd, mode: "remote", probes: { processEnv: {} } });
      expect(malformedWs.ok).toBe(false);
      expect(malformedWs.checks.find((check) => check.id === "remote-control-url")?.status).toBe(
        "fail",
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("anvia sandbox CLI commands", () => {
  it("runs interactive sandbox init wizard, supports decline, and emits applied JSON", async () => {
    const cwd = makeTempProject({
      packageManager: "pnpm@10.0.0",
      dependencies: {},
      devDependencies: { typescript: "^5.9.0" },
    });
    mkdirSync(join(cwd, "src"), { recursive: true });

    try {
      const declinePrompts = createTestPrompts({
        select: vi
          .fn()
          .mockResolvedValueOnce("docker")
          .mockResolvedValueOnce("ephemeral")
          .mockResolvedValueOnce("none") as unknown as PromptAdapter["select"],
        text: vi.fn().mockResolvedValueOnce("   ").mockResolvedValueOnce("   "),
        confirm: vi
          .fn()
          .mockResolvedValueOnce(true)
          .mockResolvedValueOnce(false)
          .mockResolvedValueOnce(false),
      });
      await captureRun(["sandbox", "init", "--cwd", cwd], {
        interactive: true,
        prompts: declinePrompts,
      });
      expect(existsSync(join(cwd, "src", "anvia", "sandbox.ts"))).toBe(false);

      const acceptPrompts = createTestPrompts({
        select: vi
          .fn()
          .mockResolvedValueOnce("docker")
          .mockResolvedValueOnce("docker-volume")
          .mockResolvedValueOnce("bridge") as unknown as PromptAdapter["select"],
        text: vi
          .fn()
          .mockResolvedValueOnce("node:22-bookworm")
          .mockResolvedValueOnce("my-vol")
          .mockResolvedValueOnce("src/anvia/sandbox.ts"),
        confirm: vi
          .fn()
          .mockResolvedValueOnce(true)
          .mockResolvedValueOnce(true)
          .mockResolvedValueOnce(true),
      });
      await captureRun(["sandbox", "init", "--cwd", cwd], {
        interactive: true,
        prompts: acceptPrompts,
      });
      expect(pkgMocks.installPackages).toHaveBeenCalledWith(
        cwd,
        "pnpm",
        ["@anvia/core", "@anvia/sandbox"],
        { quiet: false },
      );
      const content = readFileSync(join(cwd, "src", "anvia", "sandbox.ts"), "utf8");
      expect(content).toContain('"my-vol"');
      expect(content).toContain('"bridge"');

      const jsonOut = await captureRun([
        "sandbox",
        "init",
        "remote",
        "--cwd",
        cwd,
        "--output",
        "src/anvia/remote-sandbox.ts",
        "--desktop",
        "--no-install",
        "--json",
      ]);
      const parsed = JSON.parse(jsonOut.stdout) as {
        mode: string;
        sandboxMode: string;
        created: string[];
      };
      expect(parsed.mode).toBe("applied");
      expect(parsed.sandboxMode).toBe("remote");
      expect(parsed.created).toContain(join(cwd, "src", "anvia", "remote-sandbox.ts"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("handles create-image passthrough (-- --help, --yes, stale node_modules install, no package.json, non-zero exit)", async () => {
    const cwd = makeTempProject({
      packageManager: "pnpm@10.0.0",
      dependencies: { "@anvia/core": "^0.5.0", "@anvia/sandbox": "^1.5.0" },
    });

    try {
      await captureRun(["sandbox", "create-image", "--cwd", cwd, "--yes", "--", "--help"]);
      expect(delegateMocks.runSandboxCreateImageCli).toHaveBeenCalledWith({
        cwd,
        args: ["--help"],
        quiet: false,
        interactive: false,
      });

      delegateMocks.resolveSandboxCliEntry.mockImplementationOnce(() => {
        throw new Error("missing");
      });
      const installPrompts = createTestPrompts({ confirm: vi.fn(async () => true) });
      await captureRun(["sandbox", "create-image", "--cwd", cwd, "--dry-run"], {
        interactive: true,
        prompts: installPrompts,
      });
      expect(pkgMocks.installPackages).toHaveBeenCalledWith(cwd, "pnpm", ["@anvia/sandbox"], {
        quiet: false,
      });

      delegateMocks.runSandboxCreateImageCli.mockReturnValueOnce({
        exitCode: 2,
        stdout: "",
        stderr: "bad flag\n",
      });
      const failed = await captureRun(["sandbox", "create-image", "--cwd", cwd, "--json"]);
      expect(failed.exitCode).toBe(2);
      expect(JSON.parse(failed.stdout).exitCode).toBe(2);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }

    const noPkgDir = makeTempProject();

    try {
      delegateMocks.resolveSandboxCliEntry.mockImplementationOnce(() => {
        throw new Error("missing");
      });
      await expect(captureRun(["sandbox", "create-image", "--cwd", noPkgDir])).rejects.toThrow(
        /@anvia\/sandbox create-image/,
      );
    } finally {
      rmSync(noPkgDir, { recursive: true, force: true });
    }
  });

  it.each([
    [["sandbox", "init", "k8s"], 'Unknown sandbox mode "k8s"'],
    [["sandbox", "init", "docker", "remote"], "Choose at most one sandbox mode"],
    [["sandbox", "init", "docker", "--desktop"], "--desktop is only supported with `remote` mode"],
    [["sandbox", "init", "docker", "--hub-port", "8787"], "--hub-port is only supported"],
    [
      ["sandbox", "init", "remote", "--image", "node:22"],
      "--image is only supported with `docker` mode",
    ],
    [
      ["sandbox", "init", "docker", "--workspace", "ephemeral", "--volume", "v1"],
      "--volume requires --workspace docker-volume",
    ],
    [["sandbox", "init", "docker", "--output", "../escape.ts"], "must resolve inside the project"],
    [
      ["sandbox", "check", "remote", "--image", "node:22"],
      "--image is only supported with `docker` mode",
    ],
    [["sandbox", "check", "docker", "--image=--help"], "Invalid Docker image"],
    [["sandbox", "check", "docker", "--image=--format={{.Id}}"], "Invalid Docker image"],
  ] as const)("rejects invalid sandbox CLI arguments: %j", async (args, expectedMessage) => {
    await expect(captureRun([...args])).rejects.toThrow(CliUsageError);
    await expect(captureRun([...args])).rejects.toThrow(expectedMessage);
  });
});

import { spawnSync, type StdioOptions } from "node:child_process";

import { resolvePackageCliEntry } from "../../core/pkg-manager";

export type DockerProbeResult = {
  ok: boolean;
  output: string;
};

export type SandboxImageCliOptions = {
  cwd: string;
  args: string[];
  quiet?: boolean;
  interactive?: boolean;
};

export function resolveSandboxCliEntry(cwd: string): string {
  return resolvePackageCliEntry(cwd, "@anvia/sandbox", "dist/cli.js");
}

export function runSandboxCreateImageCli(options: SandboxImageCliOptions): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  const entry = resolveSandboxCliEntry(options.cwd);
  const quiet = options.quiet === true;
  let stdio: StdioOptions = "inherit";

  if (quiet) {
    stdio = "pipe";
  } else if (options.interactive === false) {
    stdio = ["ignore", "inherit", "inherit"];
  }

  const result = spawnSync(process.execPath, [entry, "create-image", ...options.args], {
    cwd: options.cwd,
    encoding: "utf8",
    stdio,
  });

  if (result.error !== undefined) {
    throw result.error;
  }

  return {
    exitCode: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

export function probeDockerCli(dockerPath = "docker"): DockerProbeResult {
  return runDockerProbe(dockerPath, ["--version"]);
}

export function probeDockerDaemon(dockerPath = "docker"): DockerProbeResult {
  return runDockerProbe(dockerPath, ["info", "--format", "{{.ServerVersion}}"]);
}

export function probeDockerImage(image: string, dockerPath = "docker"): DockerProbeResult {
  return runDockerProbe(dockerPath, ["image", "inspect", "--format", "{{.Id}}", "--", image]);
}

function runDockerProbe(dockerPath: string, args: string[]): DockerProbeResult {
  const result = spawnSync(dockerPath, args, {
    encoding: "utf8",
    stdio: "pipe",
    timeout: 5000,
  });

  if (result.error !== undefined) {
    return {
      ok: false,
      output: result.error.message,
    };
  }

  const output = (result.stdout || result.stderr || "").trim();

  return {
    ok: result.status === 0,
    output,
  };
}

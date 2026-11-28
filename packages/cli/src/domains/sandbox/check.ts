import { resolve } from "node:path";

import { detectProjectContext } from "../../core/context";
import type { SandboxMode } from "./catalog";
import {
  probeDockerCli,
  probeDockerDaemon,
  probeDockerImage,
  type DockerProbeResult,
} from "./delegate";
import {
  detectRecommendedSandboxMode,
  detectSandboxImageManifests,
  isSandboxInstalled,
  readSandboxEnvValues,
  validateDockerImageRef,
} from "./detect";

export type SandboxCheckStatus = "pass" | "warn" | "fail";

export type SandboxCheckItem = {
  id: string;
  status: SandboxCheckStatus;
  message: string;
  hint?: string;
};

export type SandboxCheckProbes = {
  dockerCli?: (dockerPath: string) => DockerProbeResult;
  dockerDaemon?: (dockerPath: string) => DockerProbeResult;
  dockerImage?: (image: string, dockerPath: string) => DockerProbeResult;
  nodeVersion?: string;
  processEnv?: NodeJS.ProcessEnv;
};

export type SandboxCheckOptions = {
  cwd?: string;
  mode?: SandboxMode;
  image?: string;
  dockerPath?: string;
  probes?: SandboxCheckProbes;
};

export type SandboxCheckReport = {
  ok: boolean;
  mode: SandboxMode;
  imageManifests: string[];
  checks: SandboxCheckItem[];
};

export function supportsSandboxNodeVersion(nodeVersion: string): boolean {
  const match = /^v?(\d+)\.(\d+)/.exec(nodeVersion.trim());

  if (match === null) {
    return false;
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);

  return major > 20 || (major === 20 && minor >= 12);
}

export function checkSandboxSetup(options: SandboxCheckOptions = {}): SandboxCheckReport {
  const cwd = resolve(options.cwd ?? process.cwd());
  const project = detectProjectContext(cwd);
  const processEnv = options.probes?.processEnv ?? process.env;
  let mode = options.mode;

  if (mode === undefined) {
    if (options.image !== undefined || options.dockerPath !== undefined) {
      mode = "docker";
    } else {
      mode = detectRecommendedSandboxMode(cwd, processEnv);
    }
  }

  const dockerPath = (options.dockerPath ?? "docker").trim();

  if (dockerPath.length === 0) {
    throw new Error("--docker-path requires a non-empty path.");
  }

  const imageManifests = detectSandboxImageManifests(cwd);
  const checks: SandboxCheckItem[] = [];

  if ("@anvia/core" in project.dependencies) {
    checks.push({
      id: "core-package",
      status: "pass",
      message: "@anvia/core is installed.",
    });
  } else {
    checks.push({
      id: "core-package",
      status: "fail",
      message: "@anvia/core is not listed in package.json.",
      hint: "Run `anvia sandbox init` or install `@anvia/core`.",
    });
  }

  if (isSandboxInstalled(project)) {
    checks.push({
      id: "sandbox-package",
      status: "pass",
      message: "@anvia/sandbox is installed.",
    });
  } else {
    checks.push({
      id: "sandbox-package",
      status: "fail",
      message: "@anvia/sandbox is not listed in package.json.",
      hint: `Run \`anvia sandbox init ${mode}\` to install it.`,
    });
  }

  const nodeVersion = options.probes?.nodeVersion ?? process.versions.node;

  if (supportsSandboxNodeVersion(nodeVersion)) {
    checks.push({
      id: "node-runtime",
      status: "pass",
      message: `Node.js v${nodeVersion.replace(/^v/, "")} satisfies @anvia/sandbox (>=20.12.0).`,
    });
  } else {
    checks.push({
      id: "node-runtime",
      status: "fail",
      message: `Node.js v${nodeVersion.replace(/^v/, "")} is older than @anvia/sandbox's minimum (>=20.12.0).`,
      hint: "Upgrade to Node.js 20.12.0 or newer.",
    });
  }

  if (mode === "docker") {
    const cliProbe = (options.probes?.dockerCli ?? probeDockerCli)(dockerPath);

    if (!cliProbe.ok) {
      const detail = firstOutputLine(cliProbe.output);
      const detailSuffix = detail.length > 0 ? ` (${detail})` : "";
      checks.push({
        id: "docker-cli",
        status: "fail",
        message: `Docker CLI ("${dockerPath}") is not available${detailSuffix}.`,
        hint: "Install Docker Desktop or Docker Engine and ensure `docker` is on PATH.",
      });
    } else {
      const versionLine = firstOutputLine(cliProbe.output);
      checks.push({
        id: "docker-cli",
        status: "pass",
        message:
          versionLine.length > 0
            ? `Docker CLI is available (${versionLine}).`
            : "Docker CLI is available.",
      });

      const daemonProbe = (options.probes?.dockerDaemon ?? probeDockerDaemon)(dockerPath);

      if (!daemonProbe.ok) {
        const detail = firstOutputLine(daemonProbe.output);
        const detailSuffix = detail.length > 0 ? ` (${detail})` : "";
        checks.push({
          id: "docker-daemon",
          status: "fail",
          message: `Docker daemon is not reachable${detailSuffix}.`,
          hint: "Start Docker Desktop or the Docker service, then re-run `anvia sandbox check`.",
        });
      } else {
        const serverVersion = firstOutputLine(daemonProbe.output);
        checks.push({
          id: "docker-daemon",
          status: "pass",
          message:
            serverVersion.length > 0
              ? `Docker daemon is running (server v${serverVersion}).`
              : "Docker daemon is running.",
        });

        if (options.image !== undefined) {
          const image = validateDockerImageRef(options.image);
          const imageProbe = (options.probes?.dockerImage ?? probeDockerImage)(image, dockerPath);

          if (imageProbe.ok) {
            checks.push({
              id: "docker-image",
              status: "pass",
              message: `Docker image "${image}" is present locally.`,
            });
          } else {
            checks.push({
              id: "docker-image",
              status: "warn",
              message: `Docker image "${image}" was not found locally.`,
              hint: `Pull it with \`docker pull ${image}\` or set \`pull: "if-missing"\` in createSandbox().`,
            });
          }
        }
      }
    }
  } else {
    checks.push(...checkRemoteEnv(cwd, processEnv));
  }

  return {
    ok: checks.every((check) => check.status !== "fail"),
    mode,
    imageManifests,
    checks,
  };
}

function checkRemoteEnv(cwd: string, processEnv: NodeJS.ProcessEnv): SandboxCheckItem[] {
  const env = readSandboxEnvValues(cwd, processEnv);
  const checks: SandboxCheckItem[] = [];
  const token = env.get("ANVIA_SANDBOX_TOKEN");

  if (token !== undefined) {
    checks.push({
      id: "remote-token",
      status: "pass",
      message: "ANVIA_SANDBOX_TOKEN is configured in the environment or .env file.",
    });
  } else {
    checks.push({
      id: "remote-token",
      status: "warn",
      message: "ANVIA_SANDBOX_TOKEN was not found in the environment or .env/.env.local.",
      hint: "Set ANVIA_SANDBOX_TOKEN before starting RemoteSandboxHub or anvia-sandbox-daemon.",
    });
  }

  const controlUrl = env.get("ANVIA_CONTROL_URL");

  if (controlUrl === undefined) {
    checks.push({
      id: "remote-control-url",
      status: "warn",
      message: "ANVIA_CONTROL_URL was not found in the environment or .env/.env.local.",
      hint: "Set ANVIA_CONTROL_URL (ws:// or wss://) on containers running anvia-sandbox-daemon.",
    });
  } else {
    const sanitized = parseAndSanitizeWsUrl(controlUrl);

    if (sanitized !== undefined) {
      checks.push({
        id: "remote-control-url",
        status: "pass",
        message: `ANVIA_CONTROL_URL is configured (${sanitized}).`,
      });
    } else {
      checks.push({
        id: "remote-control-url",
        status: "fail",
        message: "ANVIA_CONTROL_URL is not a valid ws:// or wss:// URL.",
        hint: "Update ANVIA_CONTROL_URL to a valid WebSocket URL (for example ws://127.0.0.1:8787/daemon).",
      });
    }
  }

  return checks;
}

function parseAndSanitizeWsUrl(raw: string): string | undefined {
  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }

  if ((parsed.protocol !== "ws:" && parsed.protocol !== "wss:") || parsed.hostname.length === 0) {
    return undefined;
  }

  return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
}

function firstOutputLine(output: string): string {
  const line = output.split(/\r?\n/)[0] ?? "";

  return line.trim();
}

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { normalizeProjectRelativePath } from "../../core/paths";
import type { ProjectContext } from "../../core/types";
import type { SandboxMode } from "./catalog";

const sandboxEnvKeys = new Set([
  "ANVIA_CONTROL_URL",
  "ANVIA_SANDBOX_TOKEN",
  "ANVIA_SANDBOX_HUB_PORT",
]);

export function isSandboxInstalled(project: ProjectContext): boolean {
  return "@anvia/sandbox" in project.dependencies;
}

export function defaultSandboxHelperPath(project: ProjectContext): string {
  const ext = project.hasTypeScript ? "ts" : "mjs";

  if (existsSync(join(project.cwd, "src"))) {
    return `src/anvia/sandbox.${ext}`;
  }

  return `anvia/sandbox.${ext}`;
}

export function detectRecommendedSandboxMode(
  cwd: string,
  processEnv: NodeJS.ProcessEnv = process.env,
): SandboxMode {
  const env = readSandboxEnvValues(cwd, processEnv);

  if (env.has("ANVIA_CONTROL_URL") || env.has("ANVIA_SANDBOX_TOKEN")) {
    return "remote";
  }

  return "docker";
}

export function detectSandboxImageManifests(cwd: string): string[] {
  const root = join(cwd, ".anvia", "sandbox-images");

  if (!existsSync(root)) {
    return [];
  }

  try {
    const found: string[] = [];

    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) {
        continue;
      }

      const manifestPath = join(root, entry.name, "anvia-sandbox.json");

      if (existsSync(manifestPath)) {
        found.push(`.anvia/sandbox-images/${entry.name}`);
      }
    }

    return found.sort();
  } catch {
    return [];
  }
}

export function normalizeSandboxOutputPath(cwd: string, rawPath: string): string {
  return normalizeProjectRelativePath(cwd, rawPath, "Output path");
}

export function validateDockerImageRef(value: string): string {
  const trimmed = value.trim();

  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:@/-]*$/.test(trimmed)) {
    throw new Error(
      `Invalid Docker image reference "${value}". Start with an alphanumeric character and use a valid image tag without whitespace (for example node:22-bookworm).`,
    );
  }

  return trimmed;
}

export function validateDockerVolumeName(value: string): string {
  const trimmed = value.trim();

  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(trimmed)) {
    throw new Error(
      `Invalid Docker volume name "${value}". Start with an alphanumeric character and use only letters, digits, "_", ".", or "-".`,
    );
  }

  return trimmed;
}

export function validateSandboxId(value: string): string {
  const trimmed = value.trim();

  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(trimmed)) {
    throw new Error(
      `Invalid sandbox ID "${value}". Start with an alphanumeric character and use only letters, digits, ".", "_", or "-".`,
    );
  }

  return trimmed;
}

export function validateHubPort(value: string | number): number {
  const raw = typeof value === "number" ? String(value) : value.trim();

  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid hub port "${value}". Provide an integer between 1 and 65535.`);
  }

  const port = Number(raw);

  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid hub port "${value}". Provide an integer between 1 and 65535.`);
  }

  return port;
}

/**
 * Read Anvia sandbox environment variables with standard precedence:
 * `processEnv` > `.env.local` > `.env`. Unrelated keys are never returned.
 */
export function readSandboxEnvValues(
  cwd: string,
  processEnv: NodeJS.ProcessEnv = process.env,
): Map<string, string> {
  const values = new Map<string, string>();

  for (const key of sandboxEnvKeys) {
    const fromProcess = processEnv[key];

    if (typeof fromProcess === "string" && fromProcess.trim().length > 0) {
      values.set(key, fromProcess.trim());
    }
  }

  for (const filename of [".env.local", ".env"]) {
    const filePath = join(cwd, filename);

    if (!existsSync(filePath)) {
      continue;
    }

    for (const line of readFileSafe(filePath).split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=(.*)$/.exec(line);

      if (match?.[1] === undefined) {
        continue;
      }

      const key = match[1];

      if (!sandboxEnvKeys.has(key) || values.has(key)) {
        continue;
      }

      const value = parseEnvValue((match[2] ?? "").trim());

      if (value.length > 0) {
        values.set(key, value);
      }
    }
  }

  return values;
}

function parseEnvValue(raw: string): string {
  if (raw.length === 0) {
    return "";
  }

  if (
    raw.length >= 2 &&
    ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))
  ) {
    return raw.slice(1, -1).trim();
  }

  const commentIndex = raw.search(/\s+#/);
  const withoutComment = commentIndex === -1 ? raw : raw.slice(0, commentIndex);

  return withoutComment.trim();
}

function readFileSafe(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

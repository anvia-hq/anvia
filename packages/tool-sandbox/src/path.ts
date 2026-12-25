import path from "node:path";
import { DockerSandboxError } from "./errors";

export function normalizeSandboxPath(
  input: string,
  options: { allowRoot?: boolean; workdir?: string } = {},
): string {
  if (input.length === 0) {
    throw new DockerSandboxError("Sandbox path cannot be empty.", "invalid_path");
  }

  if (input.includes("\0")) {
    throw new DockerSandboxError("Sandbox path cannot contain null bytes.", "invalid_path");
  }

  const root = options.workdir;

  if (root && /^(?:[a-z]:[\\/]|\\\\)/i.test(root)) {
    if (path.win32.isAbsolute(input)) {
      if (!/^(?:[a-z]:[\\/]|\\\\)/i.test(input)) {
        throw new DockerSandboxError("Expected a fully qualified Windows path.", "invalid_path");
      }

      input = path.win32.relative(root, input) || ".";
    }

    if (path.win32.isAbsolute(input) || input.includes(":")) {
      throw new DockerSandboxError("Sandbox path cannot leave the workspace.", "invalid_path");
    }
  }

  let normalized = path.posix.normalize(input.replaceAll("\\", "/"));

  if (path.posix.isAbsolute(normalized)) {
    const workdir = options.workdir;

    if (workdir === undefined || !path.posix.isAbsolute(workdir)) {
      throw new DockerSandboxError(`Sandbox path must be relative: ${input}`, "invalid_path");
    }

    normalized = path.posix.relative(path.posix.normalize(workdir), normalized) || ".";
  }

  if (normalized === ".." || normalized.startsWith("../")) {
    throw new DockerSandboxError(
      `Sandbox path cannot leave the workspace: ${input}`,
      "invalid_path",
    );
  }

  if (normalized === "." && options.allowRoot !== true) {
    throw new DockerSandboxError(
      "Sandbox path must refer to a file or directory inside the workspace.",
      "invalid_path",
    );
  }

  return normalized;
}

export function containerPath(workdir: string, relativePath: string): string {
  const normalizedWorkdir = path.posix.normalize(workdir);
  const normalizedPath = normalizeSandboxPath(relativePath, {
    allowRoot: true,
    workdir: normalizedWorkdir,
  });
  return normalizedPath === "."
    ? normalizedWorkdir
    : path.posix.join(normalizedWorkdir, normalizedPath);
}

export function parentSandboxPath(relativePath: string): string {
  const normalized = normalizeSandboxPath(relativePath);
  const parent = path.posix.dirname(normalized);
  return parent === "." ? "." : parent;
}

/** Whether `target` is `base` itself or lies beneath it. Both must already be resolved paths. */
export function isPathInside(base: string, target: string, options: { allowSame?: boolean } = {}) {
  const relative = path.relative(base, target);

  if (relative === "") return options.allowSame === true;

  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

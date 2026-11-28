import { isAbsolute, relative, resolve, sep } from "node:path";

/**
 * Validate and normalize a project-relative path so generated files and user-provided
 * paths stay strictly inside `cwd` as clean POSIX relative paths.
 */
export function normalizeProjectRelativePath(cwd: string, rawPath: string, label: string): string {
  const trimmed = rawPath.trim();

  if (trimmed.length === 0) {
    throw new Error(`${label} must be a non-empty relative path inside the project.`);
  }

  if (isAbsolute(trimmed)) {
    throw new Error(`${label} "${rawPath}" must be a relative path inside the project.`);
  }

  const root = resolve(cwd);
  const resolved = resolve(root, trimmed);
  const rel = relative(root, resolved);

  if (rel.length === 0 || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`${label} "${rawPath}" must resolve inside the project directory.`);
  }

  return rel.split(sep).join("/");
}

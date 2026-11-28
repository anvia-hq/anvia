import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

type RawTsConfig = {
  extends?: unknown;
  compilerOptions?: {
    baseUrl?: unknown;
    paths?: unknown;
  };
};

export type ResolvedTsConfig = {
  baseDir: string;
  baseUrl?: string;
  paths: Record<string, string[]>;
};

/**
 * Strip line comments, block comments, and trailing commas from JSONC sources.
 */
export function stripJsonc(source: string): string {
  const withoutComments = stripComments(source);

  return stripTrailingCommas(withoutComments);
}

export function parseJsonc<Value>(source: string): Value {
  return JSON.parse(stripJsonc(source)) as Value;
}

/**
 * Resolve tsconfig.json or jsconfig.json compilerOptions.paths, following
 * relative `extends` chains so Vite and monorepo configs resolve accurately.
 */
export function loadTsConfig(cwd: string): ResolvedTsConfig | undefined {
  for (const filename of ["tsconfig.json", "jsconfig.json"]) {
    const configPath = join(cwd, filename);

    if (!isFile(configPath)) {
      continue;
    }

    const resolved = readConfigChain(configPath, new Set());

    if (resolved !== undefined) {
      return resolved;
    }
  }

  return undefined;
}

function readConfigChain(configPath: string, visited: Set<string>): ResolvedTsConfig | undefined {
  const normalized = resolve(configPath);

  if (visited.has(normalized) || !isFile(normalized)) {
    return undefined;
  }

  visited.add(normalized);

  let parsedValue: unknown;

  try {
    parsedValue = parseJsonc<unknown>(readFileSync(normalized, "utf8"));
  } catch {
    return undefined;
  }

  if (!isPlainObject(parsedValue)) {
    return undefined;
  }

  const parsed = parsedValue as RawTsConfig;
  const configDir = dirname(normalized);
  const merged: ResolvedTsConfig = { baseDir: configDir, paths: {} };

  if (parsed.extends !== undefined) {
    const parents = Array.isArray(parsed.extends) ? parsed.extends : [parsed.extends];

    for (const parentSpec of parents) {
      if (typeof parentSpec !== "string") {
        continue;
      }

      const parentPath = resolveExtendsPath(configDir, parentSpec);

      if (parentPath === undefined) {
        continue;
      }

      const parentConfig = readConfigChain(parentPath, visited);

      if (parentConfig === undefined) {
        continue;
      }

      if (Object.keys(parentConfig.paths).length > 0) {
        merged.baseDir = parentConfig.baseDir;
        merged.paths = { ...merged.paths, ...parentConfig.paths };
      }

      if (parentConfig.baseUrl !== undefined) {
        merged.baseUrl = parentConfig.baseUrl;
      }
    }
  }

  const compilerOptions = isPlainObject(parsed.compilerOptions)
    ? parsed.compilerOptions
    : undefined;

  if (typeof compilerOptions?.baseUrl === "string") {
    merged.baseUrl = resolve(configDir, compilerOptions.baseUrl);
  }

  if (isPlainObject(compilerOptions?.paths)) {
    const paths = extractPathsRecord(compilerOptions.paths);

    if (Object.keys(paths).length > 0) {
      merged.baseDir = configDir;
      merged.paths = { ...merged.paths, ...paths };
    }
  }

  return merged;
}

function extractPathsRecord(value: Record<string, unknown>): Record<string, string[]> {
  const result: Record<string, string[]> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (Array.isArray(entry) && entry.every((item) => typeof item === "string")) {
      result[key] = entry;
    }
  }

  return result;
}

function resolveExtendsPath(fromDir: string, spec: string): string | undefined {
  if (!spec.startsWith(".") && !isAbsolute(spec)) {
    return undefined;
  }

  const candidate = resolve(fromDir, spec);

  if (isFile(candidate)) {
    return candidate;
  }

  if (!candidate.endsWith(".json") && isFile(`${candidate}.json`)) {
    return `${candidate}.json`;
  }

  const dirConfig = join(candidate, "tsconfig.json");

  if (isDirectory(candidate) && isFile(dirConfig)) {
    return dirConfig;
  }

  return undefined;
}

function isFile(path: string): boolean {
  if (!existsSync(path)) {
    return false;
  }

  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  if (!existsSync(path)) {
    return false;
  }

  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripComments(source: string): string {
  let result = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]!;
    const next = source[index + 1];

    if (inString) {
      result += character;

      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }

      continue;
    }

    if (character === '"') {
      inString = true;
      result += character;
      continue;
    }

    if (character === "/" && next === "/") {
      index += 2;

      while (index < source.length && source[index] !== "\n") {
        index += 1;
      }

      if (index < source.length) {
        result += "\n";
      }

      continue;
    }

    if (character === "/" && next === "*") {
      index += 2;

      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
        index += 1;
      }

      index += 1;
      continue;
    }

    result += character;
  }

  return result;
}

function stripTrailingCommas(source: string): string {
  let result = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]!;

    if (inString) {
      result += character;

      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }

      continue;
    }

    if (character === '"') {
      inString = true;
      result += character;
      continue;
    }

    if (character === ",") {
      let lookahead = index + 1;

      while (lookahead < source.length && /\s/.test(source[lookahead]!)) {
        lookahead += 1;
      }

      const following = source[lookahead];

      if (following === "}" || following === "]") {
        continue;
      }
    }

    result += character;
  }

  return result;
}

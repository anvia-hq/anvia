#!/usr/bin/env node
/**
 * Prints the workspace packages whose published dist output is required before tests can run.
 *
 * Most packages alias their sibling imports to source in the vitest config, so those imports never
 * touch a build output. The remainder resolve siblings through package.json exports, which point at
 * dist, so those siblings must be built first. Deriving the set from the actual configs and imports
 * keeps CI honest as tests move: a hand-maintained list would let a PR pass here and fail later, or
 * build the whole workspace and waste ~40s.
 *
 * Usage: node scripts/test-build-set.mjs [--json]
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const packagesDir = join(root, "packages");

const isFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/** Every workspace package, keyed by its package.json name. */
const packages = [];

for (const entry of readdirSync(packagesDir)) {
  const dir = join(packagesDir, entry);
  const manifest = join(dir, "package.json");

  if (!isFile(manifest)) continue;

  const { name } = readJson(manifest);

  if (name === undefined) continue;

  packages.push({ dir, name, entry });
}

/**
 * Sibling specifiers a package's vitest config rewrites to source. Full specifiers including any
 * subpath are kept: an alias for a sibling subpath must not read as an alias for its bare package
 * name, or a missing bare alias would go unnoticed.
 */
const aliasedSpecifiers = (pkg) => {
  const config = join(pkg.dir, "vitest.config.ts");

  if (!isFile(config)) return new Set();

  const source = readFileSync(config, "utf8");
  return new Set(
    [...source.matchAll(/["'](@anvia\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)["']/g)].map((m) => m[1]),
  );
};

/**
 * A specifier is covered only when its own package name is aliased. An alias for a subpath covers
 * that subpath alone; the bare package still resolves through its build output.
 */
const isCovered = (aliased, specifier) => {
  if (aliased.has(specifier)) return true;

  const bare = specifier.split("/").slice(0, 2).join("/");
  return bare !== specifier && aliased.has(bare);
};

/**
 * Sibling specifiers imported anywhere under the package's test directory, reduced to their bare
 * package name so each import is judged on the alias for that package rather than on its subpath.
 */
const importedSpecifiers = (pkg) => {
  const found = new Set();

  const walk = (dir) => {
    let entries;

    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }

    for (const entry of entries) {
      const path = join(dir, entry);

      if (statSync(path).isDirectory()) {
        walk(path);
      } else if (/\.tsx?$/.test(entry)) {
        const source = readFileSync(path, "utf8");
        for (const match of source.matchAll(/from\s+["'](@anvia\/[a-z0-9-]+)(?:\/[^"']*)?["']/g)) {
          found.add(match[1]);
        }
      }
    }
  };

  walk(join(pkg.dir, "test"));
  return found;
};

const required = new Set();

for (const pkg of packages) {
  const aliased = aliasedSpecifiers(pkg);

  for (const specifier of importedSpecifiers(pkg)) {
    if (specifier === pkg.name || isCovered(aliased, specifier)) continue;

    if (packages.some((candidate) => candidate.name === specifier)) required.add(specifier);
  }
}

const ordered = [...required].sort();

if (process.argv.includes("--json")) {
  process.stdout.write(`${JSON.stringify(ordered)}\n`);
} else {
  for (const name of ordered) process.stdout.write(`${name}\n`);
}

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEPENDENCY_FIELDS, findPublicPackages } from "./release-train.mjs";

const root = process.cwd();
const representativePackages = new Set([
  "@anvia/azure",
  "@anvia/core",
  "@anvia/cli",
  "@anvia/client",
  "@anvia/grok",
  "@anvia/jev",
  "@anvia/lens",
  "@anvia/mcp",
  "@anvia/memory-sqlite",
  "@anvia/neo4j",
  "@anvia/openai",
  "@anvia/otel",
  "@anvia/pgvector",
  "@anvia/react",
  "@anvia/rsi",
  "@anvia/server",
  "@anvia/studio",
]);
const packages = findPublicPackages(root);
const packagesByName = new Map(packages.map((pkg) => [pkg.packageJson.name, pkg]));

for (const name of representativePackages) {
  if (!packagesByName.has(name)) {
    throw new Error(`Representative package is missing: ${name}`);
  }
}

for (const pkg of packages.filter(({ packageJson }) =>
  representativePackages.has(packageJson.name),
)) {
  const packedManifest = packAndReadManifest(pkg);
  assertPackedInternalVersions(packedManifest, packagesByName);
  console.info(`Verified packed internal versions for ${pkg.packageJson.name}.`);
}

assertEntrypointsRequire(packages);

/** Loads every built entrypoint by name, so the `exports` map is part of what is checked. */
function assertEntrypointsRequire(packages) {
  const entrypoints = packages.flatMap(({ dir, packageJson }) =>
    Object.entries(packageJson.exports ?? {})
      .filter(([, target]) => target?.import !== undefined)
      .map(([subpath]) => ({
        from: path.join(dir, "package.json"),
        specifier: packageJson.name + subpath.slice(1),
      })),
  );
  const source = `
    const { createRequire } = require("node:module");
    const failures = [];
    for (const { from, specifier } of ${JSON.stringify(entrypoints)}) {
      try {
        createRequire(from)(specifier);
      } catch (error) {
        failures.push(specifier + ": " + error.message);
      }
    }
    if (failures.length > 0) console.error(failures.join("\\n"));
    process.exit(failures.length > 0 ? 1 : 0);
  `;
  const loaded = spawnSync(process.execPath, ["-"], { encoding: "utf8", input: source });

  if (loaded.status !== 0) {
    throw new Error(`Entrypoints failed to load with require():\n${loaded.stderr}`);
  }

  console.info(`Loaded ${entrypoints.length} entrypoints with require().`);
}

export function assertPackedInternalVersions(manifest, packagesByName) {
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, range] of Object.entries(manifest[field] ?? {})) {
      const internalPackage = packagesByName.get(name);

      if (internalPackage === undefined) {
        continue;
      }

      const version = internalPackage.packageJson.version;
      const sourceRange = packagesByName.get(manifest.name)?.packageJson[field]?.[name];
      let expected = version;

      if (field === "peerDependencies") {
        expected =
          sourceRange === "workspace:^" ? `^${version}` : sourceRange?.replace(/^workspace:/, "");
      }

      if (range !== expected) {
        throw new Error(
          `${manifest.name} packed ${field}.${name} as ${range}; expected ${expected}.`,
        );
      }
    }
  }
}

function packAndReadManifest(pkg) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "anvia-release-train-pack-"));
  try {
    const packed = spawnSync("bun", ["pm", "pack", "--destination", tempDir, "--quiet"], {
      cwd: pkg.dir,
      encoding: "utf8",
      env: process.env,
    });

    if (packed.status !== 0) {
      throw new Error(`Failed to pack ${pkg.packageJson.name}: ${packed.stderr || packed.stdout}`);
    }

    const packedName = packed.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);

    if (packedName === undefined || packedName.length === 0) {
      throw new Error(`bun pm pack did not output a tarball path for ${pkg.packageJson.name}`);
    }

    const filename = path.resolve(tempDir, packedName);
    const extracted = spawnSync("tar", ["-xOf", filename, "package/package.json"], {
      encoding: "utf8",
    });

    if (extracted.status !== 0) {
      throw new Error(`Failed to read ${pkg.packageJson.name} tarball: ${extracted.stderr}`);
    }

    return JSON.parse(extracted.stdout);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

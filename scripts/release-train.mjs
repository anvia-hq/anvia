import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

const stableVersionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function createPreviewVersion(version, buildId) {
  if (!stableVersionPattern.test(version)) {
    throw new Error(`Preview base version must be stable semver; received ${version}.`);
  }

  if (!/^\d{8}T\d{6}\.sha-[0-9a-f]{7,40}$/.test(buildId)) {
    throw new Error("Preview build ID must use <YYYYMMDDTHHMMSS>.sha-<7-to-40-character-commit>.");
  }

  return `${version}-preview.${buildId}`;
}

export function findPublicPackages(root = process.cwd()) {
  return findPackageDirs(path.join(root, "packages"))
    .map((dir) => ({ dir, packageJson: readJson(path.join(dir, "package.json")) }))
    .filter(({ packageJson }) => packageJson.private !== true)
    .filter(({ packageJson }) => typeof packageJson.name === "string")
    .filter(({ packageJson }) => typeof packageJson.version === "string")
    .sort((a, b) => a.packageJson.name.localeCompare(b.packageJson.name));
}

export function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

export function assertIndependentVersioning(root, packages = findPublicPackages(root)) {
  const config = readJson(path.join(root, ".changeset", "config.json"));

  if (!Array.isArray(config.fixed) || config.fixed.length !== 0) {
    throw new Error("Changesets fixed groups must be empty so packages version independently.");
  }

  if (!Array.isArray(config.linked) || config.linked.length !== 0) {
    throw new Error("Changesets linked groups must be empty so packages version independently.");
  }

  if (config.privatePackages?.version !== false || config.privatePackages?.tag !== false) {
    throw new Error("Changesets must exclude private workspaces from versioning and tagging.");
  }

  const publicNames = new Set(packages.map(({ packageJson }) => packageJson.name));
  const ignoredPublicPackages = (config.ignore ?? []).filter((name) => publicNames.has(name));

  if (ignoredPublicPackages.length > 0) {
    throw new Error(
      `Changesets must not ignore public packages: ${ignoredPublicPackages.sort().join(", ")}.`,
    );
  }
}

const VERSION = String.raw`\d+\.\d+\.\d+(?:-[\w.-]+)?`;
const CARET_UNION = new RegExp(String.raw`^workspace:\^${VERSION}(?: \|\| \^${VERSION})*$`);
const BOUNDED_RANGE = new RegExp(String.raw`^workspace:>=${VERSION} <${VERSION}$`);

/**
 * Peer ranges other than `workspace:^`: a caret union (`workspace:^0.8.0 || ^0.9.0`), or one
 * bounded range (`workspace:>=0.8.0 <1.0.0`) that needs no edit for each pre-1.0 minor release.
 */
export function isCompatiblePeerRange(range) {
  return CARET_UNION.test(range) || BOUNDED_RANGE.test(range);
}

export function assertWorkspaceInternalDependencies(packages) {
  const packageNames = new Set(packages.map(({ packageJson }) => packageJson.name));

  for (const { packageJson } of packages) {
    for (const field of DEPENDENCY_FIELDS) {
      for (const [name, range] of Object.entries(packageJson[field] ?? {})) {
        const expected = field === "peerDependencies" ? "workspace:^" : "workspace:*";
        const compatiblePeer = field === "peerDependencies" && isCompatiblePeerRange(range);

        if (packageNames.has(name) && range !== expected && !compatiblePeer) {
          throw new Error(
            `${packageJson.name} ${field}.${name} must use ${expected} (received ${range}).`,
          );
        }
      }
    }
  }
}

/** `require()` ignores the `import` condition, so each entrypoint also needs a matching `default`. */
export function assertRequirableExports(packages) {
  for (const { packageJson } of packages) {
    for (const [subpath, target] of Object.entries(packageJson.exports ?? {})) {
      if (target?.import !== undefined && target.default !== target.import) {
        throw new Error(
          `${packageJson.name} exports["${subpath}"] must set "default" to ${target.import}.`,
        );
      }
    }
  }
}

export function assertStableReleaseState(root, packages = findPublicPackages(root)) {
  const invalid = packages
    .filter(({ packageJson }) => !stableVersionPattern.test(packageJson.version))
    .map(({ packageJson }) => `${packageJson.name}@${packageJson.version}`);

  if (invalid.length > 0) {
    throw new Error(`Stable releases require stable semantic versions: ${invalid.join(", ")}.`);
  }

  assertNoPendingChangesets(root);
  return packages.map(({ packageJson }) => ({
    name: packageJson.name,
    version: packageJson.version,
  }));
}

export function readPendingChangesets(root = process.cwd()) {
  const changesetRoot = path.join(root, ".changeset");
  return readdirSync(changesetRoot)
    .filter((entry) => entry.endsWith(".md") && entry !== "README.md")
    .sort()
    .map((entry) => {
      const content = readFileSync(path.join(changesetRoot, entry), "utf8");
      const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);

      if (match === null) {
        throw new Error(`Invalid changeset frontmatter: ${entry}`);
      }

      const releases = [
        ...match[1].matchAll(/^["']?([^"':]+(?:\/[^"':]+)?)['"]?:\s*(patch|minor|major)\s*$/gm),
      ].map(([, name, bump]) => ({ name, bump }));

      if (releases.length === 0) {
        throw new Error(`Changeset ${entry} does not declare any releases.`);
      }

      return { id: entry.slice(0, -3), releases };
    });
}

export function assertNoPendingChangesets(root = process.cwd()) {
  const pending = readPendingChangesets(root);

  if (pending.length > 0) {
    throw new Error(
      `Pending changesets must be versioned first: ${pending.map(({ id }) => id).join(", ")}`,
    );
  }
}

export function assertReleasableChangesets(changesets, allowedPackages) {
  if (changesets.length === 0) {
    throw new Error("At least one changeset is required for a release.");
  }

  const majors = changesets.flatMap(({ id, releases }) =>
    releases.filter(({ bump }) => bump === "major").map(({ name }) => `${id}: ${name}`),
  );

  if (majors.length > 0) {
    throw new Error(
      `Major releases are prohibited: ${majors.join(", ")}. Use patch or minor changesets.`,
    );
  }

  if (allowedPackages !== undefined) {
    const unknown = changesets.flatMap(({ id, releases }) =>
      releases.filter(({ name }) => !allowedPackages.has(name)).map(({ name }) => `${id}: ${name}`),
    );

    if (unknown.length > 0) {
      throw new Error(`Changesets may only target public packages: ${unknown.join(", ")}`);
    }
  }
}

function isInitialStableGraduation({ type, oldVersion, newVersion }) {
  return type === undefined && Number(oldVersion.split(".")[0]) === 0 && newVersion === "1.0.0";
}

export function assertNoMajorReleases(releases) {
  const majors = releases.filter(
    (release) =>
      !isInitialStableGraduation(release) &&
      (release.type === "major" ||
        Number(release.newVersion.split(".")[0]) > Number(release.oldVersion.split(".")[0])),
  );

  if (majors.length > 0) {
    throw new Error(
      `Major releases are prohibited: ${majors
        .map(({ name, oldVersion, newVersion }) => `${name} ${oldVersion} -> ${newVersion}`)
        .join(", ")}. Check changesets and peer compatibility ranges.`,
    );
  }
}

export function resolveChangesetBin() {
  return fileURLToPath(import.meta.resolve("@changesets/cli/bin.js"));
}

export function readReleasePlan(root = process.cwd()) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "anvia-release-plan-"));
  const outputPath = path.join(tempDir, "status.json");
  try {
    const result = spawnSync(
      process.execPath,
      [resolveChangesetBin(), "status", "--output", outputPath],
      {
        cwd: root,
        encoding: "utf8",
        env: process.env,
      },
    );

    if (result.status !== 0) {
      throw new Error(`Unable to calculate releases: ${result.stderr || result.stdout}`);
    }

    const plan = readJson(outputPath);
    assertNoMajorReleases(plan.releases);
    return plan;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

export function assertNoMajorVersionChanges(root, baseRef) {
  const base = spawnSync("git", ["merge-base", "HEAD", baseRef], { cwd: root, encoding: "utf8" });

  if (base.status !== 0) throw new Error(`Unable to compare release versions with ${baseRef}.`);

  const releases = [];
  for (const { dir, packageJson } of findPublicPackages(root)) {
    const manifestPath = path
      .relative(root, path.join(dir, "package.json"))
      .split(path.sep)
      .join("/");
    const previous = spawnSync("git", ["show", `${base.stdout.trim()}:${manifestPath}`], {
      cwd: root,
      encoding: "utf8",
    });

    if (previous.status !== 0) {
      const exists = spawnSync("git", ["cat-file", "-e", `${base.stdout.trim()}:${manifestPath}`], {
        cwd: root,
      });

      if (exists.status === 0)
        throw new Error(`Unable to read previous manifest for ${packageJson.name}.`);

      continue;
    }

    releases.push({
      name: packageJson.name,
      oldVersion: JSON.parse(previous.stdout).version,
      newVersion: packageJson.version,
    });
  }
  assertNoMajorReleases(releases);
}

export function run(command, args, root = process.cwd()) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed.`);
  }
}

function findPackageDirs(dir) {
  const directories = [];
  for (const entry of readdirSync(dir).sort()) {
    if (entry === "node_modules") continue;

    const entryPath = path.join(dir, entry);

    if (!statSync(entryPath).isDirectory()) {
      continue;
    }

    if (existsSync(path.join(entryPath, "package.json"))) {
      directories.push(entryPath);
    } else {
      directories.push(...findPackageDirs(entryPath));
    }
  }
  return directories;
}

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { releasesReadyForTags } from "./publish-release-state.mjs";

const root = process.cwd();
const packagesRoot = path.join(root, "packages");
const registry = process.env.npm_config_registry ?? process.env.NPM_CONFIG_REGISTRY;
const publishedPackagesFile = process.env.PUBLISHED_PACKAGES_FILE;
const npmTag = readOption("--tag", process.env.NPM_TAG ?? "latest");
const skipGitTags =
  process.env.SKIP_GIT_TAGS === "true" || process.argv.includes("--skip-git-tags");

const packageDirs = findPackageDirs(packagesRoot);
const packages = packageDirs
  .map((dir) => ({ dir, packageJson: readPackageJson(dir) }))
  .filter((pkg) => pkg.packageJson.private !== true)
  .filter((pkg) => typeof pkg.packageJson.name === "string")
  .filter((pkg) => typeof pkg.packageJson.version === "string");

const packageNames = new Set(packages.map((pkg) => pkg.packageJson.name));
const sortedPackages = topologicalSort(packages, packageNames);
const published = [];
const alreadyPublished = [];
const failed = [];

for (const pkg of sortedPackages) {
  const { name, version, publishConfig } = pkg.packageJson;

  if (await isVersionPublished(name, version)) {
    console.warn(
      `${name} is not being published because version ${version} is already published on npm`,
    );
    alreadyPublished.push({ name, version });
    continue;
  }

  console.info(`Packing "${name}" at "${version}"`);
  const packedPackage = packPackage(pkg);

  if (packedPackage === undefined) {
    failed.push({ name, version });
    continue;
  }

  console.info(`Publishing "${name}" at "${version}"`);
  const args = [
    "publish",
    packedPackage.filename,
    "--access",
    publishConfig?.access ?? "public",
    "--tag",
    npmTag,
  ];
  const result = spawnSync("npm", args, {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });
  packedPackage.cleanup();

  if (result.status === 0) {
    const release = { name, version };
    published.push(release);
    continue;
  }

  failed.push({ name, version });
}

if (failed.length > 0) {
  console.error("packages failed to publish:");
  for (const pkg of failed) {
    console.error(`${pkg.name}@${pkg.version}`);
  }
  process.exit(1);
}

if (published.length > 0) {
  console.info("packages published successfully:");
  for (const pkg of published) {
    console.info(`${pkg.name}@${pkg.version}`);
  }
}

const releases = skipGitTags
  ? published
  : releasesReadyForTags(alreadyPublished, published, failed, recoverablePackageTags());

if (skipGitTags) {
  console.info("Skipping git tag creation.");
} else {
  createGitTags(releases);
}

writePublishedPackages(releases);

if (published.length === 0) {
  console.warn("No unpublished projects to publish");
}

function findPackageDirs(dir) {
  const entries = readdirSync(dir).sort();
  const dirs = [];
  for (const entry of entries) {
    const entryPath = path.join(dir, entry);

    if (!statSync(entryPath).isDirectory()) {
      continue;
    }

    if (existsSync(path.join(entryPath, "package.json"))) {
      dirs.push(entryPath);
      continue;
    }

    dirs.push(...findPackageDirs(entryPath));
  }
  return dirs;
}

function readPackageJson(dir) {
  return JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
}

function writePublishedPackages(releases) {
  if (publishedPackagesFile === undefined || publishedPackagesFile.length === 0) {
    return;
  }

  const filePath = path.resolve(root, publishedPackagesFile);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(releases, null, 2)}\n`);
}

function readOption(name, fallback) {
  const index = process.argv.indexOf(name);

  if (index === -1) {
    return fallback;
  }

  const value = process.argv[index + 1];

  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${name} requires a value`);
  }

  return value;
}

async function isVersionPublished(name, version) {
  const args = ["view", `${name}@${version}`, "version", "--json"];

  if (registry !== undefined && registry.length > 0) {
    args.push("--registry", registry);
  }

  const result = spawnSync("npm", args, {
    cwd: root,
    env: process.env,
    encoding: "utf8",
  });

  if (result.status === 0 && result.stdout.trim().length > 0) {
    return true;
  }

  const output = `${result.stdout}\n${result.stderr}`;

  if (output.includes("E404") || output.includes("No match found for version")) {
    return false;
  }

  console.error(output.trim());
  throw new Error(`Failed checking npm version for ${name}@${version}`);
}

function packPackage(pkg) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "anvia-publish-"));
  const cleanup = () => rmSync(tempDir, { recursive: true, force: true });
  const result = spawnSync("bun", ["pm", "pack", "--destination", tempDir, "--quiet"], {
    cwd: pkg.dir,
    env: process.env,
    encoding: "utf8",
  });

  if (result.error !== undefined || result.status !== 0) {
    if (result.error !== undefined) {
      process.stderr.write(`${result.error.message}\n`);
    }

    if (result.stdout) {
      process.stdout.write(result.stdout);
    }

    if (result.stderr) {
      process.stderr.write(result.stderr);
    }

    cleanup();
    return undefined;
  }

  try {
    const packedName = result.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1);
    const filename =
      packedName !== undefined && packedName.length > 0
        ? path.resolve(tempDir, packedName)
        : undefined;

    if (filename === undefined || !existsSync(filename)) {
      throw new Error("bun pm pack did not return a package filename");
    }

    return { filename, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

function createGitTags(releases) {
  for (const release of releases) {
    const tag = `${release.name}@${release.version}`;
    const existing = spawnSync("git", ["rev-parse", "--quiet", "--verify", `refs/tags/${tag}`], {
      cwd: root,
      encoding: "utf8",
    });

    if (existing.status === 0) {
      const taggedCommit = gitOutput(["rev-list", "-n", "1", tag]);
      const currentCommit = gitOutput(["rev-parse", "HEAD"]);

      if (taggedCommit !== currentCommit) {
        throw new Error(`${tag} already exists on ${taggedCommit}, not ${currentCommit}.`);
      }

      continue;
    }

    console.info("New tag:", tag);
    run("git", ["tag", tag], root);
  }
}

function recoverablePackageTags() {
  const currentResult = spawnSync("git", ["tag", "--points-at", "HEAD", "--list", "@anvia/*@*"], {
    cwd: root,
    encoding: "utf8",
  });

  if (currentResult.status !== 0) {
    throw new Error("Unable to list package tags on the current commit.");
  }

  const recoverable = new Set(currentResult.stdout.split(/\r?\n/).filter(Boolean));

  for (const pkg of packages) {
    const tag = `${pkg.packageJson.name}@${pkg.packageJson.version}`;

    if (!tagExists(tag) && packageManifestChangedAtHead(pkg.dir)) {
      recoverable.add(tag);
    }
  }
  return recoverable;
}

function tagExists(tag) {
  return (
    spawnSync("git", ["rev-parse", "--quiet", "--verify", `refs/tags/${tag}`], {
      cwd: root,
      stdio: "ignore",
    }).status === 0
  );
}

function packageManifestChangedAtHead(dir) {
  const relativeManifest = path.relative(root, path.join(dir, "package.json"));
  const result = spawnSync("git", ["diff", "--quiet", "HEAD^", "HEAD", "--", relativeManifest], {
    cwd: root,
    stdio: "ignore",
  });

  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`Unable to inspect the release history for ${relativeManifest}.`);
  }

  return result.status === 1;
}

function gitOutput(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });

  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed`);
  }

  return result.stdout.trim();
}

function topologicalSort(items, workspaceNames) {
  const itemByName = new Map(items.map((item) => [item.packageJson.name, item]));
  const visited = new Set();
  const visiting = new Set();
  const sorted = [];

  for (const item of items) {
    visit(item);
  }

  return sorted;

  function visit(item) {
    const name = item.packageJson.name;

    if (visited.has(name)) {
      return;
    }

    if (visiting.has(name)) {
      throw new Error(`Circular workspace dependency detected at ${name}`);
    }

    visiting.add(name);
    for (const dependency of workspaceDependencies(item.packageJson, workspaceNames)) {
      const dependencyItem = itemByName.get(dependency);

      if (dependencyItem !== undefined) {
        visit(dependencyItem);
      }
    }
    visiting.delete(name);
    visited.add(name);
    sorted.push(item);
  }
}

function workspaceDependencies(packageJson, workspaceNames) {
  return [
    ...Object.keys(packageJson.dependencies ?? {}),
    ...Object.keys(packageJson.peerDependencies ?? {}),
    ...Object.keys(packageJson.optionalDependencies ?? {}),
  ].filter((dependency) => workspaceNames.has(dependency));
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    env: process.env,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed`);
  }
}

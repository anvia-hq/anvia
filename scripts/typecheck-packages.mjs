import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.cwd();
const packagesDir = path.join(root, "packages");
let includeConsumers = false;

for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];

  if (arg === "--include-consumers") {
    includeConsumers = true;
    continue;
  }

  throw new Error(`Unknown option: ${arg}`);
}

const tsrsBin = resolveTsrsBin();
const workspacePackages = loadWorkspacePackages(packagesDir);

await ensureWorkspaceDeclarations(workspacePackages, includeConsumers);

const targets = workspacePackages.map(({ dir }) => ({
  label: path.relative(root, dir),
  cwd: dir,
  args: ["--noEmit"],
}));

targets.push({
  label: "packages/cli (registry)",
  cwd: path.join(packagesDir, "cli"),
  args: ["--project", "registry/tsconfig.json", "--noEmit"],
});

const concurrency = Math.max(1, Math.min(os.availableParallelism(), 8));
let cursor = 0;
const failures = [];

async function worker() {
  while (cursor < targets.length) {
    const target = targets[cursor];
    cursor += 1;

    const result = await runTsrs(target);

    if (result.code !== 0) {
      failures.push({ target, output: result.output });
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, () => worker()));

if (failures.length > 0) {
  for (const failure of failures) {
    process.stderr.write(`\n[typecheck:tsrs] ${failure.target.label} failed:\n${failure.output}`);
  }
  process.exit(1);
}

function loadWorkspacePackages(dirPath) {
  return readdirSync(dirPath)
    .sort()
    .map((entry) => path.join(dirPath, entry))
    .filter((dir) => statSync(dir).isDirectory() && existsSync(path.join(dir, "package.json")))
    .map((dir) => {
      const manifest = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
      return {
        dir,
        name: manifest.name,
        manifest,
        declaredTypes: collectDeclaredTypes(dir, manifest),
      };
    });
}

function loadConsumerManifests(packages, includeExtraConsumers) {
  const manifests = packages.map(({ manifest }) => manifest);

  if (!includeExtraConsumers) {
    return manifests;
  }

  const cookbookManifest = path.join(root, "cookbook", "package.json");

  if (existsSync(cookbookManifest)) {
    manifests.push(JSON.parse(readFileSync(cookbookManifest, "utf8")));
  }

  const testsDir = path.join(root, "tests");

  if (existsSync(testsDir)) {
    for (const group of readdirSync(testsDir).sort()) {
      const groupDir = path.join(testsDir, group);

      if (!statSync(groupDir).isDirectory()) {
        continue;
      }

      for (const entry of readdirSync(groupDir).sort()) {
        const manifestPath = path.join(groupDir, entry, "package.json");

        if (existsSync(manifestPath)) {
          manifests.push(JSON.parse(readFileSync(manifestPath, "utf8")));
        }
      }
    }
  }

  return manifests;
}

function collectDeclaredTypes(pkgDir, manifest) {
  const files = new Set();

  function visit(value) {
    if (!value) {
      return;
    }

    if (typeof value === "string") {
      if ((value.endsWith(".d.ts") || value.endsWith(".d.mts")) && !value.includes("*")) {
        files.add(path.resolve(pkgDir, value));
      }

      return;
    }

    if (typeof value === "object") {
      for (const nested of Object.values(value)) {
        visit(nested);
      }
    }
  }

  visit(manifest.types);
  visit(manifest.exports);
  return [...files];
}

function findMissingDependencyBuilds(packages, includeExtraConsumers) {
  const packageByName = new Map(
    packages.filter(({ name }) => typeof name === "string").map((pkg) => [pkg.name, pkg]),
  );
  const requiredNames = new Set();
  const dependencyFields = [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ];

  for (const manifest of loadConsumerManifests(packages, includeExtraConsumers)) {
    for (const field of dependencyFields) {
      const deps = manifest[field];

      if (!deps || typeof deps !== "object") {
        continue;
      }

      for (const depName of Object.keys(deps)) {
        if (packageByName.has(depName)) {
          requiredNames.add(depName);
        }
      }
    }
  }

  const missing = [];

  for (const name of [...requiredNames].sort()) {
    const pkg = packageByName.get(name);

    if (!pkg || typeof pkg.manifest.scripts?.build !== "string") {
      continue;
    }

    if (pkg.declaredTypes.some((filePath) => !existsSync(filePath))) {
      missing.push(name);
    }
  }

  return missing;
}

async function ensureWorkspaceDeclarations(packages, includeExtraConsumers) {
  const missing = findMissingDependencyBuilds(packages, includeExtraConsumers);

  if (missing.length === 0) {
    return;
  }

  const missingSet = new Set(missing);

  if (missingSet.has("@anvia/core")) {
    await runBunBuild(["@anvia/core"]);
  }

  const middle = missing.filter((name) => name !== "@anvia/core" && name !== "@anvia/studio");

  if (middle.length > 0) {
    await runBunBuild(middle);
  }

  if (missingSet.has("@anvia/studio")) {
    await runBunBuild(["@anvia/studio"]);
  }
}

function runBunBuild(packageNames) {
  const args = [...packageNames.flatMap((name) => ["--filter", name]), "build"];

  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("bun", args, {
      cwd: root,
      env: process.env,
      stdio: "inherit",
    });
    child.once("error", rejectPromise);
    child.once("close", (code) => {
      if (code === 0) {
        resolvePromise();
        return;
      }

      rejectPromise(
        new Error(
          `[typecheck:tsrs] failed to build missing workspace dependencies (${packageNames.join(", ")}) with exit code ${String(code ?? 1)}.`,
        ),
      );
    });
  });
}

function resolveTsrsBin() {
  const pkgPath = fileURLToPath(import.meta.resolve("tsrs/package.json"));
  return path.resolve(path.dirname(pkgPath), "bin/tsrs");
}

function runTsrs(target) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [tsrsBin, ...target.args], {
      cwd: target.cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.once("error", (error) => {
      resolvePromise({ code: 1, output: `${error.message}\n` });
    });
    child.once("close", (code) => {
      resolvePromise({ code: code ?? 1, output });
    });
  });
}

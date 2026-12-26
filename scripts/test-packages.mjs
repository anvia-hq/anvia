import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const packagesDir = path.join(root, "packages");
const excluded = new Set();
let concurrency = process.platform === "win32" ? 2 : 4;

for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];

  if (arg === "--exclude") {
    const value = process.argv[i + 1];

    if (value === undefined || value.startsWith("--")) {
      throw new Error("--exclude requires a package name.");
    }

    excluded.add(value);
    i += 1;
    continue;
  }

  if (arg === "--concurrency") {
    const value = process.argv[i + 1];
    const parsed = value === undefined ? Number.NaN : Number.parseInt(value, 10);

    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new Error(`--concurrency requires a positive integer (received ${String(value)}).`);
    }

    concurrency = parsed;
    i += 1;
    continue;
  }

  throw new Error(`Unknown option: ${arg}`);
}

const packages = readdirSync(packagesDir)
  .sort()
  .map((entry) => path.join(packagesDir, entry))
  .filter((dir) => statSync(dir).isDirectory() && existsSync(path.join(dir, "package.json")))
  .map((dir) => ({
    dir,
    manifest: JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")),
  }))
  .filter(
    ({ manifest }) =>
      typeof manifest.name === "string" &&
      typeof manifest.scripts?.test === "string" &&
      !excluded.has(manifest.name),
  );

const deferred = packages.filter(({ manifest }) => manifest.name === "@anvia/studio");
const primary = packages.filter(({ manifest }) => manifest.name !== "@anvia/studio");
const failures = [];

async function runBatch(batch) {
  let cursor = 0;

  async function worker() {
    while (cursor < batch.length) {
      const pkg = batch[cursor];
      cursor += 1;

      const startedAt = Date.now();
      const result = await runTest(pkg);
      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);

      if (result.code === 0) {
        process.stdout.write(`PASS ${pkg.manifest.name} (${elapsed}s)\n`);
      } else {
        process.stderr.write(`FAIL ${pkg.manifest.name} (${elapsed}s)\n`);
        failures.push({ name: pkg.manifest.name, output: result.output });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, batch.length) }, () => worker()));
}

await runBatch(primary);
await runBatch(deferred);

if (failures.length > 0) {
  for (const failure of failures) {
    process.stderr.write(`\n===== ${failure.name} =====\n${failure.output}`);
  }
  process.exitCode = 1;
}

function runTest(pkg) {
  return new Promise((resolvePromise) => {
    const child = spawn("bun", ["run", "test"], {
      cwd: pkg.dir,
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

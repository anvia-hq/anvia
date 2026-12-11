import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.cwd();
const packagesDir = path.join(root, "packages");
const tsrsBin = resolveTsrsBin();

const targets = readdirSync(packagesDir)
  .sort()
  .map((entry) => path.join(packagesDir, entry))
  .filter((dir) => statSync(dir).isDirectory() && existsSync(path.join(dir, "package.json")))
  .map((dir) => ({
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

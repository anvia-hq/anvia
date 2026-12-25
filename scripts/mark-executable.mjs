import { chmodSync, statSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  const { mode } = statSync(file);

  if (process.platform !== "win32") chmodSync(file, mode | 0o111);
}

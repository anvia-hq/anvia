import { chmodSync, existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

if (process.platform !== "darwin") {
  process.exit(0);
}

const bunStoreDir = path.join(process.cwd(), "node_modules", ".bun");

if (!existsSync(bunStoreDir)) {
  process.exit(0);
}

for (const entry of readdirSync(bunStoreDir)) {
  if (!entry.startsWith("node-pty@")) {
    continue;
  }

  const prebuildsDir = path.join(bunStoreDir, entry, "node_modules", "node-pty", "prebuilds");

  if (!existsSync(prebuildsDir)) {
    continue;
  }

  for (const target of readdirSync(prebuildsDir)) {
    if (!target.startsWith("darwin-")) {
      continue;
    }

    const helper = path.join(prebuildsDir, target, "spawn-helper");

    if (!existsSync(helper)) {
      continue;
    }

    const mode = statSync(helper).mode;

    if ((mode & 0o111) === 0) {
      chmodSync(helper, (mode & 0o777) | 0o111);
    }
  }
}

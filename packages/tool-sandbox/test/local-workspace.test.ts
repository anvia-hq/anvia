import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { LocalSandbox } from "../src/daemon/local-sandbox";

it("uses native workspace paths while keeping sandbox entries portable", async () => {
  const workdir = await mkdtemp(path.join(os.tmpdir(), "anvia workspace-"));
  const sandbox = new LocalSandbox({ workdir });
  try {
    const file = path.join(workdir, "nested", "file.txt");
    const data = new TextEncoder().encode("hello");
    await sandbox.writeFile({ path: file, data });
    expect(await sandbox.readFile({ path: "nested/file.txt" })).toEqual(data);
    expect(await sandbox.listFiles({ path: "nested" })).toMatchObject([
      { path: "nested/file.txt" },
    ]);
    await expect(
      sandbox.writeFile({ path: path.join(workdir, "..", "outside.txt"), data }),
    ).rejects.toThrow("cannot leave");
    const child = await sandbox.startProcess({
      command: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      cwd: "nested",
    });
    expect(await sandbox.stopProcess({ processId: child.id })).toMatchObject({ status: "stopped" });
  } finally {
    await sandbox.dispose();
    await rm(workdir, { recursive: true, force: true });
  }
});

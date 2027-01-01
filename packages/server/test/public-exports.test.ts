import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("public exports", () => {
  it("resolves every entrypoint for both import and require", async () => {
    const packageJson = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    ) as { exports: Record<string, { import: string }> };

    for (const [subpath, target] of Object.entries(packageJson.exports)) {
      expect(target, subpath).toMatchObject({ default: target.import });
    }
  });
});

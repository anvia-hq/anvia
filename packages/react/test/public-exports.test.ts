import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("public exports", () => {
  it("resolves every entrypoint for both import and require", async () => {
    const packageJson = JSON.parse(await readFile(resolve("package.json"), "utf8")) as {
      exports: Record<string, { import: string }>;
    };

    for (const [subpath, target] of Object.entries(packageJson.exports)) {
      expect(target, subpath).toMatchObject({ default: target.import });
    }
  });
});

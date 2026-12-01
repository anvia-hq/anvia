import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  closestRegistryItemName,
  createRegistryItem,
  inspectInstalledUiItems,
  registryItemNames,
  updateUiItems,
} from "../src";

const registryDirectory = join(import.meta.dirname, "../registry");

function createProject(
  options: { components?: boolean; paths?: Record<string, string[]> } = {},
): string {
  const cwd = mkdtempSync(join(tmpdir(), "anvia-update-"));
  writeFileSync(
    join(cwd, "components.json"),
    `${JSON.stringify({ aliases: { components: "@/components" } }, null, 2)}\n`,
  );
  writeFileSync(
    join(cwd, "tsconfig.json"),
    `${JSON.stringify(
      {
        compilerOptions: {
          paths: options.paths ?? { "@/components/*": ["./src/components/*"] },
        },
      },
      null,
      2,
    )}\n`,
  );

  if (options.components !== false) {
    mkdirSync(join(cwd, "src", "components", "anvia"), { recursive: true });
  }

  return cwd;
}

function installedPath(cwd: string, filename: string): string {
  return join(cwd, "src", "components", "anvia", filename);
}

function registryContent(filename: string): string {
  return readFileSync(join(registryDirectory, filename), "utf8");
}

function itemReport(cwd: string, name: "composer" | "markdown") {
  const report = inspectInstalledUiItems({ cwd, items: [name], registryDirectory });
  expect(report).toHaveLength(1);
  const item = report[0];

  if (item === undefined) {
    throw new Error("missing report item");
  }

  return item;
}

describe("closestRegistryItemName", () => {
  it("suggests near matches and ignores distant ones", () => {
    expect(closestRegistryItemName("thred")).toBe("thread");
    expect(closestRegistryItemName("compser")).toBe("composer");
    expect(closestRegistryItemName("completely-unrelated")).toBeUndefined();
  });
});

describe("inspectInstalledUiItems", () => {
  it("requires a configured project", () => {
    const cwd = mkdtempSync(join(tmpdir(), "anvia-update-"));

    try {
      expect(() => inspectInstalledUiItems({ cwd, registryDirectory })).toThrow("components.json");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("reports items as not installed in a fresh project", () => {
    const cwd = createProject();

    try {
      const report = inspectInstalledUiItems({ cwd, registryDirectory });
      expect(report).toHaveLength(registryItemNames.length);
      expect(report.every((item) => !item.installed && !item.complete)).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("resolves wildcard aliases even when declared in an extended tsconfig", () => {
    const cwd = mkdtempSync(join(tmpdir(), "anvia-update-extends-"));

    try {
      writeFileSync(
        join(cwd, "components.json"),
        `{ /* shadcn */ "aliases": { "components": "@/components", }, }\n`,
      );
      writeFileSync(
        join(cwd, "tsconfig.app.json"),
        `{ "compilerOptions": { "paths": { "@/*": ["./src/*"], }, }, }\n`,
      );
      writeFileSync(join(cwd, "tsconfig.json"), `{ "extends": "./tsconfig.app.json" }\n`);

      const report = inspectInstalledUiItems({ cwd, registryDirectory });
      expect(report[0]?.files[0]?.path).toBe(
        join(cwd, "src", "components", "anvia", "attachment.tsx"),
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("prefers exact and longest-prefix matches when resolving tsconfig paths", () => {
    const cwd = createProject({
      paths: {
        "@/*": ["./src/*"],
        "@/components/*": ["./src/ui/components/*"],
      },
    });

    try {
      const report = inspectInstalledUiItems({ cwd, registryDirectory });
      expect(report[0]?.files[0]?.path).toBe(
        join(cwd, "src", "ui", "components", "anvia", "attachment.tsx"),
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("resolves workspace @anvia/react and @anvia/rsi versions in source mode without manifests", () => {
    const reactItem = createRegistryItem("markdown", { registryDirectory });
    expect(reactItem.dependencies[0]).toMatch(/^@anvia\/react@\d+\.\d+\.\d+/);

    const rsiItem = createRegistryItem("rsi-console", { registryDirectory });
    expect(rsiItem.dependencies[0]).toMatch(/^@anvia\/rsi@\d+\.\d+\.\d+/);
  });

  it("detects up-to-date, modified, and missing files", () => {
    const cwd = createProject();

    try {
      writeFileSync(installedPath(cwd, "attachment.tsx"), registryContent("attachment.tsx"));
      writeFileSync(installedPath(cwd, "composer.tsx"), "// locally edited\n");

      const composer = itemReport(cwd, "composer");
      expect(composer.files.map((file) => [file.filename, file.status])).toEqual([
        ["attachment.tsx", "up-to-date"],
        ["composer.tsx", "modified"],
      ]);
      expect(composer.installed).toBe(true);
      expect(composer.complete).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("updateUiItems", () => {
  it("does not write anything without apply", async () => {
    const cwd = createProject();

    try {
      writeFileSync(installedPath(cwd, "markdown.tsx"), "// old\n");
      const { plan, result } = await updateUiItems({
        cwd,
        items: ["markdown"],
        registryDirectory,
      });
      expect(plan.changeCount).toBe(1);
      expect(result).toBeUndefined();
      expect(readFileSync(installedPath(cwd, "markdown.tsx"), "utf8")).toBe("// old\n");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("restores missing files of installed items only", async () => {
    const cwd = createProject();

    try {
      writeFileSync(installedPath(cwd, "attachment.tsx"), registryContent("attachment.tsx"));
      const { result } = await updateUiItems({
        cwd,
        items: ["composer", "markdown"],
        apply: true,
        registryDirectory,
      });
      expect(result?.created).toEqual([installedPath(cwd, "composer.tsx")]);
      expect(existsSync(installedPath(cwd, "markdown.tsx"))).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("writes shared files once across overlapping items", async () => {
    const cwd = createProject();

    try {
      writeFileSync(installedPath(cwd, "attachment.tsx"), "// locally edited\n");
      const { result } = await updateUiItems({
        cwd,
        items: ["composer", "message", "thread"],
        apply: true,
        registryDirectory,
      });
      const written = [...(result?.created ?? []), ...(result?.updated ?? [])];
      expect(written.filter((path) => path.endsWith("attachment.tsx"))).toHaveLength(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("writes shared rsi-diff.tsx once across overlapping RSI items", async () => {
    const cwd = createProject();

    try {
      writeFileSync(installedPath(cwd, "rsi-diff.tsx"), "// locally edited\n");
      const { result } = await updateUiItems({
        cwd,
        items: ["rsi-approvals", "rsi-console"],
        apply: true,
        registryDirectory,
      });
      const written = [...(result?.created ?? []), ...(result?.updated ?? [])];
      expect(written.filter((path) => path.endsWith("rsi-diff.tsx"))).toHaveLength(1);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

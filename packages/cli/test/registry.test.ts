import { join } from "node:path";
import { registryItemSchema } from "shadcn/schema";
import { describe, expect, it } from "vitest";

import { createRegistryItem, registryCatalog, registryItemNames } from "../src";

const registryDirectory = join(import.meta.dirname, "../registry");

describe("Anvia component registry", () => {
  it.each(registryItemNames)("creates a valid %s registry item", (name) => {
    const entry = registryCatalog[name];
    const expectedPackage = entry.packageKey === "rsi" ? "@anvia/rsi@1.2.3" : "@anvia/react@1.2.3";
    const item = createRegistryItem(name, {
      packageVersion: "1.2.3",
      registryDirectory,
    });

    expect(registryItemSchema.safeParse(item).success).toBe(true);
    expect(item.dependencies).toContain(expectedPackage);
    expect(item.files.every((file) => file.target.startsWith("@components/anvia/"))).toBe(true);

    if (entry.requiresZod) {
      expect(item.dependencies.some((dep) => dep === "zod" || dep.startsWith("zod@"))).toBe(true);
    } else {
      expect(item.dependencies.some((dep) => dep === "zod" || dep.startsWith("zod@"))).toBe(false);
    }

    if (entry.packageKey === "rsi") {
      expect(item.dependencies).not.toContain("@anvia/react@1.2.3");

      const seenBasenames = new Set<string>();

      for (const file of item.files) {
        expect(file.content.startsWith('"use client";')).toBe(true);
        expect(file.content).not.toMatch(/from\s+["']node:/);

        const basename =
          file.path
            .split("/")
            .pop()
            ?.replace(/\.tsx$/, "") ?? "";
        const relativeImports = [...file.content.matchAll(/from\s+["']\.\/([^"']+)["']/g)].map(
          (match) => match[1]!.replace(/\.tsx?$/, ""),
        );

        for (const target of relativeImports) {
          expect(seenBasenames.has(target)).toBe(true);
        }

        seenBasenames.add(basename);
      }
    }
  });
});

export const memoryBackendNames = ["sqlite", "postgres", "drizzle", "prisma"] as const;

export type MemoryBackendName = (typeof memoryBackendNames)[number];

export type PrismaMajorVersion = "7" | "8";

export type SchemaPlacementMode = "separate" | "append";

export type MemoryBackendCatalogEntry = {
  name: MemoryBackendName;
  label: string;
  packageName: string;
  description: string;
};

export const memoryBackendCatalog: Record<MemoryBackendName, MemoryBackendCatalogEntry> = {
  sqlite: {
    name: "sqlite",
    label: "SQLite",
    packageName: "@anvia/memory-sqlite",
    description: "Zero-infrastructure local SQLite memory via Node.js node:sqlite or Bun.",
  },
  postgres: {
    name: "postgres",
    label: "PostgreSQL",
    packageName: "@anvia/memory-postgres",
    description: "Direct PostgreSQL session memory managed with a connection string or pg pool.",
  },
  drizzle: {
    name: "drizzle",
    label: "Drizzle (PostgreSQL)",
    packageName: "@anvia/memory-drizzle",
    description: "Session memory tables integrated with your existing Drizzle ORM schema.",
  },
  prisma: {
    name: "prisma",
    label: "Prisma (v7 / v8)",
    packageName: "@anvia/memory-prisma",
    description: "Session memory models integrated with your existing Prisma 7 or Prisma 8 setup.",
  },
};

export function isMemoryBackendName(value: string): value is MemoryBackendName {
  return (memoryBackendNames as readonly string[]).includes(value);
}

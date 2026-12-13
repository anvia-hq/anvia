import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@anvia/client/durable": fileURLToPath(new URL("../client/src/durable.ts", import.meta.url)),
      "@anvia/core/internal/agent": fileURLToPath(
        new URL("../core/src/internal/agent.ts", import.meta.url),
      ),
      "@anvia/client": fileURLToPath(new URL("../client/src/index.ts", import.meta.url)),
      "@anvia/core/agent/interactions": fileURLToPath(
        new URL("../core/src/agent/interactions/index.ts", import.meta.url),
      ),
      "@anvia/core/agent": fileURLToPath(new URL("../core/src/agent/index.ts", import.meta.url)),
      "@anvia/core/completion": fileURLToPath(
        new URL("../core/src/completion/index.ts", import.meta.url),
      ),
      "@anvia/core/context": fileURLToPath(
        new URL("../core/src/context/index.ts", import.meta.url),
      ),
      "@anvia/core/guardrails": fileURLToPath(
        new URL("../core/src/guardrails/index.ts", import.meta.url),
      ),
      "@anvia/core/observability": fileURLToPath(
        new URL("../core/src/observability/index.ts", import.meta.url),
      ),
      "@anvia/core/memory": fileURLToPath(new URL("../core/src/memory/index.ts", import.meta.url)),
      "@anvia/core/ui": fileURLToPath(new URL("../core/src/ui/index.ts", import.meta.url)),
      "@anvia/core": fileURLToPath(new URL("../core/src/index.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    /**
     * durable-client-backend.test.ts waits on a separate worker polling a PGlite-backed store. That
     * is real async work, not a unit call, so give it the same budget the durable package uses
     * instead of the 5s default that makes this file fail under a loaded runner.
     */
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      thresholds: {
        branches: 85,
        functions: 85,
        lines: 85,
        statements: 85,
      },
    },
  },
});

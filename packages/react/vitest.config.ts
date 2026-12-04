import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@anvia/client/durable-chat": fileURLToPath(
        new URL("../client/src/durable-chat.ts", import.meta.url),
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
      "@anvia/core/memory": fileURLToPath(new URL("../core/src/memory/index.ts", import.meta.url)),
      "@anvia/core/ui": fileURLToPath(new URL("../core/src/ui/index.ts", import.meta.url)),
      "@anvia/core": fileURLToPath(new URL("../core/src/index.ts", import.meta.url)),
      "@anvia/graph": fileURLToPath(new URL("../graph/src/index.ts", import.meta.url)),
    },
  },
  test: {
    environment: "happy-dom",
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      thresholds: {
        branches: 75,
        functions: 80,
        lines: 80,
        statements: 80,
      },
    },
  },
});

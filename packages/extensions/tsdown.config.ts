import { defineConfig, type UserConfig } from "tsdown";

const shared: UserConfig = {
  format: ["esm"],
  sourcemap: true,
  fixedExtension: false,
};

export default defineConfig([
  {
    ...shared,
    entry: ["src/**/*.ts"],
    unbundle: true,
    dts: false,
    clean: true,
  },
  {
    ...shared,
    entry: [
      "src/index.ts",
      "src/tools/index.ts",
      "src/tools/web-search/index.ts",
      "src/tools/tavily/index.ts",
      "src/tools/web-fetch/index.ts",
      "src/tools/fs/index.ts",
      "src/tools/shell/index.ts",
      "src/tools/git/index.ts",
      "src/tools/datetime/index.ts",
      "src/tools/weather/index.ts",
      "src/tools/scratchpad/index.ts",
      "src/tools/math/index.ts",
      "src/tools/http/index.ts",
      "src/tools/todo/index.ts",
      "src/tools/reasoning/index.ts",
      "src/tools/user-feedback/index.ts",
      "src/tools/sql/index.ts",
      "src/tools/code-interpreter/index.ts",
      "src/tools/email/index.ts",
      "src/tools/youtube/index.ts",
      "src/tools/web-crawl/index.ts",
      "src/tools/exa/index.ts",
      "src/tools/twelve-data/index.ts",
      "src/tools/alpha-vantage/index.ts",
      "src/tools/arxiv/index.ts",
      "src/tools/ui/index.ts",
      "src/tools/wikipedia/index.ts",
      "src/guardrails/index.ts",
      "src/middlewares/index.ts",
      "src/hooks/index.ts",
    ],
    dts: { emitDtsOnly: true },
    clean: false,
  },
]);

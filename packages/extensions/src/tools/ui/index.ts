import { type AnyTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import {
  createComposeUITool,
  createUITool,
  defineComposeUITool,
  showChart,
  showTable,
} from "@anvia/core/ui";

export type UIToolName = "show_chart" | "show_table" | "compose_ui";

export type UIOptions = ToolkitOptions<UIToolName> & {
  /** Include the Level 2 `compose_ui` layout tool alongside `show_chart` and `show_table`. */
  compose?: boolean | undefined;
};

const DEFAULT_INSTRUCTIONS =
  "Use UI tools (`show_chart`, `show_table`) when visual charts or structured tables communicate data more clearly than prose. Do not repeat the full chart or table data in text after rendering it.";

const COMPOSE_INSTRUCTIONS =
  "Use UI tools (`show_chart`, `show_table`, `compose_ui`) when visual charts, tables, or multi-widget composed layouts communicate data more clearly than prose. Do not repeat the full widget data in text after rendering it.";

export function ui(options: UIOptions = {}): Toolkit {
  const showChartTool = createUITool(showChart);
  const showTableTool = createUITool(showTable);
  const tools: AnyTool[] = [showChartTool, showTableTool];
  const includeCompose =
    options.compose === true ||
    (options.compose !== false && options.include?.includes("compose_ui") === true);

  if (includeCompose) {
    const composeDefinition = defineComposeUITool({ components: [showChart, showTable] });
    tools.push(createComposeUITool(composeDefinition));
  }

  const toolkitOptions: ToolkitOptions<UIToolName> = {
    instructions:
      options.instructions ?? (includeCompose ? COMPOSE_INSTRUCTIONS : DEFAULT_INSTRUCTIONS),
  };

  if (options.include !== undefined) toolkitOptions.include = options.include;

  if (options.exclude !== undefined) toolkitOptions.exclude = options.exclude;

  if (options.prefix !== undefined) toolkitOptions.prefix = options.prefix;

  if (options.requiresApproval !== undefined) {
    toolkitOptions.requiresApproval = options.requiresApproval;
  }

  if (options.timeoutMs !== undefined) {
    toolkitOptions.timeoutMs = options.timeoutMs;
  }

  return createToolkit(
    {
      name: "ui",
      tools,
    },
    toolkitOptions,
  );
}

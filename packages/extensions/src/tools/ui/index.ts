import { createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { createUITool, showChart, showTable } from "@anvia/core/ui";

export type UIToolName = "show_chart" | "show_table";

export type UIOptions = ToolkitOptions<UIToolName>;

const DEFAULT_INSTRUCTIONS =
  "Use UI tools (`show_chart`, `show_table`) when visual charts or structured tables communicate data more clearly than prose. Do not repeat the full chart or table data in text after rendering it.";

export function ui(options: UIOptions = {}): Toolkit {
  const showChartTool = createUITool(showChart);
  const showTableTool = createUITool(showTable);

  const toolkitOptions: ToolkitOptions<UIToolName> = {
    instructions: options.instructions ?? DEFAULT_INSTRUCTIONS,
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
      tools: [showChartTool, showTableTool],
    },
    toolkitOptions,
  );
}

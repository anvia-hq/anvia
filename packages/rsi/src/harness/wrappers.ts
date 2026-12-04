import {
  createVectorContext,
  type AgentMemoryOptions,
  type AgentToolInput,
  type CreateHybridVectorContextOptions,
  type CreateVectorContextOptions,
  type VectorContext,
} from "@anvia/core/agent";
import type { McpServer } from "@anvia/core/mcp";
import type { SkillSet } from "@anvia/core/skills";
import { createTool, isToolkit, type AnyTool, type Toolkit } from "@anvia/core/tool";
import { z } from "zod";
import type {
  RsiCompactionConfig,
  RsiRetrievalConfig,
  RsiSkillsDeliveryMode,
  RsiVirtualSkill,
} from "../types.js";

/** Default tool name used when `evolvable.skills.delivery` is set to `"tool"`. */
export const DEFAULT_RSI_SKILLS_TOOL_NAME = "read_rsi_skill";

function isAnyTool(input: AgentToolInput): input is AnyTool {
  return (
    typeof input === "object" &&
    input !== null &&
    "name" in input &&
    typeof input.name === "string" &&
    "definition" in input &&
    typeof input.definition === "function" &&
    "call" in input &&
    typeof input.call === "function"
  );
}

/** Extracts tool names from direct tools and toolkits that support description wrapping. */
export function extractToolNames(inputs: readonly AgentToolInput[] | undefined): readonly string[] {
  const names: string[] = [];

  for (const input of inputs ?? []) {
    if (isToolkit(input)) {
      for (const tool of input.tools) {
        names.push(tool.name);
      }

      continue;
    }

    if (isAnyTool(input)) {
      names.push(input.name);
    }
  }

  return names;
}

/**
 * Extracts all tool names across every `Agent` tool source (`AnyTool`, `Toolkit`, `ToolIndex`,
 * `ProviderTool`, `SkillSet.tools`, and `McpServer.tools`) for collision detection.
 */
export function extractAllAgentToolNames(options: {
  readonly tools?: readonly AgentToolInput[] | undefined;
  readonly skills?: SkillSet | undefined;
  readonly mcpServers?: readonly McpServer[] | undefined;
}): readonly string[] {
  const names: string[] = [];

  for (const input of options.tools ?? []) {
    if (isToolkit(input)) {
      for (const tool of input.tools) {
        names.push(tool.name);
      }

      continue;
    }

    if (typeof input === "object" && input !== null && "kind" in input) {
      if (input.kind === "tool-index" && "tools" in input && Array.isArray(input.tools)) {
        for (const tool of input.tools) {
          if (
            typeof tool === "object" &&
            tool !== null &&
            "name" in tool &&
            typeof tool.name === "string"
          ) {
            names.push(tool.name);
          }
        }

        continue;
      }

      if (input.kind === "provider" && "name" in input && typeof input.name === "string") {
        names.push(input.name);
        continue;
      }
    }

    if (isAnyTool(input)) {
      names.push(input.name);
    }
  }

  for (const tool of options.skills?.tools ?? []) {
    names.push(tool.name);
  }

  for (const server of options.mcpServers ?? []) {
    for (const tool of server.tools) {
      names.push(tool.name);
    }
  }

  return names;
}

/** Wraps an individual `@anvia/core` tool so its model-facing description uses the evolved override. */
export function wrapToolWithDescription(tool: AnyTool, description: string): AnyTool {
  const wrapped: AnyTool = {
    name: tool.name,
    async definition(prompt: string) {
      const base = await tool.definition(prompt);
      return {
        ...base,
        description,
      };
    },
    call(args, context) {
      return tool.call(args, context);
    },
  };

  if (tool.requiresApproval !== undefined) {
    const requiresApproval =
      typeof tool.requiresApproval === "function"
        ? tool.requiresApproval.bind(tool)
        : tool.requiresApproval;
    Object.defineProperty(wrapped, "requiresApproval", {
      value: requiresApproval,
      enumerable: true,
      configurable: false,
    });
  }

  if (tool.parseInput !== undefined) {
    const parseInput = tool.parseInput.bind(tool);
    Object.defineProperty(wrapped, "parseInput", {
      value: parseInput,
      enumerable: true,
      configurable: false,
    });
  }

  if (tool.requiresResponse !== undefined) {
    Object.defineProperty(wrapped, "requiresResponse", {
      value: tool.requiresResponse,
      enumerable: true,
      configurable: false,
    });
  }

  if (tool.parseOutput !== undefined) {
    const parseOutput = tool.parseOutput.bind(tool);
    Object.defineProperty(wrapped, "parseOutput", {
      value: parseOutput,
      enumerable: true,
      configurable: false,
    });
  }

  for (const symbol of Object.getOwnPropertySymbols(tool)) {
    const descriptor = Object.getOwnPropertyDescriptor(tool, symbol);

    if (descriptor !== undefined) {
      Object.defineProperty(wrapped, symbol, descriptor);
    }
  }

  return wrapped;
}

/** Applies evolved tool description overrides across plain tools and toolkits without mutating originals. */
export function applyToolDescriptionOverrides(
  inputs: readonly AgentToolInput[] | undefined,
  overrides: Readonly<Record<string, string>> | undefined,
): readonly AgentToolInput[] | undefined {
  if (inputs === undefined || overrides === undefined || Object.keys(overrides).length === 0) {
    return inputs;
  }

  return inputs.map((input): AgentToolInput => {
    if (isToolkit(input)) {
      let changed = false;
      const nextTools = input.tools.map((tool) => {
        const override = Object.hasOwn(overrides, tool.name) ? overrides[tool.name] : undefined;

        if (override === undefined) return tool;

        changed = true;
        return wrapToolWithDescription(tool, override);
      });

      if (!changed) return input;

      const wrappedToolkit: Toolkit = {
        kind: "toolkit",
        name: input.name,
        tools: nextTools,
        instructions: input.instructions,
      };
      return wrappedToolkit;
    }

    if (isAnyTool(input)) {
      const override = Object.hasOwn(overrides, input.name) ? overrides[input.name] : undefined;

      if (override !== undefined) {
        return wrapToolWithDescription(input, override);
      }
    }

    return input;
  });
}

/** Rebuilds a `VectorContext` with evolved retrieval bounds while keeping store, model, and filter intact. */
export function applyRetrievalOverrides<T>(
  base: VectorContext<T>,
  override: RsiRetrievalConfig | undefined,
): VectorContext<T> {
  if (override === undefined) return base;

  const topK = override.topK ?? base.topK;
  const minScore = override.minScore ?? base.minScore;
  const candidateTopK = override.candidateTopK ?? base.candidateTopK;

  if ("models" in base && base.models !== undefined) {
    const hybridOptions: CreateHybridVectorContextOptions<T> = {
      store: base.store,
      models: base.models,
      topK,
      minScore,
      candidateTopK,
      filter: base.filter,
      fusion: base.fusion,
      retries: base.retries,
    };

    if (base.rerank !== undefined) {
      hybridOptions.rerank = base.rerank;
    }

    if (base.format !== undefined) {
      hybridOptions.format = base.format;
    }

    return createVectorContext<T>(hybridOptions);
  }

  const denseBase = base as Extract<VectorContext<T>, { model: unknown }>;
  const denseOptions: CreateVectorContextOptions<T> = {
    store: denseBase.store,
    model: denseBase.model,
    topK,
    minScore,
    candidateTopK,
    filter: denseBase.filter,
    retries: denseBase.retries,
  };

  if (denseBase.rerank !== undefined) {
    denseOptions.rerank = denseBase.rerank;
  }

  if (denseBase.format !== undefined) {
    denseOptions.format = denseBase.format;
  }

  return createVectorContext<T>(denseOptions);
}

/** Appends a non-empty instruction section to base instructions separated by a blank line. */
export function appendInstructionsSection(
  baseInstructions: string | undefined,
  section: string | undefined,
): string | undefined {
  if (section === undefined || section.trim().length === 0) {
    return baseInstructions;
  }

  if (baseInstructions === undefined || baseInstructions.trim().length === 0) {
    return section;
  }

  return `${baseInstructions}\n\n${section}`;
}

/**
 * Renders virtual RSI skills into agent instructions: either full playbooks (`"instructions"`)
 * or a compact on-demand index pointing to the lazy skill reader tool (`"tool"`).
 */
export function mergeVirtualSkillsIntoInstructions(
  baseInstructions: string | undefined,
  skills: readonly RsiVirtualSkill[] | undefined,
  options?: {
    readonly delivery?: RsiSkillsDeliveryMode | undefined;
    readonly toolName?: string | undefined;
  },
): string | undefined {
  if (skills === undefined || skills.length === 0) {
    return baseInstructions;
  }

  if (options?.delivery === "tool") {
    const toolName = options.toolName ?? DEFAULT_RSI_SKILLS_TOOL_NAME;
    const indexLines = skills.map((skill) => `- ${skill.name}: ${skill.description}`);
    const indexBlock = `<rsi_skills_index>\nCall tool "${toolName}" with the exact skill name when you need a playbook's full instructions:\n${indexLines.join("\n")}\n</rsi_skills_index>`;
    return appendInstructionsSection(baseInstructions, indexBlock);
  }

  const sections = skills.map(
    (skill) => `### Skill: ${skill.name}\n${skill.description}\n\n${skill.instructions}`,
  );
  const playbook = `<rsi_skills>\n${sections.join("\n\n")}\n</rsi_skills>`;
  return appendInstructionsSection(baseInstructions, playbook);
}

/** Builds the lazy on-demand reader tool for `evolvable.skills.delivery = "tool"`. */
export function createVirtualSkillsTool(
  skills: readonly RsiVirtualSkill[],
  toolName = DEFAULT_RSI_SKILLS_TOOL_NAME,
): AnyTool {
  const byName = new Map<string, RsiVirtualSkill>();

  for (const skill of skills) {
    byName.set(skill.name, skill);
  }

  return createTool({
    name: toolName,
    description:
      "Load the full procedural instructions for an available RSI skill listed in <rsi_skills_index>.",
    inputSchema: z.object({
      name: z.string().min(1).describe("Exact skill name to read."),
    }),
    handler({ name }) {
      const skill = byName.get(name);

      if (skill === undefined) {
        const available = [...byName.keys()].join(", ");
        return {
          found: false,
          error: `Unknown RSI skill "${name}". Available skills: ${available || "none"}.`,
        };
      }

      return {
        found: true,
        name: skill.name,
        description: skill.description,
        instructions: skill.instructions,
      };
    },
  });
}

/** Applies bounded compaction overrides to `AgentMemoryOptions` without altering the underlying store. */
export function applyCompactionOverrides(
  memory: AgentMemoryOptions | undefined,
  override: RsiCompactionConfig | undefined,
): AgentMemoryOptions | undefined {
  if (memory === undefined || override === undefined) {
    return memory;
  }

  const baseCompaction = memory.compaction;

  if (baseCompaction === undefined) {
    return memory;
  }

  const nextTrigger =
    override.afterTokens !== undefined
      ? { afterTokens: override.afterTokens }
      : baseCompaction.trigger;
  let nextRetention = baseCompaction.retention;

  if (override.recentTurns !== undefined) {
    nextRetention = {
      recentTurns: override.recentTurns,
      recentToolTurns: baseCompaction.retention?.recentToolTurns,
    };
  } else if (override.recentTokens !== undefined) {
    nextRetention = {
      recentTokens: override.recentTokens,
      recentToolTurns: baseCompaction.retention?.recentToolTurns,
    };
  }

  return {
    ...memory,
    compaction: {
      ...baseCompaction,
      trigger: nextTrigger,
      retention: nextRetention,
    },
  };
}

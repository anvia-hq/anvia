import {
  createVectorContext,
  type AgentMemoryOptions,
  type AgentToolInput,
  type CreateHybridVectorContextOptions,
  type CreateVectorContextOptions,
  type VectorContext,
} from "@anvia/core/agent";
import { isToolkit, type AnyTool, type Toolkit } from "@anvia/core/tool";
import type { RsiCompactionConfig, RsiRetrievalConfig, RsiVirtualSkill } from "../types.js";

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

/** Extracts all concrete tool names registered across direct tools and toolkits. */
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

/** Renders virtual RSI skills as a structured playbook section appended to agent instructions. */
export function mergeVirtualSkillsIntoInstructions(
  baseInstructions: string | undefined,
  skills: readonly RsiVirtualSkill[] | undefined,
): string | undefined {
  if (skills === undefined || skills.length === 0) {
    return baseInstructions;
  }

  const sections = skills.map(
    (skill) => `### Skill: ${skill.name}\n${skill.description}\n\n${skill.instructions}`,
  );
  const playbook = `<rsi_skills>\n${sections.join("\n\n")}\n</rsi_skills>`;

  if (baseInstructions === undefined || baseInstructions.trim().length === 0) {
    return playbook;
  }

  return `${baseInstructions}\n\n${playbook}`;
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

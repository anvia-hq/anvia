import {
  Agent,
  type AgentContextInput,
  type AgentOptions,
  type AgentToolInput,
} from "@anvia/core/agent";
import type {
  CompletionControlValues,
  CompletionModel,
  CompletionModelControlsOf,
} from "@anvia/core/completion";
import type { AgentObservabilityOptions } from "@anvia/core/observability";
import type { SkillSet } from "@anvia/core/skills";
import type { AnyTool } from "@anvia/core/tool";
import { RsiBoundsError } from "../errors.js";
import type {
  DefineEvolvableAgentOptions,
  EvolvableAgentHarness,
  HarnessBuildAgentOverrides,
  HarnessConfig,
  HarnessPatch,
  RsiCustomSurfaceAgentContribution,
} from "../types.js";
import { isCustomCollectionSurface } from "./custom.js";
import {
  applyHarnessPatch,
  assertValidEvolvableSpec,
  buildInitialHarnessConfig,
  computeSkeletonHash,
  describeEvolvableBounds,
  diffHarnessConfigs,
  validateHarnessConfig,
} from "./schema.js";
import {
  DEFAULT_RSI_SKILLS_TOOL_NAME,
  appendInstructionsSection,
  applyCompactionOverrides,
  applyRetrievalOverrides,
  applyToolDescriptionOverrides,
  createVirtualSkillsTool,
  extractAllAgentToolNames,
  extractToolNames,
  mergeVirtualSkillsIntoInstructions,
} from "./wrappers.js";

function mergeObservability(
  base: AgentObservabilityOptions | undefined,
  extra: AgentObservabilityOptions | undefined,
): AgentObservabilityOptions | undefined {
  if (base === undefined) return extra;

  if (extra === undefined) return base;

  return {
    observers: {
      ...base.observers,
      ...extra.observers,
    },
    primaryTrace: base.primaryTrace ?? extra.primaryTrace,
    errorPolicy: base.errorPolicy ?? extra.errorPolicy,
    onObserverError: base.onObserverError ?? extra.onObserverError,
  };
}

/**
 * Declares an evolvable production agent harness with a hard separation between the
 * code-owned immutable runtime skeleton and the bounded evolvable surface.
 */
export function defineEvolvableAgent<
  Output = string,
  Models extends Readonly<Record<string, CompletionModel>> = Readonly<
    Record<string, CompletionModel>
  >,
  ContextDocument = unknown,
  RetrievalKey extends string = string,
>(
  options: DefineEvolvableAgentOptions<Output, Models, ContextDocument, RetrievalKey>,
): EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey> {
  if (options.id.trim().length === 0) {
    throw new RsiBoundsError("Agent id must be a non-empty string.", ["id must not be blank."]);
  }

  const modelKeys = Object.keys(options.models);

  if (modelKeys.length === 0) {
    throw new RsiBoundsError("At least one completion model must be provided in `models`.", [
      "models catalog is empty.",
    ]);
  }

  const modelKeySet = new Set(modelKeys);
  const retrievalKeys = Object.keys(options.retrievalContext ?? {});
  const retrievalKeySet = new Set(retrievalKeys);
  const toolNames = extractToolNames(options.tools);
  const toolNameSet = new Set(toolNames);
  const allStaticToolNames = extractAllAgentToolNames({
    tools: options.tools,
    skills: options.skills,
    mcpServers: options.mcpServers,
  });
  const allStaticToolNameSet = new Set(allStaticToolNames);

  if (options.defaultModel !== undefined && !modelKeySet.has(options.defaultModel)) {
    throw new RsiBoundsError(`defaultModel "${options.defaultModel}" is not present in models.`, [
      `Unknown defaultModel "${options.defaultModel}".`,
    ]);
  }

  const skillsDelivery = options.evolvable.skills?.delivery ?? "instructions";
  const skillsToolName = options.evolvable.skills?.toolName ?? DEFAULT_RSI_SKILLS_TOOL_NAME;

  if (skillsDelivery === "tool" && allStaticToolNameSet.has(skillsToolName)) {
    throw new RsiBoundsError(
      `evolvable.skills.toolName "${skillsToolName}" collides with a registered tool.`,
      [`Duplicate tool name "${skillsToolName}".`],
    );
  }

  const allowedDescriptionTools = new Set(toolNameSet);

  if (skillsDelivery === "tool") {
    allowedDescriptionTools.add(skillsToolName);
  }

  if (options.evolvable.toolDescriptions !== undefined) {
    const missing = options.evolvable.toolDescriptions.allow.filter(
      (name) => !allowedDescriptionTools.has(name),
    );

    if (missing.length > 0) {
      throw new RsiBoundsError(
        "evolvable.toolDescriptions.allow references unregistered tools.",
        missing.map((name) => `Unknown tool "${name}".`),
      );
    }
  }

  if (options.evolvable.compaction !== undefined && options.memory?.compaction === undefined) {
    throw new RsiBoundsError(
      "evolvable.compaction requires options.memory.compaction to be configured.",
      ["options.memory.compaction is missing."],
    );
  }

  assertValidEvolvableSpec(options.evolvable, modelKeySet, retrievalKeySet);

  const initialConfig = validateHarnessConfig(
    options.evolvable,
    buildInitialHarnessConfig(options.evolvable),
  );
  const skeletonHash = computeSkeletonHash(options, toolNames);
  const fallbackModelKey = (options.evolvable.model?.initial ??
    options.defaultModel ??
    modelKeys[0]) as Extract<keyof Models, string>;

  return {
    id: options.id,
    skeletonHash,
    evolvable: options.evolvable,
    initialConfig,
    validateConfig(config: HarnessConfig): HarnessConfig {
      return validateHarnessConfig(options.evolvable, config);
    },
    applyPatch(base: HarnessConfig, patch: HarnessPatch): HarnessConfig {
      return applyHarnessPatch(options.evolvable, base, patch);
    },
    diff(before: HarnessConfig, after: HarnessConfig) {
      return diffHarnessConfigs(before, after);
    },
    describeBounds() {
      return describeEvolvableBounds(options.evolvable);
    },
    buildAgent(
      config: HarnessConfig,
      overrides?: HarnessBuildAgentOverrides,
    ): Agent<Output, Models[keyof Models], ContextDocument> {
      const validated = validateHarnessConfig(options.evolvable, config);
      const selectedModelKey = (validated.model ?? fallbackModelKey) as Extract<
        keyof Models,
        string
      >;
      const model = Object.hasOwn(options.models, selectedModelKey)
        ? options.models[selectedModelKey]
        : undefined;

      if (model === undefined) {
        throw new RsiBoundsError(`Resolved model key "${selectedModelKey}" does not exist.`, [
          `Unknown model "${selectedModelKey}".`,
        ]);
      }

      const rawInstructions = validated.instructions ?? options.instructions;
      let instructions = mergeVirtualSkillsIntoInstructions(rawInstructions, validated.skills, {
        delivery: skillsDelivery,
        toolName: skillsToolName,
      });
      const contextItems: AgentContextInput<ContextDocument>[] = [...(options.context ?? [])];
      const combinedTools: AgentToolInput[] = [...(options.tools ?? [])];

      const hasVirtualSkillsTool =
        skillsDelivery === "tool" && validated.skills !== undefined && validated.skills.length > 0;

      if (hasVirtualSkillsTool) {
        combinedTools.push(createVirtualSkillsTool(validated.skills!, skillsToolName));
      }

      if (options.evolvable.custom !== undefined) {
        for (const key of Object.keys(options.evolvable.custom).sort()) {
          const surface = options.evolvable.custom[key];

          if (surface?.apply === undefined) {
            continue;
          }

          let surfaceValue: unknown;

          if (validated.custom !== undefined && Object.hasOwn(validated.custom, key)) {
            surfaceValue = validated.custom[key];
          } else if (
            initialConfig.custom !== undefined &&
            Object.hasOwn(initialConfig.custom, key)
          ) {
            surfaceValue = initialConfig.custom[key];
          } else if (isCustomCollectionSurface(surface)) {
            surfaceValue = [...(surface.initial ?? [])];
          } else {
            surfaceValue = surface.initial;
          }

          const apply = surface.apply as (
            value: unknown,
          ) => RsiCustomSurfaceAgentContribution<ContextDocument> | void;
          const contribution = apply(structuredClone(surfaceValue));

          if (contribution == null) {
            continue;
          }

          instructions = appendInstructionsSection(instructions, contribution.instructions);

          if (contribution.context !== undefined && contribution.context.length > 0) {
            contextItems.push(...contribution.context);
          }

          if (contribution.tools !== undefined && contribution.tools.length > 0) {
            combinedTools.push(...contribution.tools);
          }
        }
      }

      const activeMcpServers =
        overrides?.disableMcpServers === true ? undefined : options.mcpServers;
      const allToolNames = extractAllAgentToolNames({
        tools: combinedTools,
        skills: options.skills,
        mcpServers: activeMcpServers,
      });
      const seenToolNames = new Set<string>();

      if (skillsDelivery === "tool" && !hasVirtualSkillsTool) {
        seenToolNames.add(skillsToolName);
      }

      const duplicateToolNames: string[] = [];

      for (const name of allToolNames) {
        if (seenToolNames.has(name)) {
          duplicateToolNames.push(name);
        }

        seenToolNames.add(name);
      }

      if (duplicateToolNames.length > 0) {
        throw new RsiBoundsError(
          "Agent tools contain duplicate tool names after applying custom surfaces.",
          duplicateToolNames.map((name) => `Duplicate tool name "${name}".`),
        );
      }

      if (options.retrievalContext !== undefined) {
        for (const [key, vectorContext] of Object.entries(options.retrievalContext) as [
          string,
          NonNullable<typeof options.retrievalContext>[RetrievalKey],
        ][]) {
          const retrievalOverride =
            validated.retrieval !== undefined && Object.hasOwn(validated.retrieval, key)
              ? validated.retrieval[key]
              : undefined;
          contextItems.push(applyRetrievalOverrides(vectorContext, retrievalOverride));
        }
      }

      const overriddenTools = applyToolDescriptionOverrides(
        combinedTools.length > 0 ? combinedTools : undefined,
        validated.toolDescriptions,
      );
      const tools =
        overrides?.transformTools !== undefined
          ? overrides.transformTools(overriddenTools)
          : overriddenTools;
      let skills: SkillSet | undefined = options.skills;

      if (options.skills !== undefined && overrides?.transformTools !== undefined) {
        const transformedSkillTools = overrides.transformTools(options.skills.tools) ?? [];
        skills = {
          skills: options.skills.skills,
          instructions: options.skills.instructions,
          tools: transformedSkillTools as AnyTool[],
        };
      }

      const memory =
        overrides?.disableMemory === true
          ? undefined
          : applyCompactionOverrides(options.memory, validated.compaction);
      const mcpServers = overrides?.disableMcpServers === true ? undefined : options.mcpServers;
      const observability =
        overrides?.replaceObservability === true
          ? overrides.observability
          : mergeObservability(options.observability, overrides?.observability);
      const mergedControls =
        validated.controls !== undefined || options.controls !== undefined
          ? ({
              ...options.controls,
              ...validated.controls,
            } as CompletionControlValues<CompletionModelControlsOf<Models[keyof Models]>>)
          : undefined;

      let mergedRetries = options.retries;

      if (validated.retries !== undefined) {
        const baseRetryOptions =
          typeof options.retries === "object" && options.retries !== null
            ? options.retries
            : undefined;
        mergedRetries = {
          ...baseRetryOptions,
          maxAttempts: validated.retries.maxAttempts,
        };
      }

      const agentOptions: AgentOptions<Output, Models[keyof Models], ContextDocument> = {
        id: options.id,
        name: options.name,
        description: options.description,
        model,
        instructions,
        skills,
        context: contextItems.length > 0 ? contextItems : undefined,
        tools,
        mcpServers,
        temperature: validated.temperature ?? options.temperature,
        maxTokens: validated.maxTokens ?? options.maxTokens,
        providerOptions: options.providerOptions,
        controls: mergedControls,
        retries: mergedRetries,
        toolChoice: validated.toolChoice ?? options.toolChoice,
        maxTurns: validated.maxTurns ?? options.maxTurns,
        lifecycle: options.lifecycle,
        outputSchema: options.outputSchema,
        observability,
        guardrails: options.guardrails,
        middlewares: options.middlewares,
        memory,
      };

      return new Agent(agentOptions);
    },
  };
}

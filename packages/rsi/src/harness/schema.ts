import { createHash } from "node:crypto";
import type { CompletionModel, JsonObject, JsonValue, ToolChoice } from "@anvia/core/completion";
import { RsiBoundsError } from "../errors.js";
import type {
  DefineEvolvableAgentOptions,
  EvolvableSurfaceSpec,
  HarnessConfig,
  HarnessDiffEntry,
  HarnessPatch,
  NumericBound,
  RsiCompactionConfig,
  RsiCustomSurfacePatch,
  RsiRetrievalConfig,
  RsiRetryConfig,
  RsiVirtualSkill,
} from "../types.js";
import {
  applyCustomPatches,
  assertValidCustomSurfacesSpec,
  buildInitialCustomConfig,
  computeCustomOverridePatch,
  describeCustomBounds,
  validateCustomConfig,
} from "./custom.js";
import { DEFAULT_RSI_SKILLS_TOOL_NAME } from "./wrappers.js";

const SAFE_TOOL_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function assertValidNumericBound(
  name: string,
  bound: NumericBound,
  options?: {
    readonly integerOnly?: boolean | undefined;
    readonly minAllowed?: number | undefined;
  },
): void {
  const issues: string[] = [];

  if (
    !Number.isFinite(bound.min) ||
    !Number.isFinite(bound.max) ||
    !Number.isFinite(bound.initial)
  ) {
    issues.push(`${name} bounds must be finite numbers.`);
  }

  if (options?.integerOnly === true) {
    if (
      !Number.isInteger(bound.min) ||
      !Number.isInteger(bound.max) ||
      !Number.isInteger(bound.initial)
    ) {
      issues.push(`${name} bounds and initial value must be integers.`);
    }
  }

  if (options?.minAllowed !== undefined && bound.min < options.minAllowed) {
    issues.push(`${name} min (${bound.min}) must be >= ${options.minAllowed}.`);
  }

  if (bound.min > bound.max) {
    issues.push(`${name} min (${bound.min}) cannot exceed max (${bound.max}).`);
  }

  if (bound.initial < bound.min || bound.initial > bound.max) {
    issues.push(
      `${name} initial (${bound.initial}) must be between ${bound.min} and ${bound.max}.`,
    );
  }

  if (issues.length > 0) {
    throw new RsiBoundsError(`Invalid numeric bound for "${name}".`, issues);
  }
}

/** Validates the developer-supplied evolvable surface specification itself. */
export function assertValidEvolvableSpec<
  ModelKey extends string,
  RetrievalKey extends string,
  ContextDocument = unknown,
>(
  spec: EvolvableSurfaceSpec<ModelKey, RetrievalKey, ContextDocument>,
  allowedModelKeys: ReadonlySet<string>,
  allowedRetrievalKeys: ReadonlySet<string>,
): void {
  const issues: string[] = [];

  if (spec.instructions !== undefined) {
    if (spec.instructions.minLength !== undefined && spec.instructions.minLength < 0) {
      issues.push("instructions.minLength must be >= 0.");
    }

    if (spec.instructions.maxLength !== undefined && spec.instructions.maxLength < 1) {
      issues.push("instructions.maxLength must be >= 1.");
    }

    if (
      spec.instructions.minLength !== undefined &&
      spec.instructions.maxLength !== undefined &&
      spec.instructions.minLength > spec.instructions.maxLength
    ) {
      issues.push("instructions.minLength cannot exceed instructions.maxLength.");
    }

    if (
      spec.instructions.maxLength !== undefined &&
      spec.instructions.initial.length > spec.instructions.maxLength
    ) {
      issues.push("instructions.initial exceeds instructions.maxLength.");
    }

    if (
      spec.instructions.minLength !== undefined &&
      spec.instructions.initial.length < spec.instructions.minLength
    ) {
      issues.push("instructions.initial is shorter than instructions.minLength.");
    }
  }

  if (spec.model !== undefined) {
    if (spec.model.allowed.length === 0) {
      issues.push("evolvable.model.allowed must contain at least one model key.");
    }

    for (const key of spec.model.allowed) {
      if (!allowedModelKeys.has(key)) {
        issues.push(`evolvable.model.allowed references unknown model key "${key}".`);
      }
    }

    if (!spec.model.allowed.includes(spec.model.initial)) {
      issues.push(
        `evolvable.model.initial ("${spec.model.initial}") must be in evolvable.model.allowed.`,
      );
    }
  }

  if (spec.temperature !== undefined) {
    assertValidNumericBound("temperature", spec.temperature, { minAllowed: 0 });
  }

  if (spec.maxTokens !== undefined) {
    assertValidNumericBound("maxTokens", spec.maxTokens, { integerOnly: true, minAllowed: 1 });
  }

  if (spec.maxTurns !== undefined) {
    assertValidNumericBound("maxTurns", spec.maxTurns, { integerOnly: true, minAllowed: 1 });
  }

  if (spec.retries !== undefined) {
    assertValidNumericBound("retries", spec.retries, { integerOnly: true, minAllowed: 1 });
  }

  if (spec.toolChoice !== undefined && spec.toolChoice.allowed.length === 0) {
    issues.push("evolvable.toolChoice.allowed must contain at least one choice.");
  }

  if (spec.controls !== undefined) {
    const allowedEntries = Object.entries(spec.controls.allowedValues ?? {});

    if (allowedEntries.length === 0) {
      issues.push("evolvable.controls.allowedValues must define at least one allowlisted control.");
    }

    for (const [key, values] of allowedEntries) {
      if (!Array.isArray(values) || values.length === 0) {
        issues.push(`evolvable.controls.allowedValues["${key}"] must be a non-empty array.`);
      }
    }
  }

  if (spec.retrieval !== undefined) {
    for (const [key, entry] of Object.entries(spec.retrieval) as [
      string,
      EvolvableSurfaceSpec["retrieval"] extends Readonly<Record<string, infer V>> | undefined
        ? V
        : never,
    ][]) {
      if (!allowedRetrievalKeys.has(key)) {
        issues.push(`evolvable.retrieval references unknown retrievalContext key "${key}".`);
      }

      if (entry.topK !== undefined) {
        assertValidNumericBound(`retrieval.${key}.topK`, entry.topK, {
          integerOnly: true,
          minAllowed: 1,
        });
      }

      if (entry.minScore !== undefined) {
        assertValidNumericBound(`retrieval.${key}.minScore`, entry.minScore);
      }

      if (entry.candidateTopK !== undefined) {
        assertValidNumericBound(`retrieval.${key}.candidateTopK`, entry.candidateTopK, {
          integerOnly: true,
          minAllowed: 1,
        });
      }
    }
  }

  if (spec.compaction !== undefined) {
    if (spec.compaction.recentTurns !== undefined && spec.compaction.recentTokens !== undefined) {
      issues.push(
        "evolvable.compaction cannot specify both recentTurns and recentTokens simultaneously.",
      );
    }

    if (spec.compaction.afterTokens !== undefined) {
      assertValidNumericBound("compaction.afterTokens", spec.compaction.afterTokens, {
        integerOnly: true,
        minAllowed: 1,
      });
    }

    if (spec.compaction.recentTurns !== undefined) {
      assertValidNumericBound("compaction.recentTurns", spec.compaction.recentTurns, {
        integerOnly: true,
        minAllowed: 1,
      });
    }

    if (spec.compaction.recentTokens !== undefined) {
      assertValidNumericBound("compaction.recentTokens", spec.compaction.recentTokens, {
        integerOnly: true,
        minAllowed: 1,
      });
    }
  }

  if (spec.toolDescriptions !== undefined) {
    const allowSet = new Set(spec.toolDescriptions.allow);

    if (spec.toolDescriptions.initial !== undefined) {
      for (const toolName of Object.keys(spec.toolDescriptions.initial)) {
        if (!allowSet.has(toolName)) {
          issues.push(
            `evolvable.toolDescriptions.initial contains non-allowlisted tool "${toolName}".`,
          );
        }
      }
    }
  }

  if (spec.skills !== undefined) {
    if (
      spec.skills.delivery !== undefined &&
      spec.skills.delivery !== "instructions" &&
      spec.skills.delivery !== "tool"
    ) {
      issues.push('evolvable.skills.delivery must be "instructions" or "tool".');
    }

    if (
      spec.skills.toolName !== undefined &&
      (!SAFE_TOOL_NAME_PATTERN.test(spec.skills.toolName) ||
        FORBIDDEN_OBJECT_KEYS.has(spec.skills.toolName))
    ) {
      issues.push(
        "evolvable.skills.toolName must match /^[A-Za-z0-9_-]{1,64}$/ and cannot be a prototype key.",
      );
    }
  }

  assertValidCustomSurfacesSpec(spec.custom, issues);

  if (issues.length > 0) {
    throw new RsiBoundsError("Invalid evolvable harness specification.", issues);
  }
}

/** Builds the initial `HarnessConfig` from an evolvable specification. */
export function buildInitialHarnessConfig<
  ModelKey extends string,
  RetrievalKey extends string,
  ContextDocument = unknown,
>(spec: EvolvableSurfaceSpec<ModelKey, RetrievalKey, ContextDocument>): HarnessConfig {
  const config: {
    instructions?: string;
    skills?: RsiVirtualSkill[];
    toolDescriptions?: Record<string, string>;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    maxTurns?: number;
    controls?: JsonObject;
    retries?: RsiRetryConfig;
    toolChoice?: ToolChoice;
    retrieval?: Record<string, RsiRetrievalConfig>;
    compaction?: RsiCompactionConfig;
    custom?: Record<string, JsonValue>;
  } = {};

  if (spec.instructions !== undefined) {
    config.instructions = spec.instructions.initial;
  }

  if (spec.skills !== undefined) {
    config.skills = (spec.skills.initial ?? []).map((skill) => ({
      name: skill.name,
      description: skill.description,
      instructions: skill.instructions,
    }));
  }

  if (spec.toolDescriptions !== undefined) {
    config.toolDescriptions = { ...spec.toolDescriptions.initial };
  }

  if (spec.model !== undefined) {
    config.model = spec.model.initial;
  }

  if (spec.temperature !== undefined) {
    config.temperature = spec.temperature.initial;
  }

  if (spec.maxTokens !== undefined) {
    config.maxTokens = spec.maxTokens.initial;
  }

  if (spec.maxTurns !== undefined) {
    config.maxTurns = spec.maxTurns.initial;
  }

  if (spec.controls !== undefined && spec.controls.initial !== undefined) {
    config.controls = structuredClone(spec.controls.initial);
  }

  if (spec.retries !== undefined) {
    config.retries = { maxAttempts: spec.retries.initial };
  }

  if (spec.toolChoice !== undefined && spec.toolChoice.initial !== undefined) {
    config.toolChoice = structuredClone(spec.toolChoice.initial);
  }

  if (spec.retrieval !== undefined) {
    const retrieval: Record<string, RsiRetrievalConfig> = {};

    for (const [key, entry] of Object.entries(spec.retrieval) as [
      string,
      NonNullable<EvolvableSurfaceSpec["retrieval"]>[string],
    ][]) {
      const entryConfig: {
        topK?: number;
        minScore?: number;
        candidateTopK?: number;
      } = {};

      if (entry.topK !== undefined) {
        entryConfig.topK = entry.topK.initial;
      }

      if (entry.minScore !== undefined) {
        entryConfig.minScore = entry.minScore.initial;
      }

      if (entry.candidateTopK !== undefined) {
        entryConfig.candidateTopK = entry.candidateTopK.initial;
      }

      retrieval[key] = entryConfig;
    }

    config.retrieval = retrieval;
  }

  if (spec.compaction !== undefined) {
    const compaction: {
      afterTokens?: number;
      recentTurns?: number;
      recentTokens?: number;
    } = {};

    if (spec.compaction.afterTokens !== undefined) {
      compaction.afterTokens = spec.compaction.afterTokens.initial;
    }

    if (spec.compaction.recentTurns !== undefined) {
      compaction.recentTurns = spec.compaction.recentTurns.initial;
    }

    if (spec.compaction.recentTokens !== undefined) {
      compaction.recentTokens = spec.compaction.recentTokens.initial;
    }

    config.compaction = compaction;
  }

  const initialCustom = buildInitialCustomConfig(spec.custom);

  if (initialCustom !== undefined) {
    config.custom = initialCustom;
  }

  return config;
}

function checkNumeric(
  issues: string[],
  field: string,
  value: number | undefined,
  bound: NumericBound | undefined,
  integerOnly = false,
): void {
  if (value === undefined) return;

  if (bound === undefined) {
    issues.push(`Field "${field}" is not evolvable.`);
    return;
  }

  if (typeof value !== "number" || !Number.isFinite(value)) {
    issues.push(`Field "${field}" must be a finite number.`);
    return;
  }

  if (integerOnly && !Number.isInteger(value)) {
    issues.push(`Field "${field}" must be an integer.`);
  }

  if (value < bound.min || value > bound.max) {
    issues.push(`Field "${field}" (${value}) must be within [${bound.min}, ${bound.max}].`);
  }
}

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(sortKeys(left)) === JSON.stringify(sortKeys(right));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }

  if (value !== null && typeof value === "object") {
    const sorted = Object.create(null) as Record<string, unknown>;

    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      Object.defineProperty(sorted, key, {
        value: sortKeys((value as Record<string, unknown>)[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    return sorted;
  }

  return value;
}

/** Validates a full `HarnessConfig` against code-declared safety bounds. */
export function validateHarnessConfig<
  ModelKey extends string,
  RetrievalKey extends string,
  ContextDocument = unknown,
>(
  spec: EvolvableSurfaceSpec<ModelKey, RetrievalKey, ContextDocument>,
  config: HarnessConfig,
  prevConfig?: HarnessConfig | undefined,
): HarnessConfig {
  const issues: string[] = [];

  if (config.instructions !== undefined) {
    if (spec.instructions === undefined) {
      issues.push('Field "instructions" is not evolvable.');
    } else if (typeof config.instructions !== "string") {
      issues.push('Field "instructions" must be a string.');
    } else {
      if (
        spec.instructions.minLength !== undefined &&
        config.instructions.length < spec.instructions.minLength
      ) {
        issues.push(
          `instructions length (${config.instructions.length}) is below minLength (${spec.instructions.minLength}).`,
        );
      }

      if (
        spec.instructions.maxLength !== undefined &&
        config.instructions.length > spec.instructions.maxLength
      ) {
        issues.push(
          `instructions length (${config.instructions.length}) exceeds maxLength (${spec.instructions.maxLength}).`,
        );
      }
    }
  }

  if (config.skills !== undefined) {
    if (spec.skills === undefined) {
      issues.push('Field "skills" is not evolvable.');
    } else if (!Array.isArray(config.skills)) {
      issues.push('Field "skills" must be an array.');
    } else {
      const maxSkills = spec.skills.maxSkills;

      if (maxSkills !== undefined && config.skills.length > maxSkills) {
        issues.push(`skills count (${config.skills.length}) exceeds maxSkills (${maxSkills}).`);
      }

      const seenNames = new Set<string>();

      for (const skill of config.skills) {
        if (
          typeof skill !== "object" ||
          skill === null ||
          typeof skill.name !== "string" ||
          typeof skill.description !== "string" ||
          typeof skill.instructions !== "string"
        ) {
          issues.push("Each skill must have string name, description, and instructions.");
          continue;
        }

        if (skill.name.trim().length === 0) {
          issues.push("Skill name must not be empty.");
        }

        if (skill.description.trim().length === 0) {
          issues.push(`Skill "${skill.name}" description must not be empty.`);
        }

        if (skill.instructions.trim().length === 0) {
          issues.push(`Skill "${skill.name}" instructions must not be empty.`);
        }

        if (seenNames.has(skill.name)) {
          issues.push(`Duplicate skill name "${skill.name}".`);
        }

        seenNames.add(skill.name);

        const totalSkillLength =
          skill.name.length + skill.description.length + skill.instructions.length;

        if (
          spec.skills.maxSkillLength !== undefined &&
          totalSkillLength > spec.skills.maxSkillLength
        ) {
          issues.push(
            `Skill "${skill.name}" total length (${totalSkillLength}) exceeds maxSkillLength (${spec.skills.maxSkillLength}).`,
          );
        }
      }
    }
  }

  if (config.toolDescriptions !== undefined) {
    if (spec.toolDescriptions === undefined) {
      issues.push('Field "toolDescriptions" is not evolvable.');
    } else if (
      typeof config.toolDescriptions !== "object" ||
      config.toolDescriptions === null ||
      Array.isArray(config.toolDescriptions)
    ) {
      issues.push('Field "toolDescriptions" must be a record of tool descriptions.');
    } else {
      const allowed = new Set(spec.toolDescriptions.allow);

      for (const [toolName, description] of Object.entries(config.toolDescriptions)) {
        if (!allowed.has(toolName)) {
          issues.push(`Tool "${toolName}" is not allowlisted for description evolution.`);
        }

        if (typeof description !== "string" || description.trim().length === 0) {
          issues.push(`Tool description for "${toolName}" must be a non-empty string.`);
          continue;
        }

        if (
          spec.toolDescriptions.maxLength !== undefined &&
          description.length > spec.toolDescriptions.maxLength
        ) {
          issues.push(
            `Tool description for "${toolName}" (${description.length}) exceeds maxLength (${spec.toolDescriptions.maxLength}).`,
          );
        }
      }
    }
  }

  if (config.model !== undefined) {
    if (spec.model === undefined) {
      issues.push('Field "model" is not evolvable.');
    } else if (!spec.model.allowed.includes(config.model as ModelKey)) {
      issues.push(
        `Model "${config.model}" is not in allowed models [${spec.model.allowed.join(", ")}].`,
      );
    }
  }

  checkNumeric(issues, "temperature", config.temperature, spec.temperature);
  checkNumeric(issues, "maxTokens", config.maxTokens, spec.maxTokens, true);
  checkNumeric(issues, "maxTurns", config.maxTurns, spec.maxTurns, true);

  if (config.retries !== undefined) {
    if (spec.retries === undefined) {
      issues.push('Field "retries" is not evolvable.');
    } else if (typeof config.retries !== "object" || config.retries === null) {
      issues.push('Field "retries" must be a retry configuration object.');
    } else {
      for (const key of Object.keys(config.retries)) {
        if (key !== "maxAttempts") {
          issues.push(`Field "retries.${key}" is not evolvable.`);
        }
      }

      if (config.retries.maxAttempts === undefined) {
        issues.push('Field "retries.maxAttempts" is required when retries is set.');
      } else {
        checkNumeric(issues, "retries.maxAttempts", config.retries.maxAttempts, spec.retries, true);
      }
    }
  }

  if (config.controls !== undefined) {
    if (spec.controls === undefined) {
      issues.push('Field "controls" is not evolvable.');
    } else {
      const allowlist = spec.controls.allowedValues ?? {};

      for (const [key, value] of Object.entries(config.controls)) {
        const allowedValues = Object.hasOwn(allowlist, key) ? allowlist[key] : undefined;

        if (!Array.isArray(allowedValues) || allowedValues.length === 0) {
          issues.push(`Control "${key}" is not allowlisted.`);
        } else if (!allowedValues.some((candidate) => deepEqual(candidate, value))) {
          issues.push(`Control "${key}" value is not in allowedValues.`);
        }
      }
    }
  }

  if (config.toolChoice !== undefined) {
    if (spec.toolChoice === undefined) {
      issues.push('Field "toolChoice" is not evolvable.');
    } else if (
      !spec.toolChoice.allowed.some((candidate) => deepEqual(candidate, config.toolChoice))
    ) {
      issues.push("toolChoice value is not in allowed choices.");
    }
  }

  if (config.retrieval !== undefined) {
    if (spec.retrieval === undefined) {
      issues.push('Field "retrieval" is not evolvable.');
    } else if (!isPlainRecord(config.retrieval)) {
      issues.push('Field "retrieval" must be a record of retrieval configs.');
    } else {
      const retrievalSpec = spec.retrieval as Readonly<
        Record<string, NonNullable<EvolvableSurfaceSpec["retrieval"]>[string]>
      >;

      for (const [key, entry] of Object.entries(config.retrieval)) {
        if (FORBIDDEN_OBJECT_KEYS.has(key)) {
          issues.push(`Retrieval key "${key}" is not permitted.`);
          continue;
        }

        const entrySpec = Object.hasOwn(retrievalSpec, key) ? retrievalSpec[key] : undefined;

        if (entrySpec === undefined) {
          issues.push(`Retrieval context "${key}" is not evolvable.`);
          continue;
        }

        if (!isPlainRecord(entry)) {
          issues.push(`Retrieval context "${key}" must be a configuration object.`);
          continue;
        }

        checkNumeric(issues, `retrieval.${key}.topK`, entry.topK, entrySpec.topK, true);
        checkNumeric(issues, `retrieval.${key}.minScore`, entry.minScore, entrySpec.minScore);
        checkNumeric(
          issues,
          `retrieval.${key}.candidateTopK`,
          entry.candidateTopK,
          entrySpec.candidateTopK,
          true,
        );
      }
    }
  }

  if (config.compaction !== undefined) {
    if (spec.compaction === undefined) {
      issues.push('Field "compaction" is not evolvable.');
    } else {
      checkNumeric(
        issues,
        "compaction.afterTokens",
        config.compaction.afterTokens,
        spec.compaction.afterTokens,
        true,
      );
      checkNumeric(
        issues,
        "compaction.recentTurns",
        config.compaction.recentTurns,
        spec.compaction.recentTurns,
        true,
      );
      checkNumeric(
        issues,
        "compaction.recentTokens",
        config.compaction.recentTokens,
        spec.compaction.recentTokens,
        true,
      );
    }
  }

  const validatedCustom = validateCustomConfig(
    spec.custom,
    config.custom,
    issues,
    prevConfig?.custom,
  );

  if (issues.length > 0) {
    throw new RsiBoundsError(`Harness config violated ${issues.length} bound(s).`, issues);
  }

  const cloned = structuredClone(config) as {
    custom?: Record<string, JsonValue>;
  } & HarnessConfig;

  if (validatedCustom !== undefined) {
    cloned.custom = validatedCustom;
  }

  return cloned;
}

/** Applies a structured `HarnessPatch` to a base `HarnessConfig` and enforces bounds. */
export function applyHarnessPatch<
  ModelKey extends string,
  RetrievalKey extends string,
  ContextDocument = unknown,
>(
  spec: EvolvableSurfaceSpec<ModelKey, RetrievalKey, ContextDocument>,
  base: HarnessConfig,
  patch: HarnessPatch,
): HarnessConfig {
  const issues: string[] = [];
  const next: {
    instructions?: string;
    skills?: RsiVirtualSkill[];
    toolDescriptions?: Record<string, string>;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    maxTurns?: number;
    controls?: JsonObject;
    retries?: HarnessConfig["retries"];
    toolChoice?: ToolChoice;
    retrieval?: Record<string, RsiRetrievalConfig>;
    compaction?: RsiCompactionConfig;
    custom?: Record<string, JsonValue>;
  } = structuredClone(base) as Record<string, unknown>;

  if (patch.instructions !== undefined) {
    next.instructions = patch.instructions;
  }

  if (patch.skills !== undefined) {
    if (spec.skills === undefined) {
      issues.push('Field "skills" is not evolvable.');
    } else {
      const currentSkills = new Map<string, RsiVirtualSkill>();

      for (const skill of next.skills ?? []) {
        currentSkills.set(skill.name, skill);
      }

      const allowCreate = spec.skills.allowCreate ?? true;
      const allowUpdate = spec.skills.allowUpdate ?? true;
      const allowDelete = spec.skills.allowDelete ?? true;
      const initialNames = new Set(currentSkills.keys());
      const removedNames = new Set(patch.skills.remove ?? []);

      for (const name of patch.skills.remove ?? []) {
        if (!allowDelete) {
          issues.push(`Deleting skill "${name}" is disallowed by evolvable.skills.allowDelete.`);
          continue;
        }

        currentSkills.delete(name);
      }

      for (const skill of patch.skills.upsert ?? []) {
        if (removedNames.has(skill.name)) {
          issues.push(
            `Skill "${skill.name}" cannot be both removed and upserted in the same patch.`,
          );
          continue;
        }

        const existedBefore = initialNames.has(skill.name);

        if (existedBefore && !allowUpdate) {
          issues.push(
            `Updating skill "${skill.name}" is disallowed by evolvable.skills.allowUpdate.`,
          );
          continue;
        }

        if (!existedBefore && !allowCreate) {
          issues.push(
            `Creating skill "${skill.name}" is disallowed by evolvable.skills.allowCreate.`,
          );
          continue;
        }

        currentSkills.set(skill.name, {
          name: skill.name,
          description: skill.description,
          instructions: skill.instructions,
        });
      }

      next.skills = [...currentSkills.values()];
    }
  }

  if (patch.toolDescriptions !== undefined) {
    if (!isPlainRecord(patch.toolDescriptions)) {
      issues.push('Field "toolDescriptions" must be a record of tool descriptions.');
    } else {
      const mergedToolDescriptions: Record<string, string> = { ...next.toolDescriptions };

      for (const [key, value] of Object.entries(patch.toolDescriptions)) {
        if (FORBIDDEN_OBJECT_KEYS.has(key)) {
          issues.push(`Tool description key "${key}" is not permitted.`);
          continue;
        }

        mergedToolDescriptions[key] = value as string;
      }

      next.toolDescriptions = mergedToolDescriptions;
    }
  }

  if (patch.model !== undefined) {
    next.model = patch.model;
  }

  if (patch.temperature !== undefined) {
    next.temperature = patch.temperature;
  }

  if (patch.maxTokens !== undefined) {
    next.maxTokens = patch.maxTokens;
  }

  if (patch.maxTurns !== undefined) {
    next.maxTurns = patch.maxTurns;
  }

  if (patch.controls !== undefined) {
    if (!isPlainRecord(patch.controls)) {
      issues.push('Field "controls" must be a record of control values.');
    } else {
      const mergedControls: JsonObject = { ...next.controls };

      for (const [key, value] of Object.entries(patch.controls)) {
        if (FORBIDDEN_OBJECT_KEYS.has(key)) {
          issues.push(`Control key "${key}" is not permitted.`);
          continue;
        }

        mergedControls[key] = structuredClone(value as JsonValue);
      }

      next.controls = mergedControls;
    }
  }

  if (patch.retries !== undefined) {
    next.retries = patch.retries;
  }

  if (patch.toolChoice !== undefined) {
    next.toolChoice = structuredClone(patch.toolChoice);
  }

  if (patch.retrieval !== undefined) {
    if (!isPlainRecord(patch.retrieval)) {
      issues.push('Field "retrieval" must be a record of retrieval configs.');
    } else {
      const mergedRetrieval: Record<string, RsiRetrievalConfig> = {
        ...next.retrieval,
      };

      for (const [key, entry] of Object.entries(patch.retrieval)) {
        if (FORBIDDEN_OBJECT_KEYS.has(key)) {
          issues.push(`Retrieval key "${key}" is not permitted.`);
          continue;
        }

        if (!isPlainRecord(entry)) {
          issues.push(`Retrieval context "${key}" must be a configuration object.`);
          continue;
        }

        const prior = Object.hasOwn(mergedRetrieval, key) ? mergedRetrieval[key] : undefined;
        const updated: {
          topK?: number | undefined;
          minScore?: number | undefined;
          candidateTopK?: number | undefined;
        } = { ...prior };

        if (entry.topK !== undefined) {
          updated.topK = entry.topK as number;
        }

        if (entry.minScore !== undefined) {
          updated.minScore = entry.minScore as number;
        }

        if (entry.candidateTopK !== undefined) {
          updated.candidateTopK = entry.candidateTopK as number;
        }

        mergedRetrieval[key] = updated;
      }

      next.retrieval = mergedRetrieval;
    }
  }

  if (patch.compaction !== undefined) {
    const updated: {
      afterTokens?: number | undefined;
      recentTurns?: number | undefined;
      recentTokens?: number | undefined;
    } = { ...next.compaction };

    if (patch.compaction.afterTokens !== undefined) {
      updated.afterTokens = patch.compaction.afterTokens;
    }

    if (patch.compaction.recentTurns !== undefined) {
      updated.recentTurns = patch.compaction.recentTurns;
    }

    if (patch.compaction.recentTokens !== undefined) {
      updated.recentTokens = patch.compaction.recentTokens;
    }

    next.compaction = updated;
  }

  if (patch.custom !== undefined) {
    const mergedCustom = applyCustomPatches(spec.custom, next.custom, patch.custom, issues);

    if (mergedCustom !== undefined) {
      next.custom = mergedCustom;
    }
  }

  if (issues.length > 0) {
    throw new RsiBoundsError(`Harness patch violated ${issues.length} policy rule(s).`, issues);
  }

  return validateHarnessConfig(spec, next, base);
}

/** Computes a deterministic list of field-level differences between two configs. */
export function diffHarnessConfigs(
  before: HarnessConfig,
  after: HarnessConfig,
): readonly HarnessDiffEntry[] {
  const fields: readonly (keyof Omit<HarnessConfig, "custom">)[] = [
    "instructions",
    "skills",
    "toolDescriptions",
    "model",
    "temperature",
    "maxTokens",
    "maxTurns",
    "controls",
    "retries",
    "toolChoice",
    "retrieval",
    "compaction",
  ];
  const diffs: HarnessDiffEntry[] = [];

  for (const field of fields) {
    const left = before[field];
    const right = after[field];

    if (!deepEqual(left, right)) {
      diffs.push({
        field,
        before: left,
        after: right,
      });
    }
  }

  const customKeys = new Set<string>([
    ...Object.keys(before.custom ?? {}),
    ...Object.keys(after.custom ?? {}),
  ]);

  for (const key of [...customKeys].sort()) {
    const left =
      before.custom !== undefined && Object.hasOwn(before.custom, key)
        ? before.custom[key]
        : undefined;
    const right =
      after.custom !== undefined && Object.hasOwn(after.custom, key)
        ? after.custom[key]
        : undefined;

    if (!deepEqual(left, right)) {
      diffs.push({
        field: `custom.${key}`,
        before: left,
        after: right,
      });
    }
  }

  return diffs;
}

/**
 * Computes a minimal `HarnessPatch` capturing only the fields and nested keys
 * where `target` diverges from `base`, enabling `code -> global -> scopeKey` layering.
 * Pass `spec` whenever `evolvable.custom` includes `kind: "collection"` surfaces so
 * minimal `{ upsert, remove }` collection override patches are emitted.
 */
export function computeHarnessOverridePatch<
  ModelKey extends string = string,
  RetrievalKey extends string = string,
  ContextDocument = unknown,
>(
  base: HarnessConfig,
  target: HarnessConfig,
  spec?: EvolvableSurfaceSpec<ModelKey, RetrievalKey, ContextDocument> | undefined,
): HarnessPatch {
  const patch: {
    instructions?: string;
    skills?: {
      upsert?: RsiVirtualSkill[] | undefined;
      remove?: string[] | undefined;
    };
    toolDescriptions?: Record<string, string>;
    model?: string;
    temperature?: number;
    maxTokens?: number;
    maxTurns?: number;
    controls?: JsonObject;
    retries?: RsiRetryConfig;
    toolChoice?: ToolChoice;
    retrieval?: Record<string, RsiRetrievalConfig>;
    compaction?: RsiCompactionConfig;
    custom?: Record<string, RsiCustomSurfacePatch>;
  } = {};

  if (target.instructions !== undefined && target.instructions !== base.instructions) {
    patch.instructions = target.instructions;
  }

  if (target.skills !== undefined) {
    const baseSkills = new Map<string, RsiVirtualSkill>();

    for (const skill of base.skills ?? []) {
      baseSkills.set(skill.name, skill);
    }

    const targetNames = new Set<string>();
    const upsert: RsiVirtualSkill[] = [];

    for (const skill of target.skills) {
      targetNames.add(skill.name);
      const prior = baseSkills.get(skill.name);

      if (prior === undefined || !deepEqual(prior, skill)) {
        upsert.push({
          name: skill.name,
          description: skill.description,
          instructions: skill.instructions,
        });
      }
    }

    const remove: string[] = [];

    for (const name of baseSkills.keys()) {
      if (!targetNames.has(name)) {
        remove.push(name);
      }
    }

    if (upsert.length > 0 || remove.length > 0) {
      patch.skills = {
        upsert: upsert.length > 0 ? upsert : undefined,
        remove: remove.length > 0 ? remove : undefined,
      };
    }
  }

  if (target.toolDescriptions !== undefined) {
    const overrides: Record<string, string> = {};

    for (const [toolName, description] of Object.entries(target.toolDescriptions)) {
      const baseDesc =
        base.toolDescriptions !== undefined && Object.hasOwn(base.toolDescriptions, toolName)
          ? base.toolDescriptions[toolName]
          : undefined;

      if (description !== baseDesc) {
        overrides[toolName] = description;
      }
    }

    if (Object.keys(overrides).length > 0) {
      patch.toolDescriptions = overrides;
    }
  }

  if (target.model !== undefined && target.model !== base.model) {
    patch.model = target.model;
  }

  if (target.temperature !== undefined && target.temperature !== base.temperature) {
    patch.temperature = target.temperature;
  }

  if (target.maxTokens !== undefined && target.maxTokens !== base.maxTokens) {
    patch.maxTokens = target.maxTokens;
  }

  if (target.maxTurns !== undefined && target.maxTurns !== base.maxTurns) {
    patch.maxTurns = target.maxTurns;
  }

  if (target.controls !== undefined) {
    const overrides: JsonObject = {};

    for (const [key, value] of Object.entries(target.controls)) {
      const baseValue =
        base.controls !== undefined && Object.hasOwn(base.controls, key)
          ? base.controls[key]
          : undefined;

      if (!deepEqual(value, baseValue)) {
        overrides[key] = structuredClone(value);
      }
    }

    if (Object.keys(overrides).length > 0) {
      patch.controls = overrides;
    }
  }

  if (target.retries !== undefined && !deepEqual(target.retries, base.retries)) {
    patch.retries = { maxAttempts: target.retries.maxAttempts };
  }

  if (target.toolChoice !== undefined && !deepEqual(target.toolChoice, base.toolChoice)) {
    patch.toolChoice = structuredClone(target.toolChoice);
  }

  if (target.retrieval !== undefined) {
    const overrides: Record<string, RsiRetrievalConfig> = {};

    for (const [key, entry] of Object.entries(target.retrieval)) {
      const baseEntry =
        base.retrieval !== undefined && Object.hasOwn(base.retrieval, key)
          ? base.retrieval[key]
          : undefined;
      const diffEntry: {
        topK?: number;
        minScore?: number;
        candidateTopK?: number;
      } = {};

      if (entry.topK !== undefined && entry.topK !== baseEntry?.topK) {
        diffEntry.topK = entry.topK;
      }

      if (entry.minScore !== undefined && entry.minScore !== baseEntry?.minScore) {
        diffEntry.minScore = entry.minScore;
      }

      if (entry.candidateTopK !== undefined && entry.candidateTopK !== baseEntry?.candidateTopK) {
        diffEntry.candidateTopK = entry.candidateTopK;
      }

      if (Object.keys(diffEntry).length > 0) {
        overrides[key] = diffEntry;
      }
    }

    if (Object.keys(overrides).length > 0) {
      patch.retrieval = overrides;
    }
  }

  if (target.compaction !== undefined) {
    const diffCompaction: {
      afterTokens?: number;
      recentTurns?: number;
      recentTokens?: number;
    } = {};

    if (
      target.compaction.afterTokens !== undefined &&
      target.compaction.afterTokens !== base.compaction?.afterTokens
    ) {
      diffCompaction.afterTokens = target.compaction.afterTokens;
    }

    if (
      target.compaction.recentTurns !== undefined &&
      target.compaction.recentTurns !== base.compaction?.recentTurns
    ) {
      diffCompaction.recentTurns = target.compaction.recentTurns;
    }

    if (
      target.compaction.recentTokens !== undefined &&
      target.compaction.recentTokens !== base.compaction?.recentTokens
    ) {
      diffCompaction.recentTokens = target.compaction.recentTokens;
    }

    if (Object.keys(diffCompaction).length > 0) {
      patch.compaction = diffCompaction;
    }
  }

  const customOverride = computeCustomOverridePatch(
    base.custom,
    target.custom,
    spec?.custom,
    deepEqual,
  );

  if (customOverride !== undefined) {
    patch.custom = customOverride;
  }

  return patch;
}

/** Produces a JSON-serializable description of all evolvable fields and bounds for the Coach. */
export function describeEvolvableBounds<
  ModelKey extends string,
  RetrievalKey extends string,
  ContextDocument = unknown,
>(spec: EvolvableSurfaceSpec<ModelKey, RetrievalKey, ContextDocument>): JsonObject {
  const result: Record<string, JsonValue> = {};

  if (spec.instructions !== undefined) {
    const entry: Record<string, JsonValue> = { type: "string" };

    if (spec.instructions.minLength !== undefined) {
      entry.minLength = spec.instructions.minLength;
    }

    if (spec.instructions.maxLength !== undefined) {
      entry.maxLength = spec.instructions.maxLength;
    }

    result.instructions = entry;
  }

  if (spec.skills !== undefined) {
    const delivery = spec.skills.delivery ?? "instructions";
    const entry: Record<string, JsonValue> = {
      allowCreate: spec.skills.allowCreate ?? true,
      allowUpdate: spec.skills.allowUpdate ?? true,
      allowDelete: spec.skills.allowDelete ?? true,
      delivery,
    };

    if (delivery === "tool") {
      entry.toolName = spec.skills.toolName ?? DEFAULT_RSI_SKILLS_TOOL_NAME;
    }

    if (spec.skills.maxSkills !== undefined) {
      entry.maxSkills = spec.skills.maxSkills;
    }

    if (spec.skills.maxSkillLength !== undefined) {
      entry.maxSkillLength = spec.skills.maxSkillLength;
    }

    result.skills = entry;
  }

  if (spec.toolDescriptions !== undefined) {
    const entry: Record<string, JsonValue> = {
      allow: [...spec.toolDescriptions.allow],
    };

    if (spec.toolDescriptions.maxLength !== undefined) {
      entry.maxLength = spec.toolDescriptions.maxLength;
    }

    result.toolDescriptions = entry;
  }

  if (spec.model !== undefined) {
    result.model = { allowed: [...spec.model.allowed] };
  }

  if (spec.temperature !== undefined) {
    result.temperature = { min: spec.temperature.min, max: spec.temperature.max };
  }

  if (spec.maxTokens !== undefined) {
    result.maxTokens = { min: spec.maxTokens.min, max: spec.maxTokens.max };
  }

  if (spec.maxTurns !== undefined) {
    result.maxTurns = { min: spec.maxTurns.min, max: spec.maxTurns.max };
  }

  if (spec.retries !== undefined) {
    result.retries = { min: spec.retries.min, max: spec.retries.max };
  }

  if (spec.controls !== undefined) {
    const entry: Record<string, JsonValue> = {};

    if (spec.controls.allowedValues !== undefined) {
      const allowed: Record<string, JsonValue> = {};

      for (const [key, values] of Object.entries(spec.controls.allowedValues)) {
        allowed[key] = [...values];
      }

      entry.allowedValues = allowed;
    }

    result.controls = entry;
  }

  if (spec.toolChoice !== undefined) {
    result.toolChoice = {
      allowed: spec.toolChoice.allowed.map((choice) => choice as JsonValue),
    };
  }

  if (spec.retrieval !== undefined) {
    const retrieval: Record<string, JsonValue> = {};

    for (const [key, entry] of Object.entries(spec.retrieval) as [
      string,
      NonNullable<EvolvableSurfaceSpec["retrieval"]>[string],
    ][]) {
      const bounds: Record<string, JsonValue> = {};

      if (entry.topK !== undefined) {
        bounds.topK = { min: entry.topK.min, max: entry.topK.max };
      }

      if (entry.minScore !== undefined) {
        bounds.minScore = { min: entry.minScore.min, max: entry.minScore.max };
      }

      if (entry.candidateTopK !== undefined) {
        bounds.candidateTopK = {
          min: entry.candidateTopK.min,
          max: entry.candidateTopK.max,
        };
      }

      retrieval[key] = bounds;
    }

    result.retrieval = retrieval;
  }

  if (spec.compaction !== undefined) {
    const compaction: Record<string, JsonValue> = {};

    if (spec.compaction.afterTokens !== undefined) {
      compaction.afterTokens = {
        min: spec.compaction.afterTokens.min,
        max: spec.compaction.afterTokens.max,
      };
    }

    if (spec.compaction.recentTurns !== undefined) {
      compaction.recentTurns = {
        min: spec.compaction.recentTurns.min,
        max: spec.compaction.recentTurns.max,
      };
    }

    if (spec.compaction.recentTokens !== undefined) {
      compaction.recentTokens = {
        min: spec.compaction.recentTokens.min,
        max: spec.compaction.recentTokens.max,
      };
    }

    result.compaction = compaction;
  }

  const customBounds = describeCustomBounds(spec.custom);

  if (customBounds !== undefined) {
    result.custom = customBounds;
  }

  return result;
}

/** Computes a stable SHA-256 fingerprint of the immutable skeleton and bounds schema. */
export function computeSkeletonHash<
  Output,
  Models extends Readonly<Record<string, CompletionModel>>,
  ContextDocument,
  RetrievalKey extends string,
>(
  options: DefineEvolvableAgentOptions<Output, Models, ContextDocument, RetrievalKey>,
  toolNames: readonly string[],
): string {
  const payload = {
    id: options.id,
    modelKeys: Object.keys(options.models).sort(),
    retrievalKeys: Object.keys(options.retrievalContext ?? {}).sort(),
    toolNames: [...toolNames].sort(),
    hasOutputSchema: options.outputSchema !== undefined,
    bounds: describeEvolvableBounds(options.evolvable),
  };
  return createHash("sha256")
    .update(JSON.stringify(sortKeys(payload)))
    .digest("hex")
    .slice(0, 16);
}

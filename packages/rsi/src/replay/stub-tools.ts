import type { AgentToolInput } from "@anvia/core/agent";
import type { JsonValue, ProviderTool } from "@anvia/core/completion";
import { isToolkit, type AnyTool, type ToolIndex, type Toolkit } from "@anvia/core/tool";
import type {
  RsiOfflineToolOptions,
  RsiToolStubInvocation,
  RsiToolStubOptions,
  RsiToolTraceStep,
} from "../types.js";

type RecordedStubEntry = {
  readonly step: RsiToolTraceStep;
  readonly canonicalArgs: string;
  consumed: boolean;
};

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

function isToolIndex(input: AgentToolInput): input is ToolIndex {
  return (
    typeof input === "object" &&
    input !== null &&
    "kind" in input &&
    input.kind === "tool-index" &&
    "tools" in input &&
    Array.isArray(input.tools)
  );
}

function isProviderTool(input: AgentToolInput): input is ProviderTool {
  return (
    typeof input === "object" && input !== null && "kind" in input && input.kind === "provider"
  );
}

function sortJsonKeys(value: unknown): unknown {
  if (value !== null && typeof value === "object") {
    const maybeToJson = (value as { readonly toJSON?: unknown }).toJSON;

    if (typeof maybeToJson === "function") {
      return sortJsonKeys(maybeToJson.call(value));
    }
  }

  if (Array.isArray(value)) {
    return value.map(sortJsonKeys);
  }

  if (value !== null && typeof value === "object") {
    const sorted = Object.create(null) as Record<string, unknown>;

    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      Object.defineProperty(sorted, key, {
        value: sortJsonKeys((value as Record<string, unknown>)[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    return sorted;
  }

  return value;
}

/** Deterministically serializes tool arguments (raw JSON string or parsed value) with sorted keys. */
export function canonicalizeToolArgs(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();

    if (trimmed.length === 0) {
      return "{}";
    }

    try {
      const parsed: unknown = JSON.parse(trimmed);
      return JSON.stringify(sortJsonKeys(parsed));
    } catch {
      return trimmed;
    }
  }

  if (value === undefined) {
    return "{}";
  }

  try {
    return JSON.stringify(sortJsonKeys(value));
  } catch {
    return String(value);
  }
}

function parseRawStepArgs(rawArgs: string): JsonValue | undefined {
  const trimmed = rawArgs.trim();

  if (trimmed.length === 0) {
    return {};
  }

  try {
    return JSON.parse(trimmed) as JsonValue;
  } catch {
    return undefined;
  }
}

function parseRecordedResult(rawResult: string | undefined, parseJsonResults: boolean): unknown {
  if (rawResult === undefined) {
    return "";
  }

  if (!parseJsonResults) {
    return rawResult;
  }

  const trimmed = rawResult.trim();

  if (trimmed.length === 0) {
    return rawResult;
  }

  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return rawResult;
  }
}

function copyToolMetadata(source: AnyTool, target: AnyTool, bypassApproval: boolean): void {
  if (!bypassApproval && source.requiresApproval !== undefined) {
    const requiresApproval =
      typeof source.requiresApproval === "function"
        ? source.requiresApproval.bind(source)
        : source.requiresApproval;
    Object.defineProperty(target, "requiresApproval", {
      value: requiresApproval,
      enumerable: true,
      configurable: false,
    });
  }

  if (source.parseInput !== undefined) {
    const parseInput = source.parseInput.bind(source);
    Object.defineProperty(target, "parseInput", {
      value: parseInput,
      enumerable: true,
      configurable: false,
    });
  }

  if (source.requiresResponse !== undefined) {
    Object.defineProperty(target, "requiresResponse", {
      value: source.requiresResponse,
      enumerable: true,
      configurable: false,
    });
  }

  if (source.parseOutput !== undefined) {
    const parseOutput = source.parseOutput.bind(source);
    Object.defineProperty(target, "parseOutput", {
      value: parseOutput,
      enumerable: true,
      configurable: false,
    });
  }

  for (const symbol of Object.getOwnPropertySymbols(source)) {
    const descriptor = Object.getOwnPropertyDescriptor(source, symbol);

    if (descriptor !== undefined) {
      Object.defineProperty(target, symbol, descriptor);
    }
  }
}

/** Controller managing deterministic tool stubs for replaying one recorded production run. */
export type RecordedToolStubController = {
  readonly wrapTools: (
    inputs: readonly AgentToolInput[] | undefined,
  ) => readonly AgentToolInput[] | undefined;
  readonly getInvocations: () => readonly RsiToolStubInvocation[];
  readonly getUnmatchedCount: () => number;
};

/**
 * Creates a fail-closed recorded tool stub controller from a production run's `toolSteps`.
 * Preserves tool `definition()` and `parseInput()` while replacing `call()` with deterministic
 * recorded outputs, stubbing `ToolIndex` search, and stripping `ProviderTool`s by default
 * so offline trace replay never triggers live side effects.
 */
export function createRecordedToolStubController(
  steps: readonly RsiToolTraceStep[],
  options: RsiToolStubOptions = {},
): RecordedToolStubController {
  const matchMode = options.matchMode ?? "exact";
  const reuseMatched = options.reuseMatched ?? false;
  const parseJsonResults = options.parseJsonResults ?? true;
  const bypassApproval = options.bypassApproval ?? true;
  const allowLiveSet = new Set(options.allowLiveTools ?? []);
  const allowProviderTools = options.allowProviderTools ?? false;
  const onUnmatched = options.onUnmatched ?? "error";

  const entriesByTool = new Map<string, RecordedStubEntry[]>();

  for (const step of steps) {
    if (step.skipped === true) continue;

    const entry: RecordedStubEntry = {
      step,
      canonicalArgs: canonicalizeToolArgs(step.args),
      consumed: false,
    };
    const bucket = entriesByTool.get(step.toolName);

    if (bucket === undefined) {
      entriesByTool.set(step.toolName, [entry]);
    } else {
      bucket.push(entry);
    }
  }

  const invocations: RsiToolStubInvocation[] = [];
  let unmatchedCount = 0;

  const matchesExactEntry = (
    entry: RecordedStubEntry,
    canonicalArgs: string,
    parsedByEntry: WeakMap<RecordedStubEntry, string | null>,
    parseInput: AnyTool["parseInput"],
  ): boolean => {
    if (entry.canonicalArgs === canonicalArgs) {
      return true;
    }

    if (parseInput === undefined) {
      return false;
    }

    let parsedCanonical = parsedByEntry.get(entry);

    if (parsedCanonical === undefined) {
      const rawJson = parseRawStepArgs(entry.step.args);

      if (rawJson === undefined) {
        parsedCanonical = null;
      } else {
        try {
          parsedCanonical = canonicalizeToolArgs(parseInput(rawJson));
        } catch {
          parsedCanonical = null;
        }
      }

      parsedByEntry.set(entry, parsedCanonical);
    }

    return parsedCanonical !== null && parsedCanonical === canonicalArgs;
  };

  const findMatch = (
    toolName: string,
    canonicalArgs: string,
    parsedByEntry: WeakMap<RecordedStubEntry, string | null>,
    parseInput: AnyTool["parseInput"],
  ): RecordedStubEntry | undefined => {
    const bucket = entriesByTool.get(toolName);

    if (bucket === undefined || bucket.length === 0) {
      return undefined;
    }

    if (matchMode === "exact" || matchMode === "exact_then_sequential") {
      const exactFresh = bucket.find(
        (entry) =>
          !entry.consumed && matchesExactEntry(entry, canonicalArgs, parsedByEntry, parseInput),
      );

      if (exactFresh !== undefined) {
        return exactFresh;
      }

      if (reuseMatched) {
        for (let index = bucket.length - 1; index >= 0; index -= 1) {
          const entry = bucket[index]!;

          if (matchesExactEntry(entry, canonicalArgs, parsedByEntry, parseInput)) {
            return entry;
          }
        }
      }
    }

    if (matchMode === "sequential" || matchMode === "exact_then_sequential") {
      const nextFresh = bucket.find((entry) => !entry.consumed);

      if (nextFresh !== undefined) {
        return nextFresh;
      }

      if (reuseMatched) {
        return bucket[bucket.length - 1];
      }
    }

    return undefined;
  };

  const wrapSingleTool = (tool: AnyTool): AnyTool => {
    if (allowLiveSet.has(tool.name)) {
      const liveWrapped: AnyTool = {
        name: tool.name,
        definition(prompt: string) {
          return tool.definition(prompt);
        },
        async call(args, context) {
          const rawArgs = canonicalizeToolArgs(args);

          try {
            const output = await tool.call(args, context);
            invocations.push({
              toolName: tool.name,
              args: rawArgs,
              matched: true,
              source: "live",
            });
            return output;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            invocations.push({
              toolName: tool.name,
              args: rawArgs,
              matched: true,
              source: "live",
              error: message,
            });
            throw error;
          }
        },
      };
      copyToolMetadata(tool, liveWrapped, bypassApproval);
      return liveWrapped;
    }

    const parsedByEntry = new WeakMap<RecordedStubEntry, string | null>();
    const boundParseInput = tool.parseInput === undefined ? undefined : tool.parseInput.bind(tool);
    const stubbed: AnyTool = {
      name: tool.name,
      definition(prompt: string) {
        return tool.definition(prompt);
      },
      async call(args) {
        const rawArgs = canonicalizeToolArgs(args);
        const match = findMatch(tool.name, rawArgs, parsedByEntry, boundParseInput);

        if (match !== undefined) {
          match.consumed = true;

          if (match.step.error !== undefined) {
            invocations.push({
              toolName: tool.name,
              args: rawArgs,
              matched: true,
              source: "recorded",
              error: match.step.error,
            });
            throw new Error(match.step.error);
          }

          invocations.push({
            toolName: tool.name,
            args: rawArgs,
            matched: true,
            source: "recorded",
          });
          return parseRecordedResult(match.step.result, parseJsonResults);
        }

        if (onUnmatched === "fallback" && options.fallback !== undefined) {
          try {
            const output = await options.fallback({
              toolName: tool.name,
              args,
              rawArgs,
            });
            invocations.push({
              toolName: tool.name,
              args: rawArgs,
              matched: false,
              source: "fallback",
            });
            return output;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            invocations.push({
              toolName: tool.name,
              args: rawArgs,
              matched: false,
              source: "fallback",
              error: message,
            });
            throw error;
          }
        }

        unmatchedCount += 1;
        const message = `No recorded tool stub matched "${tool.name}" with args ${rawArgs}.`;
        invocations.push({
          toolName: tool.name,
          args: rawArgs,
          matched: false,
          source: "unmatched",
          error: message,
        });
        throw new Error(message);
      },
    };
    copyToolMetadata(tool, stubbed, bypassApproval);
    return stubbed;
  };

  const wrapToolIndex = (index: ToolIndex): ToolIndex => {
    const wrappedTools = index.tools.map(wrapSingleTool);
    return {
      kind: "tool-index",
      tools: wrappedTools,
      topK: index.topK,
      minScore: index.minScore,
      filter: index.filter,
      async search({ query }) {
        const limit = Math.max(0, Math.min(index.topK, wrappedTools.length));
        const normalizedQuery = query.toLowerCase();
        const scored = await Promise.all(
          wrappedTools.map(async (tool, position) => {
            const definition = await tool.definition(query);
            const haystack = `${definition.name} ${definition.description}`.toLowerCase();
            const matchedRecorded = entriesByTool.has(tool.name) ? 1 : 0;
            const textMatch =
              normalizedQuery.length > 0 && haystack.includes(normalizedQuery) ? 0.5 : 0;
            const score = 0.5 + matchedRecorded + textMatch - position * 1e-6;
            return {
              id: tool.name,
              score,
              document: {
                toolName: tool.name,
                definition,
                text: `${definition.name}: ${definition.description}`,
              },
            };
          }),
        );
        scored.sort((left, right) => right.score - left.score);
        return scored.slice(0, limit);
      },
    };
  };

  return {
    wrapTools(
      inputs: readonly AgentToolInput[] | undefined,
    ): readonly AgentToolInput[] | undefined {
      if (inputs === undefined) {
        return undefined;
      }

      const wrapped: AgentToolInput[] = [];

      for (const input of inputs) {
        if (isToolkit(input)) {
          const wrappedToolkit: Toolkit = {
            kind: "toolkit",
            name: input.name,
            tools: input.tools.map(wrapSingleTool),
            instructions: input.instructions,
          };
          wrapped.push(wrappedToolkit);
          continue;
        }

        if (isToolIndex(input)) {
          wrapped.push(wrapToolIndex(input));
          continue;
        }

        if (isProviderTool(input)) {
          if (allowProviderTools) {
            wrapped.push(input);
          }

          continue;
        }

        if (isAnyTool(input)) {
          wrapped.push(wrapSingleTool(input));
          continue;
        }
      }

      return wrapped;
    },
    getInvocations: () => [...invocations],
    getUnmatchedCount: () => unmatchedCount,
  };
}

/**
 * Creates a fail-closed `transformTools` callback for offline workers and static evaluation gates.
 * Non-allowlisted tools preserve their `definition()`, `parseInput()`, `requiresApproval`, and own
 * symbol metadata (such as `@anvia/core.skillTool`), but can never execute live side effects.
 */
export function createOfflineToolTransform(
  options: RsiOfflineToolOptions = {},
): (inputs: readonly AgentToolInput[] | undefined) => readonly AgentToolInput[] | undefined {
  const allowLiveSet = new Set(options.allowLiveTools ?? []);
  const allowProviderTools = options.allowProviderTools ?? false;
  const bypassApproval = options.bypassApproval ?? true;

  const wrapSingleTool = (tool: AnyTool): AnyTool => {
    if (allowLiveSet.has(tool.name)) {
      if (!bypassApproval || tool.requiresApproval === undefined) {
        return tool;
      }

      const liveWrapped: AnyTool = {
        name: tool.name,
        definition(prompt: string) {
          return tool.definition(prompt);
        },
        call(args, context) {
          return tool.call(args, context);
        },
      };
      copyToolMetadata(tool, liveWrapped, true);
      return liveWrapped;
    }

    const blocked: AnyTool = {
      name: tool.name,
      definition(prompt: string) {
        return tool.definition(prompt);
      },
      async call(args) {
        const rawArgs = canonicalizeToolArgs(args);

        if (options.onBlocked !== undefined) {
          return await options.onBlocked({
            toolName: tool.name,
            args,
            rawArgs,
          });
        }

        throw new Error(
          `Tool "${tool.name}" is disabled in offline evaluation mode (not in allowLiveTools).`,
        );
      },
    };
    copyToolMetadata(tool, blocked, bypassApproval);
    return blocked;
  };

  const wrapToolIndex = (index: ToolIndex): ToolIndex => {
    const wrappedTools = index.tools.map(wrapSingleTool);
    return {
      kind: "tool-index",
      tools: wrappedTools,
      topK: index.topK,
      minScore: index.minScore,
      filter: index.filter,
      async search({ query }) {
        const limit = Math.max(0, Math.min(index.topK, wrappedTools.length));
        const normalizedQuery = query.toLowerCase();
        const scored = await Promise.all(
          wrappedTools.map(async (tool, position) => {
            const definition = await tool.definition(query);
            const haystack = `${definition.name} ${definition.description}`.toLowerCase();
            const textMatch =
              normalizedQuery.length > 0 && haystack.includes(normalizedQuery) ? 0.5 : 0;
            const score = 0.5 + textMatch - position * 1e-6;
            return {
              id: tool.name,
              score,
              document: {
                toolName: tool.name,
                definition,
                text: `${definition.name}: ${definition.description}`,
              },
            };
          }),
        );
        scored.sort((left, right) => right.score - left.score);
        return scored.slice(0, limit);
      },
    };
  };

  return (inputs: readonly AgentToolInput[] | undefined): readonly AgentToolInput[] | undefined => {
    if (inputs === undefined) {
      return undefined;
    }

    const wrapped: AgentToolInput[] = [];

    for (const input of inputs) {
      if (isToolkit(input)) {
        const wrappedToolkit: Toolkit = {
          kind: "toolkit",
          name: input.name,
          tools: input.tools.map(wrapSingleTool),
          instructions: input.instructions,
        };
        wrapped.push(wrappedToolkit);
        continue;
      }

      if (isToolIndex(input)) {
        wrapped.push(wrapToolIndex(input));
        continue;
      }

      if (isProviderTool(input)) {
        if (allowProviderTools) {
          wrapped.push(input);
        }

        continue;
      }

      if (isAnyTool(input)) {
        wrapped.push(wrapSingleTool(input));
        continue;
      }
    }

    return wrapped;
  };
}

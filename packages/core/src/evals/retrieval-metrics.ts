import { validatePositiveInteger, validateThreshold } from "./advanced-metrics/shared";
import { EvalOutcome } from "./outcome";
import { resolveExpected } from "./selectors";
import type {
  EvalCaseRequirements,
  EvalMetric,
  EvalMetricArgs,
  SelectorOrValue,
  ValueSelector,
} from "./types";

type RelevantIds = string | readonly string[];

export type RetrievalMetricOptions<Input, Output, Expected = unknown> = {
  name?: string | undefined;
  required?: boolean | undefined;
  /** The ids that should be found. Defaults to `case.expected`. */
  expected?: SelectorOrValue<Input, Output, Expected, RelevantIds> | undefined;
  /** The retrieved ids, best first. Defaults to the target's output: search results or ids. */
  retrieved?: ValueSelector<Input, Output, Expected, readonly string[]> | undefined;
};

export type RecallAtKOptions<
  Input,
  Output,
  Expected = unknown,
  K extends number = number,
> = RetrievalMetricOptions<Input, Output, Expected> & {
  /** How many of the top results to check. */
  k: K;
  /** The lowest passing score. Defaults to `1`: every expected id must be found. */
  threshold?: number | undefined;
};

/** Scores the share of expected documents found in the top `k` search results. */
export function recallAtK<
  Input,
  Output,
  Expected = unknown,
  const K extends number = number,
  const Name extends string = `recall_at_${K}`,
>(
  options: RecallAtKOptions<Input, Output, Expected, K> & {
    name?: Name | undefined;
    expected: Exclude<RecallAtKOptions<Input, Output, Expected, K>["expected"], undefined>;
  },
): EvalMetric<Input, Output, number, Expected, Name>;
export function recallAtK<
  Input,
  Output,
  Expected = unknown,
  const K extends number = number,
  const Name extends string = `recall_at_${K}`,
>(
  options: Omit<RecallAtKOptions<Input, Output, Expected, K>, "expected"> & {
    name?: Name | undefined;
    expected?: undefined;
  },
): EvalMetric<Input, Output, number, Expected, Name, { expected: RelevantIds }>;
export function recallAtK<
  Input,
  Output,
  Expected = unknown,
  const K extends number = number,
  const Name extends string = `recall_at_${K}`,
>(
  options: RecallAtKOptions<Input, Output, Expected, K> & { name?: Name | undefined },
): EvalMetric<Input, Output, number, Expected, Name, EvalCaseRequirements> {
  const k = validatePositiveInteger(options.k, "k");
  const threshold = validateThreshold(options.threshold ?? 1);
  return {
    name: (options.name ?? `recall_at_${k}`) as Name,
    required: options.required ?? true,
    dataType: "NUMERIC",
    direction: "higher_is_better",
    threshold,
    async evaluate(args) {
      const ids = await resolveIds(options, args);

      if ("invalid" in ids) return EvalOutcome.invalid(ids.invalid);

      const top = ids.retrieved.slice(0, k);
      const missing = ids.expected.filter((id) => !top.includes(id));
      const score = (ids.expected.length - missing.length) / ids.expected.length;
      return score >= threshold
        ? EvalOutcome.pass(score)
        : EvalOutcome.fail(score, {
            comment: `Not in the top ${k}: ${missing.join(", ")}. Found: ${formatIds(top)}.`,
          });
    },
  };
}

export type ReciprocalRankOptions<Input, Output, Expected = unknown> = RetrievalMetricOptions<
  Input,
  Output,
  Expected
> & {
  /** The lowest passing score. By default, finding an expected document at any rank passes. */
  threshold?: number | undefined;
};

/** Scores how high the first expected document ranks: `1` for first, `0.5` for second, and so on. */
export function reciprocalRank<
  Input,
  Output,
  Expected = unknown,
  const Name extends string = "reciprocal_rank",
>(
  options: ReciprocalRankOptions<Input, Output, Expected> & {
    name?: Name | undefined;
    expected: Exclude<ReciprocalRankOptions<Input, Output, Expected>["expected"], undefined>;
  },
): EvalMetric<Input, Output, number, Expected, Name>;
export function reciprocalRank<
  Input,
  Output,
  Expected = unknown,
  const Name extends string = "reciprocal_rank",
>(
  options?: Omit<ReciprocalRankOptions<Input, Output, Expected>, "expected"> & {
    name?: Name | undefined;
    expected?: undefined;
  },
): EvalMetric<Input, Output, number, Expected, Name, { expected: RelevantIds }>;
export function reciprocalRank<
  Input,
  Output,
  Expected = unknown,
  const Name extends string = "reciprocal_rank",
>(
  options: ReciprocalRankOptions<Input, Output, Expected> & { name?: Name | undefined } = {},
): EvalMetric<Input, Output, number, Expected, Name, EvalCaseRequirements> {
  const threshold =
    options.threshold === undefined ? undefined : validateThreshold(options.threshold);
  return {
    name: (options.name ?? "reciprocal_rank") as Name,
    required: options.required ?? true,
    dataType: "NUMERIC",
    direction: "higher_is_better",
    threshold,
    async evaluate(args) {
      const ids = await resolveIds(options, args);

      if ("invalid" in ids) return EvalOutcome.invalid(ids.invalid);

      const position = ids.retrieved.findIndex((id) => ids.expected.includes(id));
      const score = position === -1 ? 0 : 1 / (position + 1);
      const passed = threshold === undefined ? score > 0 : score >= threshold;
      return passed
        ? EvalOutcome.pass(score)
        : EvalOutcome.fail(score, {
            comment: `Expected ${ids.expected.join(" or ")}. Found: ${formatIds(ids.retrieved)}.`,
          });
    },
  };
}

type ResolvedIds =
  | { expected: readonly string[]; retrieved: readonly string[] }
  | { invalid: string };

async function resolveIds<Input, Output, Expected>(
  options: RetrievalMetricOptions<Input, Output, Expected>,
  args: EvalMetricArgs<Input, Output, Expected>,
): Promise<ResolvedIds> {
  const expectedValue: unknown = await resolveExpected(options.expected, args);
  const expected = readIds(typeof expectedValue === "string" ? [expectedValue] : expectedValue);

  if (expected === undefined || expected.length === 0) {
    return { invalid: "Retrieval metrics need at least one expected document id." };
  }

  const retrieved = readIds(
    options.retrieved === undefined ? args.output : await options.retrieved(args),
  );

  if (retrieved === undefined) {
    return {
      invalid:
        "Retrieval metrics need search results or ids as the target output. Use retrieved to select them.",
    };
  }

  return { expected, retrieved };
}

function readIds(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;

  const ids = value.map((item: unknown) =>
    typeof item === "object" && item !== null && "id" in item ? item.id : item,
  );
  return ids.every((id): id is string => typeof id === "string") ? [...new Set(ids)] : undefined;
}

function formatIds(ids: readonly string[]): string {
  return ids.length === 0 ? "nothing" : ids.join(", ");
}

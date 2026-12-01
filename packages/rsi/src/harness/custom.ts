import type { JsonObject, JsonValue } from "@anvia/core/completion";
import { z, type ZodType } from "zod";
import { RsiBoundsError } from "../errors.js";
import type {
  EvolvableCustomCollectionSpec,
  EvolvableCustomSurfaceSpec,
  EvolvableCustomValueSpec,
  RsiCustomCollectionPatch,
  RsiCustomSurfacePatch,
  RsiCustomValidationResult,
} from "../types.js";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_JSON_DEPTH = 32;
const DEFAULT_COLLECTION_ID_FIELD = "id";

/** Helper with full TypeScript inference for defining a single typed custom evolvable value surface. */
export function defineCustomValue<T, ContextDocument = unknown>(
  spec: EvolvableCustomValueSpec<T, ContextDocument>,
): EvolvableCustomSurfaceSpec<ContextDocument> {
  return spec as unknown as EvolvableCustomSurfaceSpec<ContextDocument>;
}

/** Helper with full TypeScript inference for defining a keyed custom evolvable collection surface. */
export function defineCustomCollection<
  Item extends Record<string, unknown>,
  ContextDocument = unknown,
>(
  spec: Omit<EvolvableCustomCollectionSpec<Item, ContextDocument>, "kind"> & {
    readonly kind?: "collection" | undefined;
  },
): EvolvableCustomSurfaceSpec<ContextDocument> {
  return {
    ...spec,
    kind: "collection",
  } as unknown as EvolvableCustomSurfaceSpec<ContextDocument>;
}

/** Type guard distinguishing a `collection` custom surface from a `value` custom surface. */
export function isCustomCollectionSurface<ContextDocument>(
  surface: EvolvableCustomSurfaceSpec<ContextDocument>,
): surface is Extract<
  EvolvableCustomSurfaceSpec<ContextDocument>,
  { readonly kind: "collection" }
> {
  return surface.kind === "collection";
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function compareStringsCodeUnit(left: string, right: string): number {
  if (left < right) return -1;

  if (left > right) return 1;

  return 0;
}

function collectValidationMessages(
  issues: string[],
  prefix: string,
  result: RsiCustomValidationResult,
): void {
  if (result === undefined) return;

  if (typeof result === "string") {
    if (result.trim().length > 0) {
      issues.push(`${prefix}: ${result}`);
    }

    return;
  }

  for (const message of result) {
    if (typeof message === "string" && message.trim().length > 0) {
      issues.push(`${prefix}: ${message}`);
    }
  }
}

function invokeValidationHook(
  issues: string[],
  prefix: string,
  hook: (next: unknown, prev: unknown) => RsiCustomValidationResult,
  next: unknown,
  prev: unknown,
): void {
  try {
    const nextCopy = structuredClone(next);
    const prevCopy = prev !== undefined ? structuredClone(prev) : undefined;
    collectValidationMessages(issues, prefix, hook(nextCopy, prevCopy));
  } catch (error) {
    const message =
      error instanceof Error && error.message.length > 0 ? error.message : String(error);
    issues.push(`${prefix}: ${message}`);
  }
}

function assertValidJsonValue(issues: string[], value: unknown, path: string, depth = 0): boolean {
  if (depth > MAX_JSON_DEPTH) {
    issues.push(`${path} exceeds maximum JSON nesting depth (${MAX_JSON_DEPTH}).`);
    return false;
  }

  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      issues.push(`${path} must be a finite number.`);
      return false;
    }

    return true;
  }

  if (Array.isArray(value)) {
    let valid = true;

    for (let index = 0; index < value.length; index += 1) {
      if (!assertValidJsonValue(issues, value[index], `${path}[${index}]`, depth + 1)) {
        valid = false;
      }
    }

    return valid;
  }

  if (isPlainRecord(value)) {
    let valid = true;

    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) {
        issues.push(`${path} contains forbidden key "${key}".`);
        valid = false;
        continue;
      }

      const entry = value[key];

      if (entry === undefined) continue;

      if (!assertValidJsonValue(issues, entry, `${path}.${key}`, depth + 1)) {
        valid = false;
      }
    }

    return valid;
  }

  issues.push(`${path} must be a JSON-serializable value.`);
  return false;
}

function normalizeJsonValue(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function serializeJsonByteLength(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function formatZodIssues(prefix: string, error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? `.${issue.path.join(".")}` : "";
    return `${prefix}${path}: ${issue.message}`;
  });
}

function readCollectionItemId(
  item: Record<string, unknown>,
  idField: string,
  path: string,
  issues: string[],
): string | undefined {
  const raw = Object.hasOwn(item, idField) ? item[idField] : undefined;

  if (typeof raw !== "string" || raw.includes("\u0000") || raw.trim().length === 0) {
    issues.push(`${path}.${idField} must be a non-empty string without NUL bytes.`);
    return undefined;
  }

  return raw;
}

function parseCollectionItem(
  surface: Extract<EvolvableCustomSurfaceSpec<unknown>, { readonly kind: "collection" }>,
  rawItem: unknown,
  itemPath: string,
  issues: string[],
): { readonly item: JsonObject; readonly itemId: string } | undefined {
  if (!isPlainRecord(rawItem)) {
    issues.push(`${itemPath} must be a JSON object.`);
    return undefined;
  }

  if (!assertValidJsonValue(issues, rawItem, itemPath)) {
    return undefined;
  }

  const parsed = surface.itemSchema.safeParse(rawItem);

  if (!parsed.success) {
    issues.push(...formatZodIssues(itemPath, parsed.error));
    return undefined;
  }

  if (!isPlainRecord(parsed.data)) {
    issues.push(`${itemPath} must parse to a JSON object.`);
    return undefined;
  }

  if (!assertValidJsonValue(issues, parsed.data, itemPath)) {
    return undefined;
  }

  const item = normalizeJsonValue(parsed.data) as JsonObject;
  const idField = surface.idField ?? DEFAULT_COLLECTION_ID_FIELD;
  const itemId = readCollectionItemId(item, idField, itemPath, issues);

  if (itemId === undefined) {
    return undefined;
  }

  return { item, itemId };
}

function assertValidSurfaceKey(key: string, issues: string[]): boolean {
  if (
    FORBIDDEN_KEYS.has(key) ||
    key.includes("\u0000") ||
    key.includes(".") ||
    key.trim().length === 0 ||
    key !== key.trim()
  ) {
    issues.push(
      `evolvable.custom key "${key}" must be a trimmed non-empty identifier without ".", NUL bytes, or prototype keys.`,
    );
    return false;
  }

  return true;
}

/** Validates the developer-supplied `evolvable.custom` surface declarations. */
export function assertValidCustomSurfacesSpec<ContextDocument>(
  custom: Readonly<Record<string, EvolvableCustomSurfaceSpec<ContextDocument>>> | undefined,
  issues: string[],
): void {
  if (custom === undefined) return;

  for (const [key, surface] of Object.entries(custom)) {
    if (!assertValidSurfaceKey(key, issues)) {
      continue;
    }

    if (isCustomCollectionSurface(surface)) {
      const idField = surface.idField ?? DEFAULT_COLLECTION_ID_FIELD;

      if (
        FORBIDDEN_KEYS.has(idField) ||
        idField.includes("\u0000") ||
        idField.trim().length === 0 ||
        idField !== idField.trim()
      ) {
        issues.push(`evolvable.custom.${key}.idField must be a valid non-empty property name.`);
      }

      if (
        surface.maxItems !== undefined &&
        (!Number.isInteger(surface.maxItems) || surface.maxItems < 0)
      ) {
        issues.push(`evolvable.custom.${key}.maxItems must be a non-negative integer.`);
      }

      if (
        surface.maxItemBytes !== undefined &&
        (!Number.isInteger(surface.maxItemBytes) || surface.maxItemBytes < 1)
      ) {
        issues.push(`evolvable.custom.${key}.maxItemBytes must be a positive integer.`);
      }

      if (surface.initial !== undefined && !Array.isArray(surface.initial)) {
        issues.push(`evolvable.custom.${key}.initial must be an array.`);
      }
    } else {
      if (surface.kind !== undefined && surface.kind !== "value") {
        issues.push(`evolvable.custom.${key}.kind must be "value" or "collection".`);
      }

      if (
        surface.maxBytes !== undefined &&
        (!Number.isInteger(surface.maxBytes) || surface.maxBytes < 1)
      ) {
        issues.push(`evolvable.custom.${key}.maxBytes must be a positive integer.`);
      }
    }
  }
}

/** Builds initial `HarnessConfig.custom` entries from `evolvable.custom`. */
export function buildInitialCustomConfig<ContextDocument>(
  custom: Readonly<Record<string, EvolvableCustomSurfaceSpec<ContextDocument>>> | undefined,
): Record<string, JsonValue> | undefined {
  if (custom === undefined) return undefined;

  const entries = Object.entries(custom);

  if (entries.length === 0) return undefined;

  const issues: string[] = [];
  const result: Record<string, JsonValue> = {};

  for (const [key, surface] of entries) {
    const rawValue = isCustomCollectionSurface(surface)
      ? [...(surface.initial ?? [])]
      : surface.initial;

    if (!assertValidJsonValue(issues, rawValue, `evolvable.custom.${key}.initial`)) {
      continue;
    }

    result[key] = normalizeJsonValue(rawValue);
  }

  if (issues.length > 0) {
    throw new RsiBoundsError("Invalid initial value for evolvable.custom.", issues);
  }

  return result;
}

/** Validates `HarnessConfig.custom` against all declared custom surface schemas and bounds. */
export function validateCustomConfig<ContextDocument>(
  spec: Readonly<Record<string, EvolvableCustomSurfaceSpec<ContextDocument>>> | undefined,
  custom: Readonly<Record<string, JsonValue>> | undefined,
  issues: string[],
  prevCustom?: Readonly<Record<string, JsonValue>> | undefined,
): Record<string, JsonValue> | undefined {
  if (custom === undefined) return undefined;

  if (spec === undefined) {
    issues.push('Field "custom" is not evolvable.');
    return undefined;
  }

  if (!isPlainRecord(custom)) {
    issues.push('Field "custom" must be a record of custom surface values.');
    return undefined;
  }

  const normalized: Record<string, JsonValue> = {};

  for (const [key, rawValue] of Object.entries(custom)) {
    if (FORBIDDEN_KEYS.has(key)) {
      issues.push(`Custom surface key "${key}" is not permitted.`);
      continue;
    }

    const surface = Object.hasOwn(spec, key) ? spec[key] : undefined;

    if (surface === undefined) {
      issues.push(`Custom surface "${key}" is not evolvable.`);
      continue;
    }

    const prevValue =
      prevCustom !== undefined && Object.hasOwn(prevCustom, key) ? prevCustom[key] : undefined;

    if (isCustomCollectionSurface(surface)) {
      const validatedItems = validateCollectionValue(
        key,
        surface,
        rawValue,
        Array.isArray(prevValue) ? (prevValue as readonly JsonObject[]) : undefined,
        issues,
      );

      if (validatedItems !== undefined) {
        normalized[key] = validatedItems;
      }
    } else {
      const validatedValue = validateSingleValue(key, surface, rawValue, prevValue, issues);

      if (validatedValue !== undefined) {
        normalized[key] = validatedValue;
      }
    }
  }

  return normalized;
}

function validateSingleValue<ContextDocument>(
  key: string,
  surface: Exclude<EvolvableCustomSurfaceSpec<ContextDocument>, { readonly kind: "collection" }>,
  rawValue: unknown,
  prevValue: JsonValue | undefined,
  issues: string[],
): JsonValue | undefined {
  const path = `custom.${key}`;

  if (!assertValidJsonValue(issues, rawValue, path)) {
    return undefined;
  }

  const parsed = surface.schema.safeParse(rawValue);

  if (!parsed.success) {
    issues.push(...formatZodIssues(path, parsed.error));
    return undefined;
  }

  if (!assertValidJsonValue(issues, parsed.data, path)) {
    return undefined;
  }

  const value = normalizeJsonValue(parsed.data);

  if (surface.maxBytes !== undefined) {
    const bytes = serializeJsonByteLength(value);

    if (bytes > surface.maxBytes) {
      issues.push(`${path} size (${bytes} bytes) exceeds maxBytes (${surface.maxBytes}).`);
    }
  }

  if (surface.validate !== undefined) {
    const validate = surface.validate as (
      next: unknown,
      prev: unknown,
    ) => RsiCustomValidationResult;
    invokeValidationHook(issues, path, validate, value, prevValue);
  }

  return value;
}

function validateCollectionValue<ContextDocument>(
  key: string,
  surface: Extract<EvolvableCustomSurfaceSpec<ContextDocument>, { readonly kind: "collection" }>,
  rawValue: unknown,
  prevItems: readonly JsonObject[] | undefined,
  issues: string[],
): JsonValue | undefined {
  const path = `custom.${key}`;

  if (!Array.isArray(rawValue)) {
    issues.push(`${path} must be an array of collection entries.`);
    return undefined;
  }

  if (surface.maxItems !== undefined && rawValue.length > surface.maxItems) {
    issues.push(`${path} count (${rawValue.length}) exceeds maxItems (${surface.maxItems}).`);
  }

  const idField = surface.idField ?? DEFAULT_COLLECTION_ID_FIELD;
  const prevById = new Map<string, JsonObject>();

  if (prevItems !== undefined) {
    for (const prevItem of prevItems) {
      if (isPlainRecord(prevItem) && Object.hasOwn(prevItem, idField)) {
        const prevId = prevItem[idField];

        if (typeof prevId === "string") {
          prevById.set(prevId, prevItem);
        }
      }
    }
  }

  const seenIds = new Set<string>();
  const validatedItems: JsonObject[] = [];
  let droppedItem = false;

  for (let index = 0; index < rawValue.length; index += 1) {
    const rawItem = rawValue[index];
    const itemPath = `${path}[${index}]`;
    const parsedEntry = parseCollectionItem(surface, rawItem, itemPath, issues);

    if (parsedEntry === undefined) {
      droppedItem = true;
      continue;
    }

    const { item, itemId } = parsedEntry;

    if (seenIds.has(itemId)) {
      issues.push(`${path} contains duplicate ${idField} "${itemId}".`);
      droppedItem = true;
      continue;
    }

    seenIds.add(itemId);

    if (surface.maxItemBytes !== undefined) {
      const bytes = serializeJsonByteLength(item);

      if (bytes > surface.maxItemBytes) {
        issues.push(
          `${path}["${itemId}"] size (${bytes} bytes) exceeds maxItemBytes (${surface.maxItemBytes}).`,
        );
      }
    }

    if (surface.validateItem !== undefined) {
      const validateItem = surface.validateItem as (
        next: unknown,
        prev: unknown,
      ) => RsiCustomValidationResult;
      invokeValidationHook(
        issues,
        `${path}["${itemId}"]`,
        validateItem,
        item,
        prevById.get(itemId),
      );
    }

    validatedItems.push(item);
  }

  if (surface.validate !== undefined && !droppedItem) {
    const validate = surface.validate as (
      next: unknown,
      prev: unknown,
    ) => RsiCustomValidationResult;
    invokeValidationHook(issues, path, validate, validatedItems, prevItems);
  }

  return validatedItems;
}

/** Applies `HarnessPatch.custom` entries onto the current `HarnessConfig.custom` map. */
export function applyCustomPatches<ContextDocument>(
  spec: Readonly<Record<string, EvolvableCustomSurfaceSpec<ContextDocument>>> | undefined,
  baseCustom: Readonly<Record<string, JsonValue>> | undefined,
  patchCustom: Readonly<Record<string, RsiCustomSurfacePatch>>,
  issues: string[],
): Record<string, JsonValue> | undefined {
  if (spec === undefined) {
    issues.push('Field "custom" is not evolvable.');
    return baseCustom !== undefined ? structuredClone({ ...baseCustom }) : undefined;
  }

  if (!isPlainRecord(patchCustom)) {
    issues.push('Field "custom" must be a record of custom surface patches.');
    return baseCustom !== undefined ? structuredClone({ ...baseCustom }) : undefined;
  }

  const nextCustom: Record<string, JsonValue> =
    baseCustom !== undefined ? structuredClone({ ...baseCustom }) : {};

  for (const [key, patchEntry] of Object.entries(patchCustom)) {
    if (patchEntry === undefined) continue;

    if (FORBIDDEN_KEYS.has(key)) {
      issues.push(`Custom surface key "${key}" is not permitted.`);
      continue;
    }

    const surface = Object.hasOwn(spec, key) ? spec[key] : undefined;

    if (surface === undefined) {
      issues.push(`Custom surface "${key}" is not evolvable.`);
      continue;
    }

    if (isCustomCollectionSurface(surface)) {
      nextCustom[key] = applyCollectionPatch(
        key,
        surface,
        Object.hasOwn(nextCustom, key) ? nextCustom[key] : undefined,
        patchEntry,
        issues,
      );
    } else {
      if (!assertValidJsonValue(issues, patchEntry, `custom.${key}`)) {
        continue;
      }

      nextCustom[key] = normalizeJsonValue(patchEntry);
    }
  }

  return nextCustom;
}

function seedCollectionItems<ContextDocument>(
  surface: Extract<EvolvableCustomSurfaceSpec<ContextDocument>, { readonly kind: "collection" }>,
  currentValue: JsonValue | undefined,
): Map<string, JsonObject> {
  const idField = surface.idField ?? DEFAULT_COLLECTION_ID_FIELD;
  const itemsById = new Map<string, JsonObject>();

  if (Array.isArray(currentValue)) {
    for (const item of currentValue) {
      if (isPlainRecord(item) && Object.hasOwn(item, idField)) {
        const id = item[idField];

        if (typeof id === "string") {
          itemsById.set(id, structuredClone(item) as JsonObject);
        }
      }
    }

    return itemsById;
  }

  for (const rawItem of surface.initial ?? []) {
    const parsed = surface.itemSchema.safeParse(rawItem);
    const candidate = parsed.success && isPlainRecord(parsed.data) ? parsed.data : rawItem;

    if (isPlainRecord(candidate) && Object.hasOwn(candidate, idField)) {
      const id = candidate[idField];

      if (typeof id === "string") {
        itemsById.set(id, normalizeJsonValue(candidate) as JsonObject);
      }
    }
  }

  return itemsById;
}

function applyCollectionPatch<ContextDocument>(
  key: string,
  surface: Extract<EvolvableCustomSurfaceSpec<ContextDocument>, { readonly kind: "collection" }>,
  currentValue: JsonValue | undefined,
  patchEntry: unknown,
  issues: string[],
): JsonValue {
  const path = `custom.${key}`;
  const itemsById = seedCollectionItems(surface, currentValue);

  if (!isPlainRecord(patchEntry)) {
    issues.push(`${path} patch must be an object with optional "upsert" and "remove" arrays.`);
    return [...itemsById.values()];
  }

  for (const prop of Object.keys(patchEntry)) {
    if (prop !== "upsert" && prop !== "remove") {
      issues.push(`${path} patch contains unsupported key "${prop}".`);
    }
  }

  const upsert = patchEntry.upsert;
  const remove = patchEntry.remove;

  if (upsert !== undefined && !Array.isArray(upsert)) {
    issues.push(`${path}.upsert must be an array.`);
    return [...itemsById.values()];
  }

  if (remove !== undefined && !Array.isArray(remove)) {
    issues.push(`${path}.remove must be an array of IDs.`);
    return [...itemsById.values()];
  }

  const idField = surface.idField ?? DEFAULT_COLLECTION_ID_FIELD;
  const allowCreate = surface.allowCreate ?? true;
  const allowUpdate = surface.allowUpdate ?? true;
  const allowDelete = surface.allowDelete ?? true;

  const initialIds = new Set(itemsById.keys());
  const removedIds = new Set<string>();

  for (const rawId of remove ?? []) {
    if (typeof rawId !== "string" || rawId.includes("\u0000") || rawId.trim().length === 0) {
      issues.push(`${path}.remove entries must be non-empty strings without NUL bytes.`);
      continue;
    }

    if (!allowDelete) {
      issues.push(`Deleting "${rawId}" in ${path} is disallowed by allowDelete.`);
      continue;
    }

    removedIds.add(rawId);
    itemsById.delete(rawId);
  }

  const seenUpsertIds = new Set<string>();

  for (let index = 0; index < (upsert ?? []).length; index += 1) {
    const rawItem = upsert![index];
    const itemPath = `${path}.upsert[${index}]`;
    const parsedEntry = parseCollectionItem(surface, rawItem, itemPath, issues);

    if (parsedEntry === undefined) {
      continue;
    }

    const { item, itemId } = parsedEntry;

    if (seenUpsertIds.has(itemId)) {
      issues.push(`${path}.upsert contains duplicate ${idField} "${itemId}".`);
      continue;
    }

    seenUpsertIds.add(itemId);

    if (removedIds.has(itemId)) {
      issues.push(
        `${path} entry "${itemId}" cannot be both removed and upserted in the same patch.`,
      );
      continue;
    }

    const existedBefore = initialIds.has(itemId);

    if (existedBefore && !allowUpdate) {
      issues.push(`Updating "${itemId}" in ${path} is disallowed by allowUpdate.`);
      continue;
    }

    if (!existedBefore && !allowCreate) {
      issues.push(`Creating "${itemId}" in ${path} is disallowed by allowCreate.`);
      continue;
    }

    itemsById.set(itemId, item);
  }

  return [...itemsById.values()];
}

/** Computes minimal per-surface override patches for `custom` when layering scopes. */
export function computeCustomOverridePatch<ContextDocument>(
  baseCustom: Readonly<Record<string, JsonValue>> | undefined,
  targetCustom: Readonly<Record<string, JsonValue>> | undefined,
  spec: Readonly<Record<string, EvolvableCustomSurfaceSpec<ContextDocument>>> | undefined,
  deepEqual: (left: unknown, right: unknown) => boolean,
): Record<string, RsiCustomSurfacePatch> | undefined {
  if (targetCustom === undefined) return undefined;

  const overrides: Record<string, RsiCustomSurfacePatch> = {};

  for (const [key, targetValue] of Object.entries(targetCustom)) {
    const baseValue =
      baseCustom !== undefined && Object.hasOwn(baseCustom, key) ? baseCustom[key] : undefined;
    const surface = spec !== undefined && Object.hasOwn(spec, key) ? spec[key] : undefined;

    if (surface !== undefined && isCustomCollectionSurface(surface)) {
      const collectionPatch = computeCollectionOverridePatch(
        baseValue,
        targetValue,
        surface.idField ?? DEFAULT_COLLECTION_ID_FIELD,
        deepEqual,
      );

      if (collectionPatch !== undefined) {
        overrides[key] = collectionPatch;
      }

      continue;
    }

    if (!deepEqual(baseValue, targetValue)) {
      overrides[key] = structuredClone(targetValue);
    }
  }

  return Object.keys(overrides).length > 0 ? overrides : undefined;
}

function computeCollectionOverridePatch(
  baseValue: JsonValue | undefined,
  targetValue: JsonValue,
  idField: string,
  deepEqual: (left: unknown, right: unknown) => boolean,
): RsiCustomCollectionPatch | undefined {
  if (!Array.isArray(targetValue)) return undefined;

  const baseById = new Map<string, JsonObject>();

  if (Array.isArray(baseValue)) {
    for (const item of baseValue) {
      if (isPlainRecord(item) && Object.hasOwn(item, idField)) {
        const id = item[idField];

        if (typeof id === "string") {
          baseById.set(id, item as JsonObject);
        }
      }
    }
  }

  const targetIds = new Set<string>();
  const upsert: JsonObject[] = [];

  for (const item of targetValue) {
    if (!isPlainRecord(item) || !Object.hasOwn(item, idField)) continue;

    const id = item[idField];

    if (typeof id !== "string") continue;

    targetIds.add(id);
    const prior = baseById.get(id);

    if (prior === undefined || !deepEqual(prior, item)) {
      upsert.push(structuredClone(item) as JsonObject);
    }
  }

  const remove: string[] = [];

  for (const id of baseById.keys()) {
    if (!targetIds.has(id)) {
      remove.push(id);
    }
  }

  if (upsert.length === 0 && remove.length === 0) {
    return undefined;
  }

  return {
    upsert: upsert.length > 0 ? upsert : undefined,
    remove: remove.length > 0 ? remove : undefined,
  };
}

function safeToJsonSchema(schema: ZodType<unknown>): JsonValue | undefined {
  try {
    const jsonSchema = z.toJSONSchema(schema, { unrepresentable: "any" });
    return JSON.parse(JSON.stringify(jsonSchema)) as JsonValue;
  } catch {
    return undefined;
  }
}

/** Produces a JSON-serializable bounds & schema summary of `evolvable.custom` for the Coach and `skeletonHash`. */
export function describeCustomBounds<ContextDocument>(
  custom: Readonly<Record<string, EvolvableCustomSurfaceSpec<ContextDocument>>> | undefined,
): JsonObject | undefined {
  if (custom === undefined) return undefined;

  const entries = Object.entries(custom).sort(([left], [right]) =>
    compareStringsCodeUnit(left, right),
  );

  if (entries.length === 0) return undefined;

  const result: Record<string, JsonValue> = {};

  for (const [key, surface] of entries) {
    if (isCustomCollectionSurface(surface)) {
      const entry: Record<string, JsonValue> = {
        kind: "collection",
        idField: surface.idField ?? DEFAULT_COLLECTION_ID_FIELD,
        allowCreate: surface.allowCreate ?? true,
        allowUpdate: surface.allowUpdate ?? true,
        allowDelete: surface.allowDelete ?? true,
      };

      if (surface.description !== undefined) {
        entry.description = surface.description;
      }

      if (surface.maxItems !== undefined) {
        entry.maxItems = surface.maxItems;
      }

      if (surface.maxItemBytes !== undefined) {
        entry.maxItemBytes = surface.maxItemBytes;
      }

      const itemJsonSchema = safeToJsonSchema(surface.itemSchema);

      if (itemJsonSchema !== undefined) {
        entry.itemSchema = itemJsonSchema;
      }

      result[key] = entry;
    } else {
      const entry: Record<string, JsonValue> = {
        kind: "value",
      };

      if (surface.description !== undefined) {
        entry.description = surface.description;
      }

      if (surface.maxBytes !== undefined) {
        entry.maxBytes = surface.maxBytes;
      }

      const valueJsonSchema = safeToJsonSchema(surface.schema);

      if (valueJsonSchema !== undefined) {
        entry.schema = valueJsonSchema;
      }

      result[key] = entry;
    }
  }

  return result;
}

/** Builds a concrete Zod schema for `HarnessPatch.custom` from the registered custom surfaces. */
export function buildCustomPatchZodSchema<ContextDocument>(
  custom: Readonly<Record<string, EvolvableCustomSurfaceSpec<ContextDocument>>> | undefined,
): z.ZodType<Record<string, RsiCustomSurfacePatch>> | undefined {
  if (custom === undefined) return undefined;

  const entries = Object.entries(custom);

  if (entries.length === 0) return undefined;

  const shape: Record<string, z.ZodType<unknown>> = {};

  for (const [key, surface] of entries) {
    if (isCustomCollectionSurface(surface)) {
      const allowCreate = surface.allowCreate ?? true;
      const allowUpdate = surface.allowUpdate ?? true;
      const allowDelete = surface.allowDelete ?? true;
      const patchFields: Record<string, z.ZodType<unknown>> = {};

      if (allowCreate || allowUpdate) {
        patchFields.upsert = z.array(surface.itemSchema).optional();
      }

      if (allowDelete) {
        patchFields.remove = z.array(z.string().min(1)).optional();
      }

      if (Object.keys(patchFields).length === 0) {
        continue;
      }

      let fieldSchema: z.ZodType<unknown> = z.object(patchFields).optional();

      if (surface.description !== undefined) {
        fieldSchema = fieldSchema.describe(surface.description);
      }

      shape[key] = fieldSchema;
    } else {
      let fieldSchema: z.ZodType<unknown> = surface.schema.optional();

      if (surface.description !== undefined) {
        fieldSchema = fieldSchema.describe(surface.description);
      }

      shape[key] = fieldSchema;
    }
  }

  if (Object.keys(shape).length === 0) {
    return undefined;
  }

  return z.object(shape) as unknown as z.ZodType<Record<string, RsiCustomSurfacePatch>>;
}

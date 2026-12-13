import type { JsonObject } from "../completion/types";
import type { AnyTool } from "../tool/tool";

export const ANVIA_UI_CATALOG_METADATA_KEY = "anvia.ui.catalog" as const;

export type UIClientCatalog = Readonly<{
  tools: readonly string[];
  components?: readonly string[] | undefined;
  surfaces?: boolean | undefined;
  a2ui?: boolean | undefined;
}>;

/**
 * Builds request metadata advertising the UI tools and capabilities supported by the client.
 */
export function createUICatalogMetadata(catalog: UIClientCatalog): JsonObject {
  const payload: JsonObject = {
    tools: [...catalog.tools],
  };

  if (catalog.components !== undefined) {
    payload.components = [...catalog.components];
  }

  if (catalog.surfaces !== undefined) {
    payload.surfaces = catalog.surfaces;
  }

  if (catalog.a2ui !== undefined) {
    payload.a2ui = catalog.a2ui;
  }

  return {
    [ANVIA_UI_CATALOG_METADATA_KEY]: payload,
  };
}

/**
 * Extracts and validates the advertised UI client catalog from request metadata, if present.
 */
export function readUICatalogFromMetadata(
  metadata: JsonObject | undefined,
): UIClientCatalog | undefined {
  if (metadata === undefined) return undefined;

  const raw = metadata[ANVIA_UI_CATALOG_METADATA_KEY];

  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return undefined;
  }

  const record = raw as Record<string, unknown>;

  if (!Array.isArray(record.tools) || !record.tools.every((item) => typeof item === "string")) {
    return undefined;
  }

  const catalog: {
    tools: readonly string[];
    components?: readonly string[];
    surfaces?: boolean;
    a2ui?: boolean;
  } = {
    tools: Object.freeze([...record.tools]),
  };

  if (
    Array.isArray(record.components) &&
    record.components.every((item) => typeof item === "string")
  ) {
    catalog.components = Object.freeze([...record.components]);
  }

  if (typeof record.surfaces === "boolean") {
    catalog.surfaces = record.surfaces;
  }

  if (typeof record.a2ui === "boolean") {
    catalog.a2ui = record.a2ui;
  }

  return Object.freeze(catalog);
}

/**
 * Filters a server's tool list so non-UI tools always remain available while UI tools are only
 * exposed when the client's advertised catalog includes them.
 */
export function filterToolsForUICatalog<T extends AnyTool>(
  tools: readonly T[],
  uiToolNames: ReadonlySet<string>,
  catalog: UIClientCatalog | undefined,
): T[] {
  const allowed = catalog === undefined ? undefined : new Set(catalog.tools);

  return tools.filter((tool) => {
    if (!uiToolNames.has(tool.name)) return true;

    return allowed !== undefined && allowed.has(tool.name);
  });
}

import type { McpServer } from "@anvia/core/mcp";
import { isToolkit, type AnyTool, type Toolkit } from "@anvia/core/tool";
import { formatToolSignature, renderDeclarations, toJsIdentifier } from "./schema-to-ts";
import type { CodeModeApprovalPolicy, CodeModeBinding } from "./types";

type RawCatalogEntry = Readonly<{
  root: "mcp" | "tools";
  serverName?: string | undefined;
  namespace?: string | undefined;
  methodName: string;
  id: string;
  tool: AnyTool;
}>;

export type ResolvedCatalogEntry = Readonly<{
  binding: CodeModeBinding;
  tool: AnyTool;
  searchTerms: string;
}>;

export type CodeModeCatalog = Readonly<{
  entries: readonly ResolvedCatalogEntry[];
  byId: ReadonlyMap<string, ResolvedCatalogEntry>;
  declarations: string;
  hasApprovalGatedTools: boolean;
}>;

export type CatalogBuilder = Readonly<{
  toolCount: number;
  hasApprovalGatedTools: boolean;
  resolve(): Promise<CodeModeCatalog>;
}>;

export function createCatalogBuilder(options: {
  servers?: readonly McpServer[] | undefined;
  tools?: readonly (AnyTool | Toolkit)[] | undefined;
  approvalPolicy: CodeModeApprovalPolicy;
}): CatalogBuilder {
  const rawEntries: RawCatalogEntry[] = [];
  const usedIds = new Set<string>();
  const usedServerNamespaces = new Map<string, string>();
  let hasApprovalGatedTools = false;

  for (const server of options.servers ?? []) {
    const namespace = toJsIdentifier(server.name);
    const existingServer = usedServerNamespaces.get(namespace);

    if (existingServer !== undefined && existingServer !== server.name) {
      throw new TypeError(
        `MCP servers "${existingServer}" and "${server.name}" map to the same codeMode namespace "mcp.${namespace}".`,
      );
    }

    usedServerNamespaces.set(namespace, server.name);

    for (const tool of server.tools) {
      if (hasApprovalRequirement(tool)) {
        if (options.approvalPolicy === "reject") {
          throw approvalError(tool.name);
        }

        if (options.approvalPolicy === "exclude") {
          continue;
        }

        hasApprovalGatedTools = true;
      }

      const methodName = toJsIdentifier(tool.mcp.remoteName);
      const id = `mcp.${namespace}.${methodName}`;

      if (usedIds.has(id)) {
        throw new TypeError(`Duplicate codeMode binding "${id}" from MCP server "${server.name}".`);
      }

      usedIds.add(id);
      rawEntries.push({
        root: "mcp",
        serverName: server.name,
        namespace,
        methodName,
        id,
        tool,
      });
    }
  }

  const flatTools = flattenTools(options.tools ?? []);

  for (const tool of flatTools) {
    if (hasApprovalRequirement(tool)) {
      if (options.approvalPolicy === "reject") {
        throw approvalError(tool.name);
      }

      if (options.approvalPolicy === "exclude") {
        continue;
      }

      hasApprovalGatedTools = true;
    }

    const methodName = toJsIdentifier(tool.name);
    const id = `tools.${methodName}`;

    if (usedIds.has(id)) {
      throw new TypeError(`Duplicate codeMode binding "${id}" for tool "${tool.name}".`);
    }

    usedIds.add(id);
    rawEntries.push({
      root: "tools",
      methodName,
      id,
      tool,
    });
  }

  if (rawEntries.length === 0) {
    throw new TypeError("codeMode requires at least one eligible tool in servers or tools.");
  }

  let resolvedPromise: Promise<CodeModeCatalog> | undefined;

  const resolve = (): Promise<CodeModeCatalog> => {
    if (resolvedPromise === undefined) {
      resolvedPromise = buildResolvedCatalog(rawEntries, hasApprovalGatedTools).catch((error) => {
        resolvedPromise = undefined;
        throw error;
      });
    }

    return resolvedPromise;
  };

  return {
    toolCount: rawEntries.length,
    hasApprovalGatedTools,
    resolve,
  };
}

export function searchCatalog(
  catalog: CodeModeCatalog,
  query: string,
  topK: number,
): readonly ResolvedCatalogEntry[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (normalizedQuery.length === 0) {
    return catalog.entries.slice(0, topK);
  }

  const tokens = tokenize(normalizedQuery);
  const scored: { entry: ResolvedCatalogEntry; score: number }[] = [];

  for (const entry of catalog.entries) {
    const score = scoreEntry(entry, normalizedQuery, tokens);

    if (score > 0) {
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.binding.id.localeCompare(b.entry.binding.id));
  return scored.slice(0, topK).map((item) => item.entry);
}

async function buildResolvedCatalog(
  rawEntries: readonly RawCatalogEntry[],
  hasApprovalGatedTools: boolean,
): Promise<CodeModeCatalog> {
  const entries = await Promise.all(
    rawEntries.map(async (raw): Promise<ResolvedCatalogEntry> => {
      const def = await raw.tool.definition("");
      const description = def.description ?? "";
      const signature = formatToolSignature(raw.methodName, def.parameters, description);
      const binding: {
        id: string;
        root: "mcp" | "tools";
        namespace?: string;
        methodName: string;
        toolName: string;
        serverName?: string;
        description: string;
        parameters: typeof def.parameters;
        signature: string;
      } = {
        id: raw.id,
        root: raw.root,
        methodName: raw.methodName,
        toolName: raw.tool.name,
        description,
        parameters: def.parameters,
        signature,
      };

      if (raw.namespace !== undefined) {
        binding.namespace = raw.namespace;
      }

      if (raw.serverName !== undefined) {
        binding.serverName = raw.serverName;
      }

      const searchTerms = [
        binding.id,
        binding.toolName,
        binding.serverName ?? "",
        binding.description,
      ]
        .join(" ")
        .toLowerCase();
      return { binding, tool: raw.tool, searchTerms };
    }),
  );

  const byId = new Map<string, ResolvedCatalogEntry>();

  for (const entry of entries) {
    byId.set(entry.binding.id, entry);
  }

  const declarations = renderDeclarations(entries.map((entry) => entry.binding));

  return {
    entries,
    byId,
    declarations,
    hasApprovalGatedTools,
  };
}

function flattenTools(items: readonly (AnyTool | Toolkit)[]): AnyTool[] {
  const out: AnyTool[] = [];

  for (const item of items) {
    if (isToolkit(item)) {
      out.push(...item.tools);
    } else {
      out.push(item);
    }
  }

  return out;
}

function hasApprovalRequirement(tool: AnyTool): boolean {
  const req = tool.requiresApproval;

  if (req === undefined || req === false) {
    return false;
  }

  return true;
}

function approvalError(toolName: string): TypeError {
  return new TypeError(
    `Tool "${toolName}" requires approval and cannot run unguarded inside codeMode. Keep it as a direct agent tool, or set approvalPolicy to "exclude" or "require_execution_approval".`,
  );
}

function tokenize(text: string): string[] {
  return text
    .split(/[^a-z0-9]+/i)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
}

function scoreEntry(
  entry: ResolvedCatalogEntry,
  normalizedQuery: string,
  tokens: readonly string[],
): number {
  const idLower = entry.binding.id.toLowerCase();
  const nameLower = entry.binding.toolName.toLowerCase();
  const serverLower = (entry.binding.serverName ?? "").toLowerCase();
  let score = 0;

  if (idLower === normalizedQuery || nameLower === normalizedQuery) {
    score += 100;
  } else if (idLower.includes(normalizedQuery) || nameLower.includes(normalizedQuery)) {
    score += 40;
  } else if (entry.searchTerms.includes(normalizedQuery)) {
    score += 20;
  }

  for (const token of tokens) {
    if (nameLower.includes(token) || idLower.includes(token)) {
      score += 12;
    } else if (serverLower.includes(token)) {
      score += 8;
    } else if (entry.searchTerms.includes(token)) {
      score += 4;
    }
  }

  return score;
}

import { createToolkit, type AnyTool, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { assertSafeUrl } from "../../internal/url-safety";
import { agentTools } from "./agent-tools";
import { createExaClient, normalizeBaseUrl } from "./client";
import type { ExaToolContext } from "./define";
import { monitorTools } from "./monitor-tools";
import { searchTools } from "./search-tools";
import { teamTools } from "./team-tools";
import type { ExaToolName, ExaToolsOptions } from "./types";
import { websetsTools } from "./websets-tools";

export type {
  ExaAgentToolName,
  ExaApiKeySecretEvent,
  ExaBatchToolName,
  ExaMonitorToolName,
  ExaSearchToolName,
  ExaTeamManagementOptions,
  ExaTeamManagementToolName,
  ExaToolName,
  ExaToolsOptions,
  ExaWebhookSecretEvent,
  ExaWebsetsToolName,
} from "./types";

const DEFAULT_BASE_URL = "https://api.exa.ai";
const DEFAULT_TEAM_BASE_URL = "https://admin-api.exa.ai/team-management";

const DEFAULT_INSTRUCTIONS =
  "These tools mirror Exa's own API. Use the search tool to find pages, the contents tool to read known URLs, and the answer tool for a cited answer. Agent runs, batches, and Websets are asynchronous: create one, then poll its get tool until it finishes. Mutating and deleting tools may require approval. Cite returned URLs when summarizing.";

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`exaTools ${name} must be a positive safe integer.`);
  }
}

function assertSecret(name: string, value: string): string {
  const trimmed = value.trim();

  if (trimmed.length === 0) throw new TypeError(`exaTools ${name} must not be empty.`);

  return trimmed;
}

/**
 * Exa's API, one tool per endpoint, named and parameterised after docs.exa.ai: Search, Contents,
 * Answer, Find Similar, Monitors, Agent runs, Batches, and Websets (items, searches, enrichments,
 * imports, monitors, webhooks, events). The Team Management API is opt-in via `teamManagement`.
 *
 * URLs the model hands to Exa to fetch (`get_contents`, `find_similar`) and webhook targets are
 * checked with the same host policy as `webFetch`.
 */
export function exaTools(options: ExaToolsOptions): Toolkit {
  const apiKey = assertSecret("apiKey", options.apiKey);
  const maxBytes = options.maxBytes ?? 2_000_000;
  const maxChars = options.maxChars ?? 60_000;
  const maxFieldChars = options.maxFieldChars ?? 12_000;
  const timeoutMs = options.timeoutMs ?? 60_000;

  assertPositiveInteger("maxBytes", maxBytes);
  assertPositiveInteger("maxChars", maxChars);
  assertPositiveInteger("maxFieldChars", maxFieldChars);

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("exaTools timeoutMs must be a positive finite number.");
  }

  const team = options.teamManagement;
  const teamApiKey =
    team === undefined ? apiKey : assertSecret("teamManagement.apiKey", team.apiKey ?? apiKey);

  const client = createExaClient({
    apiKey,
    baseUrl: normalizeBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL, "exaTools baseUrl"),
    teamApiKey,
    teamBaseUrl: normalizeBaseUrl(
      team?.baseUrl ?? DEFAULT_TEAM_BASE_URL,
      "exaTools teamManagement.baseUrl",
    ),
    timeoutMs,
    maxBytes,
    maxChars,
    maxFieldChars,
    fetch: options.fetch ?? globalThis.fetch,
  });

  const safetyOptions = {
    allowedHosts: options.allowedHosts,
    allowedOrigins: options.allowedOrigins,
    blockedHosts: options.blockedHosts,
    allowPrivateAddresses: options.allowPrivateAddresses,
    resolveAddress: options.resolveAddress,
  };
  const context: ExaToolContext = {
    client,
    assertUrl: async (url) => {
      await assertSafeUrl(url, safetyOptions);
    },
    onWebhookSecret: options.onWebhookSecret,
  };

  const tools: AnyTool[] = [
    ...searchTools(context),
    ...monitorTools(context),
    ...agentTools(context),
    ...websetsTools(context),
    ...(team === undefined ? [] : teamTools(context, team)),
  ];

  const toolkitOptions: ToolkitOptions<ExaToolName> = {
    instructions: options.instructions ?? DEFAULT_INSTRUCTIONS,
  };

  if (options.timeoutMs !== undefined) toolkitOptions.timeoutMs = options.timeoutMs;

  if (options.include !== undefined) toolkitOptions.include = options.include;

  if (options.exclude !== undefined) toolkitOptions.exclude = options.exclude;

  if (options.prefix !== undefined) toolkitOptions.prefix = options.prefix;

  if (options.requiresApproval !== undefined) {
    toolkitOptions.requiresApproval = options.requiresApproval;
  }

  return createToolkit<ExaToolName>({ name: "exa", tools }, toolkitOptions);
}

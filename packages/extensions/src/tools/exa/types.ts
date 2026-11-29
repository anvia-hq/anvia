import type { ToolkitOptions } from "@anvia/core/tool";
import type { UrlSafetyOptions } from "../../internal/url-safety";

/** Tools for Exa's Search, Contents, Answer, and Find Similar endpoints. */
export type ExaSearchToolName = "search" | "get_contents" | "answer" | "find_similar";

/** Tools for the Monitors API (recurring searches delivered by webhook). */
export type ExaMonitorToolName =
  | "create_monitor"
  | "list_monitors"
  | "get_monitor"
  | "update_monitor"
  | "delete_monitor"
  | "trigger_monitor"
  | "batch_monitors"
  | "list_monitor_runs"
  | "get_monitor_run";

/** Tools for the Agent API (asynchronous research runs). */
export type ExaAgentToolName =
  | "create_agent_run"
  | "list_agent_runs"
  | "get_agent_run"
  | "cancel_agent_run"
  | "stop_agent_run"
  | "delete_agent_run"
  | "list_agent_run_events";

/** Tools for the Batch API. */
export type ExaBatchToolName =
  | "create_batch"
  | "list_batches"
  | "get_batch"
  | "cancel_batch"
  | "delete_batch";

/** Tools for the Websets API. */
export type ExaWebsetsToolName =
  | "create_webset"
  | "list_websets"
  | "get_webset"
  | "update_webset"
  | "delete_webset"
  | "cancel_webset"
  | "preview_webset"
  | "list_webset_items"
  | "get_webset_item"
  | "delete_webset_item"
  | "create_webset_search"
  | "get_webset_search"
  | "cancel_webset_search"
  | "create_webset_enrichment"
  | "get_webset_enrichment"
  | "update_webset_enrichment"
  | "delete_webset_enrichment"
  | "cancel_webset_enrichment"
  | "create_import"
  | "list_imports"
  | "get_import"
  | "update_import"
  | "delete_import"
  | "create_websets_monitor"
  | "list_websets_monitors"
  | "get_websets_monitor"
  | "update_websets_monitor"
  | "delete_websets_monitor"
  | "list_websets_monitor_runs"
  | "get_websets_monitor_run"
  | "create_webhook"
  | "list_webhooks"
  | "get_webhook"
  | "update_webhook"
  | "delete_webhook"
  | "list_webhook_attempts"
  | "list_events"
  | "get_event"
  | "get_team_info";

/** Tools for the Team Management API. Only registered when `teamManagement` is configured. */
export type ExaTeamManagementToolName =
  | "create_api_key"
  | "list_api_keys"
  | "get_api_key"
  | "update_api_key"
  | "rotate_api_key"
  | "revoke_previous_api_key_secret"
  | "delete_api_key"
  | "get_api_key_usage"
  | "get_team_credits";

export type ExaToolName =
  | ExaSearchToolName
  | ExaMonitorToolName
  | ExaAgentToolName
  | ExaBatchToolName
  | ExaWebsetsToolName
  | ExaTeamManagementToolName;

export type ExaApiKeySecretEvent = {
  operation: "create_api_key" | "rotate_api_key";
  /** Stable identifier of the key (safe to show). */
  publicId: string;
  /** The new secret. Store it in a secrets manager; it is never returned to the model. */
  secret: string;
};

export type ExaWebhookSecretEvent = {
  operation: "create_webhook" | "create_monitor";
  /** Identifier of the new webhook or monitor (safe to show). */
  id: string;
  /** The signing secret used to verify deliveries. It is never returned to the model. */
  secret: string;
};

export type ExaTeamManagementOptions = {
  /** Team Management service key. Defaults to the toolkit `apiKey`. */
  apiKey?: string | undefined;
  /** Override the Team Management base URL. Default `https://admin-api.exa.ai/team-management`. */
  baseUrl?: string | undefined;
  /**
   * Receives the secret of a key created or rotated by the model. Secrets are never put in tool
   * results, so `create_api_key` and `rotate_api_key` are only registered when this is set.
   */
  onSecret?: ((event: ExaApiKeySecretEvent) => void | Promise<void>) | undefined;
};

export type ExaToolsOptions = ToolkitOptions<ExaToolName> &
  UrlSafetyOptions & {
    /** Exa API key. Sent as `x-api-key`; scrubbed from errors and never returned in results. */
    apiKey: string;
    /** Override the API base URL (for proxies or tests). Default `https://api.exa.ai`. */
    baseUrl?: string | undefined;
    /** Maximum response bytes read from the network per request. Default 2_000_000. */
    maxBytes?: number | undefined;
    /** Maximum characters of JSON returned to the model per call. Default 60_000. */
    maxChars?: number | undefined;
    /** Maximum characters kept per string field (page text, summaries). Default 12_000. */
    maxFieldChars?: number | undefined;
    /** Custom fetch implementation (useful for testing). */
    fetch?: typeof globalThis.fetch | undefined;
    /**
     * Receives the signing secret of a webhook or monitor created by the model. Exa returns it only
     * once and it is never put in a tool result; without this callback it is discarded.
     */
    onWebhookSecret?: ((event: ExaWebhookSecretEvent) => void | Promise<void>) | undefined;
    /** Opt in to the Team Management API (API keys, usage, credits). */
    teamManagement?: ExaTeamManagementOptions | undefined;
  };

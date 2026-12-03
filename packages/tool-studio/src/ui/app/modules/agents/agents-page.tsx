import { Chat } from "@mynaui/icons-react";
import { useEffect, useState } from "react";
import type { StudioAgentRuntimeSummary, StudioConfig } from "../../../../types";
import { Button } from "../../components/ui/button";
import {
  StudioEmptyState,
  StudioFactList,
  StudioPageContent,
  StudioPageHeader,
  StudioPageShell,
} from "../../components/ui/studio";

type StudioAgent = StudioConfig["agents"][number];
type RuntimeByAgentId = Record<string, StudioAgentRuntimeSummary | undefined>;

export function AgentsPage(props: {
  agents: StudioConfig["agents"];
  onChatWithAgent?: ((agentId: string) => void) | undefined;
}) {
  const [runtimeByAgentId, setRuntimeByAgentId] = useState<RuntimeByAgentId>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    async function loadRuntimeSummaries() {
      const entries = await Promise.all(
        props.agents.map(async (agent) => {
          try {
            const response = await fetch(`/agents/${encodeURIComponent(agent.id)}/runtime`);

            if (!response.ok) {
              return [agent.id, undefined] as const;
            }

            return [agent.id, (await response.json()) as StudioAgentRuntimeSummary] as const;
          } catch {
            return [agent.id, undefined] as const;
          }
        }),
      );

      if (!cancelled) {
        setRuntimeByAgentId(Object.fromEntries(entries));
        setLoaded(true);
      }
    }
    void loadRuntimeSummaries();
    return () => {
      cancelled = true;
    };
  }, [props.agents]);

  const count = props.agents.length;

  return (
    <StudioPageShell className="grid-rows-[auto_minmax(0,1fr)]" aria-label="Agents">
      <StudioPageHeader
        title="Agents"
        description={`${count} ${count === 1 ? "agent" : "agents"}`}
      />

      <StudioPageContent className="overflow-auto">
        {count === 0 ? (
          <StudioEmptyState
            size="hero"
            title="No agents"
            text="Register an agent with Studio to inspect its model, tools and context here."
          />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-3">
            {props.agents.map((agent) => (
              <AgentCard
                agent={agent}
                key={agent.id}
                loaded={loaded}
                runtime={runtimeByAgentId[agent.id]}
                onChat={props.onChatWithAgent}
              />
            ))}
          </div>
        )}
      </StudioPageContent>
    </StudioPageShell>
  );
}

function AgentCard(props: {
  agent: StudioAgent;
  runtime: StudioAgentRuntimeSummary | undefined;
  loaded: boolean;
  onChat?: ((agentId: string) => void) | undefined;
}) {
  const { agent, runtime } = props;
  const name = agent.name ?? agent.id;

  return (
    <section aria-label={name} className="grid content-start gap-4 rounded-lg bg-card p-4">
      <header className="flex min-w-0 items-start justify-between gap-3">
        <div className="grid min-w-0 gap-0.5">
          <h2 className="m-0 truncate text-sm font-medium text-foreground">{name}</h2>
          {agent.name === undefined ? null : (
            <span className="truncate font-mono text-xs text-muted-foreground">{agent.id}</span>
          )}
        </div>
        {props.onChat === undefined ? null : (
          <Button
            look="mono"
            size="sm"
            variant="outline"
            type="button"
            onClick={() => props.onChat?.(agent.id)}
          >
            <Chat aria-hidden="true" />
            Chat
          </Button>
        )}
      </header>

      {agent.description === undefined ? null : (
        <p className="m-0 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
          {agent.description}
        </p>
      )}

      {runtime === undefined ? (
        <p className="m-0 text-sm text-muted-foreground">
          {props.loaded ? "Runtime summary unavailable." : "Loading runtime summary…"}
        </p>
      ) : (
        <StudioFactList facts={agentFacts(agent, runtime)} />
      )}
    </section>
  );
}

function agentFacts(
  agent: StudioAgent,
  runtime: StudioAgentRuntimeSummary,
): Array<[string, string | number]> {
  const features = [
    runtime.hasMemory ? "Memory" : undefined,
    runtime.hasLifecycle ? "Lifecycle" : undefined,
    runtime.hasOutputSchema ? "Output schema" : undefined,
  ].filter((feature): feature is string => feature !== undefined);
  const facts: Array<[string, string | number]> = [
    ["Model", runtime.model === undefined ? "Not reported" : formatModelValue(runtime.model)],
    ["Tools", runtime.toolCount],
  ];

  if (runtime.mcpToolCount > 0) {
    facts.push(["MCP tools", runtime.mcpToolCount]);
  }

  facts.push(
    ["Context", runtime.staticContextCount + runtime.dynamicContextCount],
    ["Observers", runtime.observerCount],
    ["Quick prompts", agent.quickPrompts.length],
  );

  if (runtime.defaultMaxTurns !== undefined) {
    facts.push(["Max turns", runtime.defaultMaxTurns]);
  }

  facts.push(["Features", features.length === 0 ? "None" : features.join(", ")]);
  return facts;
}

function formatModelValue(value: unknown): string {
  if (value === null) {
    return "null";
  }

  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (Array.isArray(value)) {
    return `[${value.length}]`;
  }

  if (typeof value === "object") {
    const model = objectString(value, "modelId");
    const provider = objectString(value, "provider");
    const id = objectString(value, "id") ?? objectString(value, "name");
    const modelName = model ?? id;

    if (provider !== undefined && modelName !== undefined && provider !== modelName) {
      return `${provider} / ${modelName}`;
    }

    return modelName ?? provider ?? "Custom model";
  }

  return "";
}

function objectString(value: object, key: string): string | undefined {
  const record = value as Record<string, unknown>;
  return typeof record[key] === "string" ? record[key] : undefined;
}

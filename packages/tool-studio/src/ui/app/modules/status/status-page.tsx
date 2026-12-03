import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { StudioStatusSummary } from "../../../../types";
import {
  StudioEmptyState,
  StudioHeaderMetric,
  StudioPageContent,
  StudioPageHeader,
  StudioPageShell,
  StudioRefreshButton,
} from "../../components/ui/studio";
import { formatRelativeTime } from "../shared/format";
import { JsonSyntax } from "../shared/renderers";

export function StatusPage(props: { enabled: boolean }) {
  const [summary, setSummary] = useState<StudioStatusSummary | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const loadStatus = useCallback(async () => {
    if (!props.enabled) {
      setSummary(undefined);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const response = await fetch("/status");

      if (!response.ok) {
        throw new Error(`Status failed with HTTP ${response.status}`);
      }

      setSummary((await response.json()) as StudioStatusSummary);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
      setSummary(undefined);
    } finally {
      setLoading(false);
    }
  }, [props.enabled]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  function renderContent() {
    if (!props.enabled) {
      return (
        <StudioEmptyState
          title="Status unavailable"
          text="This Studio runtime did not expose status."
        />
      );
    }

    if (loading && summary === undefined) {
      return <StudioEmptyState title="Loading status" text="Reading runtime status." />;
    }

    if (error.length > 0) {
      return <StudioEmptyState title="Status error" text={error} />;
    }

    if (summary === undefined) {
      return null;
    }

    return <StatusDashboard summary={summary} />;
  }

  return (
    <StudioPageShell className="grid-rows-[auto_minmax(0,1fr)]" aria-label="Status">
      <StudioPageHeader
        title="Status"
        description="Runtime health, storage adapters, feature capabilities, and current record counts."
        action={
          <div className="flex min-w-0 flex-wrap justify-end gap-2 max-sm:justify-start">
            <StudioHeaderMetric label="agents" value={summary?.counts.agents ?? 0} />
            <StudioHeaderMetric label="sessions" value={summary?.counts.sessions ?? "-"} />
            <StudioHeaderMetric label="traces" value={summary?.counts.traces ?? "-"} />
            <StudioRefreshButton loading={loading} onClick={() => void loadStatus()} />
          </div>
        }
      />

      <StudioPageContent className="overflow-auto">{renderContent()}</StudioPageContent>
    </StudioPageShell>
  );
}

function StatusDashboard(props: { summary: StudioStatusSummary }) {
  const capabilities = Object.entries(props.summary.capabilities);
  const enabled = capabilities.filter(([, capability]) => capability?.enabled === true).length;
  const storage = Object.entries(props.summary.storage);
  const counts = Object.entries(props.summary.counts).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number",
  );

  return (
    <div className="mx-auto grid w-full max-w-[1400px] gap-3">
      <div className="grid gap-3 lg:grid-cols-3">
        <StatusCard title="Runtime">
          <FactList
            facts={[
              ["ID", props.summary.runner.id],
              ["Name", props.summary.runner.name ?? "–"],
              ["Version", props.summary.runner.version ?? "–"],
              ["Generated", generatedLabel(props.summary.generatedAt)],
            ]}
          />
        </StatusCard>
        <StatusCard title="Storage" caption={`${storage.length} adapters`}>
          {storage.length === 0 ? (
            <CardNote>No storage adapters reported.</CardNote>
          ) : (
            <FactList facts={storage.map(([key, value]) => [humanizeKey(key), value ?? "–"])} />
          )}
        </StatusCard>
        <StatusCard title="Records">
          <FactList facts={counts.map(([key, value]) => [humanizeKey(key), value])} />
        </StatusCard>
      </div>
      <StatusCard title="Capabilities" caption={`${enabled} of ${capabilities.length} enabled`}>
        {capabilities.length === 0 ? (
          <CardNote>No capabilities reported.</CardNote>
        ) : (
          <ul className="m-0 grid list-none gap-x-8 gap-y-3 p-0 sm:grid-cols-2 xl:grid-cols-4">
            {capabilities.map(([name, capability]) => (
              <li className="grid min-w-0 gap-0.5" key={name}>
                <div className="flex min-w-0 items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-sm text-foreground">
                    {humanizeKey(name)}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {capability?.enabled ? "Enabled" : "Disabled"}
                  </span>
                </div>
                {capability?.reason === undefined ? null : (
                  <p className="m-0 text-xs leading-5 text-muted-foreground">{capability.reason}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </StatusCard>
      <details className="group rounded-lg bg-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm text-muted-foreground outline-none transition-colors marker:hidden hover:text-foreground [&::-webkit-details-marker]:hidden">
          Raw summary
          <span className="text-xs group-open:hidden">Show JSON</span>
          <span className="hidden text-xs group-open:inline">Hide JSON</span>
        </summary>
        <div className="min-w-0 overflow-x-auto px-4 pb-4">
          <pre className="m-0 max-h-[28rem] min-w-max text-xs leading-5 text-foreground">
            <code>
              <JsonSyntax text={JSON.stringify(props.summary, null, 2)} />
            </code>
          </pre>
        </div>
      </details>
    </div>
  );
}

function StatusCard(props: { title: string; caption?: string; children: ReactNode }) {
  return (
    <section className="grid content-start gap-3 rounded-lg bg-card p-4">
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <h2 className="m-0 text-sm font-medium text-muted-foreground">{props.title}</h2>
        {props.caption === undefined ? null : (
          <span className="text-xs text-muted-foreground">{props.caption}</span>
        )}
      </div>
      {props.children}
    </section>
  );
}

function FactList(props: { facts: Array<[string, string | number]> }) {
  return (
    <dl className="m-0 grid gap-2">
      {props.facts.map(([label, value]) => (
        <div className="flex min-w-0 items-baseline justify-between gap-4" key={label}>
          <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
          <dd
            className="m-0 min-w-0 truncate text-right text-sm tabular-nums text-foreground"
            title={String(value)}
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function CardNote(props: { children: ReactNode }) {
  return <p className="m-0 text-sm text-muted-foreground">{props.children}</p>;
}

function generatedLabel(value: string): string {
  const relative = formatRelativeTime(value);
  return relative === "now" ? "Just now" : `${relative} ago`;
}

function humanizeKey(value: string): string {
  const words = value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

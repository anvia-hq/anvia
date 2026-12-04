import { DownloadSimple, File, FolderOpen, TerminalWindow } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  StudioSandboxesSummary,
  StudioSandboxFileEntry,
  StudioSandboxFilesResponse,
  StudioSandboxPort,
  StudioSandboxPortsResponse,
  StudioSandboxProcess,
  StudioSandboxProcessesResponse,
  StudioSandboxProcessLogsResponse,
  StudioSandboxSummary,
} from "../../../../types";
import { responseErrorMessage } from "../../app-errors";
import { Button } from "../../components/ui/button";
import { StudioIcon } from "../../components/ui/icon";
import {
  StudioEmptyState,
  StudioPageContent,
  StudioPageHeader,
  StudioPageShell,
  StudioRefreshButton,
  studioSelectableRowClass,
} from "../../components/ui/studio";
import { cn } from "../../lib/utils";
import { errorMessage } from "../shared/format";
import { requestJson } from "../shared/request";
import {
  basename,
  classifyFile,
  decodeTextBytes,
  type FileClass,
  type MediaKind,
  maxInlineBytes,
  type RenderedKind,
} from "./file-kinds";
import { CodeView, MediaView, PreviewNotice, RenderedView, ViewToggle } from "./file-viewers";

type LoadState = "idle" | "loading";
type FilePreview =
  | { kind: "binary"; file: StudioSandboxFileEntry }
  | { kind: "large"; file: StudioSandboxFileEntry; limit: number }
  | { kind: "image"; file: StudioSandboxFileEntry; url: string }
  | { kind: "loading"; file: StudioSandboxFileEntry }
  | { kind: "media"; file: StudioSandboxFileEntry; mediaKind: MediaKind; url: string }
  | {
      kind: "text";
      file: StudioSandboxFileEntry;
      language: string | undefined;
      rendered: RenderedKind | undefined;
      text: string;
    };

export function SandboxesPage(props: {
  enabled: boolean;
  initialSandboxRef?: string;
  onError: (message: string) => void;
  onSelectSandbox: (sandboxRef: string) => void;
}) {
  const [sandboxes, setSandboxes] = useState<StudioSandboxSummary[]>([]);
  const [summaryLoadState, setSummaryLoadState] = useState<LoadState>("idle");
  const [refreshSequence, setRefreshSequence] = useState(0);
  const [currentPath, setCurrentPath] = useState(".");
  const [files, setFiles] = useState<StudioSandboxFileEntry[]>([]);
  const [fileLoadState, setFileLoadState] = useState<LoadState>("idle");
  const [preview, setPreview] = useState<FilePreview | undefined>();
  const [ports, setPorts] = useState<StudioSandboxPort[]>([]);
  const [processes, setProcesses] = useState<StudioSandboxProcess[]>([]);
  const [runtimeLoadState, setRuntimeLoadState] = useState<LoadState>("idle");
  const [selectedProcessId, setSelectedProcessId] = useState("");
  const [processLogs, setProcessLogs] = useState<StudioSandboxProcessLogsResponse | undefined>();
  const [localError, setLocalError] = useState("");
  const previewRequest = useRef<AbortController | undefined>(undefined);
  const directoryCache = useRef(new Map<string, StudioSandboxFileEntry[]>());

  const selectedRef = props.initialSandboxRef ?? sandboxes[0]?.ref ?? "";
  const selectedSandbox = sandboxes.find((sandbox) => sandbox.ref === selectedRef);
  const selectedSandboxRef = selectedSandbox?.ref;
  const supportsFiles = selectedSandbox?.capabilities.files ?? false;
  const supportsPorts = selectedSandbox?.capabilities.ports ?? false;
  const supportsProcesses = selectedSandbox?.capabilities.processes ?? false;

  const reportError = useCallback(
    (error: unknown) => {
      const message = errorMessage(error);
      setLocalError(message);
      props.onError(message);
    },
    [props.onError],
  );

  useEffect(() => {
    if (!props.enabled) {
      setSandboxes([]);
      return;
    }

    const controller = new AbortController();
    setSummaryLoadState("loading");
    setLocalError("");
    void requestJson<StudioSandboxesSummary>(
      "/sandboxes",
      "Sandboxes",
      controller.signal,
      refreshSequence === 0 ? "default" : "reload",
    )
      .then((summary) => {
        if (!controller.signal.aborted) setSandboxes(summary.sandboxes);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) reportError(error);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSummaryLoadState("idle");
      });
    return () => controller.abort();
  }, [props.enabled, refreshSequence, reportError]);

  useEffect(() => {
    if (props.initialSandboxRef === undefined && sandboxes[0] !== undefined) {
      props.onSelectSandbox(sandboxes[0].ref);
    }
  }, [props.initialSandboxRef, props.onSelectSandbox, sandboxes]);

  useEffect(() => {
    setCurrentPath(".");
    setFiles([]);
    setPreview(undefined);
    setPorts([]);
    setProcesses([]);
    setSelectedProcessId("");
    setProcessLogs(undefined);
    return () => previewRequest.current?.abort();
  }, [selectedRef]);

  useEffect(() => {
    if (selectedSandboxRef === undefined || !supportsFiles) {
      setFiles([]);
      setFileLoadState("idle");
      return;
    }

    const controller = new AbortController();
    const cacheKey = `${refreshSequence}:${selectedSandboxRef}:${currentPath}`;
    const cached = directoryCache.current.get(cacheKey);

    if (cached === undefined) {
      setFileLoadState("loading");
    } else {
      setFiles(cached);
      setFileLoadState("idle");
    }

    const params = new URLSearchParams({ path: currentPath });
    void requestJson<StudioSandboxFilesResponse>(
      `/sandboxes/${encodeURIComponent(selectedSandboxRef)}/files?${params}`,
      "Sandbox files",
      controller.signal,
      refreshSequence === 0 ? "default" : "reload",
    )
      .then((response) => {
        if (controller.signal.aborted) return;

        directoryCache.current.set(cacheKey, response.entries);
        setFiles(response.entries);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setFiles([]);
          reportError(error);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setFileLoadState("idle");
      });
    return () => controller.abort();
  }, [currentPath, refreshSequence, reportError, selectedSandboxRef, supportsFiles]);

  useEffect(() => {
    if (selectedSandboxRef === undefined) {
      return;
    }

    const controller = new AbortController();
    setRuntimeLoadState("loading");
    const base = `/sandboxes/${encodeURIComponent(selectedSandboxRef)}`;
    const requests: Promise<void>[] = [];

    if (supportsPorts) {
      requests.push(
        requestJson<StudioSandboxPortsResponse>(
          `${base}/ports`,
          "Sandbox ports",
          controller.signal,
          refreshSequence === 0 ? "default" : "reload",
        ).then((response) => {
          if (!controller.signal.aborted) setPorts(response.ports);
        }),
      );
    } else {
      setPorts([]);
    }

    if (supportsProcesses) {
      requests.push(
        requestJson<StudioSandboxProcessesResponse>(
          `${base}/processes`,
          "Sandbox processes",
          controller.signal,
          refreshSequence === 0 ? "default" : "reload",
        ).then((response) => {
          if (controller.signal.aborted) return;

          setProcesses(response.processes);
          setSelectedProcessId((current) =>
            response.processes.some((process) => process.id === current)
              ? current
              : (response.processes[0]?.id ?? ""),
          );
        }),
      );
    } else {
      setProcesses([]);
      setSelectedProcessId("");
    }

    void Promise.all(requests)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) reportError(error);
      })
      .finally(() => {
        if (!controller.signal.aborted) setRuntimeLoadState("idle");
      });
    return () => controller.abort();
  }, [refreshSequence, reportError, selectedSandboxRef, supportsPorts, supportsProcesses]);

  useEffect(() => {
    if (selectedSandboxRef === undefined || selectedProcessId.length === 0) {
      setProcessLogs(undefined);
      return;
    }

    setProcessLogs(undefined);
    const controller = new AbortController();
    const base = `/sandboxes/${encodeURIComponent(selectedSandboxRef)}/processes`;
    void requestJson<StudioSandboxProcessLogsResponse>(
      `${base}/${encodeURIComponent(selectedProcessId)}/logs`,
      "Process logs",
      controller.signal,
      refreshSequence === 0 ? "default" : "reload",
    )
      .then((logs) => {
        if (!controller.signal.aborted) setProcessLogs(logs);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setProcessLogs(undefined);
          reportError(error);
        }
      });
    return () => controller.abort();
  }, [refreshSequence, reportError, selectedProcessId, selectedSandboxRef]);

  useEffect(
    () => () => {
      if (preview?.kind === "image" || preview?.kind === "media") URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  const clearPreview = useCallback(() => {
    previewRequest.current?.abort();
    previewRequest.current = undefined;
    setPreview(undefined);
  }, []);

  const openFile = useCallback(
    async (file: StudioSandboxFileEntry) => {
      previewRequest.current?.abort();
      previewRequest.current = undefined;

      if (selectedSandboxRef === undefined) {
        return;
      }

      const fileClass = classifyFile(file.path);
      const limit = maxInlineBytes(fileClass);

      if ((file.size ?? 0) > limit) {
        setPreview({ kind: "large", file, limit });
        return;
      }

      setPreview({ kind: "loading", file });
      setLocalError("");
      const controller = new AbortController();
      previewRequest.current = controller;
      try {
        const response = await fetch(fileContentUrl(selectedSandboxRef, file.path), {
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        if (!response.ok) {
          throw new Error(await responseErrorMessage(response, "Sandbox file"));
        }

        const bytes = await response.arrayBuffer();

        if (controller.signal.aborted) return;

        if (bytes.byteLength > limit) {
          setPreview({ kind: "large", file, limit });
          return;
        }

        setPreview(previewFromBytes(file, fileClass, bytes));
      } catch (error) {
        if (controller.signal.aborted) return;

        reportError(error);
        setPreview({ kind: "binary", file });
      } finally {
        if (previewRequest.current === controller) previewRequest.current = undefined;
      }
    },
    [reportError, selectedSandboxRef],
  );

  if (!props.enabled) {
    return (
      <StudioPageShell className="grid-rows-[auto_minmax(0,1fr)]" aria-label="Sandboxes">
        <StudioPageHeader
          title="Sandboxes"
          description="Read-only sandbox inspectors explicitly registered by the application."
        />
        <StudioPageContent className="overflow-auto">
          <StudioEmptyState
            title="No sandbox workspaces"
            text="Register a sandbox inspector in the Studio options to inspect it here."
          />
        </StudioPageContent>
      </StudioPageShell>
    );
  }

  return (
    <StudioPageShell className="grid-rows-[auto_minmax(0,1fr)]" aria-label="Sandboxes">
      <StudioPageHeader
        title="Sandboxes"
        description="Read-only sandbox inspectors explicitly registered by the application."
        action={
          <StudioRefreshButton
            loading={summaryLoadState === "loading"}
            onClick={() => setRefreshSequence((current) => current + 1)}
          />
        }
      />

      <StudioPageContent className="grid grid-rows-[minmax(0,1fr)] overflow-hidden">
        {sandboxes.length === 0 ? (
          <StudioEmptyState
            className="h-full"
            title={
              summaryLoadState === "loading" ? "Loading sandboxes" : "No live sandboxes detected"
            }
            text={
              summaryLoadState === "loading"
                ? "Reading live sandbox workspaces."
                : "Register live sandbox inspectors in the Studio options."
            }
          />
        ) : (
          <div
            className={cn(
              "grid min-h-0 min-w-0 gap-3 overflow-hidden",
              sandboxes.length > 1 ? "grid-cols-[240px_minmax(0,1fr)]" : "grid-cols-1",
            )}
          >
            {sandboxes.length > 1 ? (
              <SandboxRail
                sandboxes={sandboxes}
                selectedRef={selectedRef}
                onSelect={props.onSelectSandbox}
              />
            ) : null}
            {selectedSandbox === undefined ? (
              <StudioEmptyState
                title="Sandbox unavailable"
                text="The requested live sandbox is not registered by this Studio runtime."
              />
            ) : (
              <div className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)_224px] gap-3">
                <SandboxOverview sandbox={selectedSandbox} error={localError} />
                <div className="grid min-h-0 min-w-0 grid-cols-[minmax(240px,320px)_minmax(0,1fr)] gap-3">
                  {supportsFiles ? (
                    <FileBrowser
                      currentPath={currentPath}
                      files={files}
                      loading={fileLoadState === "loading"}
                      onOpenDirectory={(filePath) => {
                        clearPreview();
                        setCurrentPath(filePath);
                      }}
                      onOpenFile={(file) => void openFile(file)}
                      onSelectPath={(filePath) => {
                        clearPreview();
                        setCurrentPath(filePath);
                      }}
                      selectedPath={preview?.file.path}
                    />
                  ) : (
                    <StudioEmptyState
                      className="rounded-xl bg-card"
                      title="Files unavailable"
                      text="This registration did not expose file inspection."
                    />
                  )}
                  <FilePreviewPanel preview={preview} sandboxRef={selectedSandbox.ref} />
                </div>
                <RuntimePanel
                  loading={runtimeLoadState === "loading"}
                  logs={processLogs}
                  ports={ports}
                  processes={processes}
                  selectedProcessId={selectedProcessId}
                  supportsPorts={selectedSandbox.capabilities.ports}
                  supportsProcesses={selectedSandbox.capabilities.processes}
                  onSelectProcess={setSelectedProcessId}
                />
              </div>
            )}
          </div>
        )}
      </StudioPageContent>
    </StudioPageShell>
  );
}

function previewFromBytes(
  file: StudioSandboxFileEntry,
  fileClass: FileClass,
  bytes: ArrayBuffer,
): FilePreview {
  if (fileClass.kind === "image" || fileClass.kind === "media") {
    const url = URL.createObjectURL(new Blob([bytes], { type: fileClass.mime }));
    return fileClass.kind === "image"
      ? { kind: "image", file, url }
      : { kind: "media", file, mediaKind: fileClass.mediaKind, url };
  }

  const text = decodeTextBytes(bytes);

  if (text === undefined) return { kind: "binary", file };

  return {
    kind: "text",
    file,
    language: fileClass.kind === "text" ? fileClass.language : undefined,
    rendered: fileClass.kind === "text" ? fileClass.rendered : undefined,
    text,
  };
}

const panelClass = "min-h-0 min-w-0 overflow-hidden rounded-xl bg-card";
const panelLabelClass = "text-xs font-medium uppercase tracking-label text-muted-foreground";

function SandboxRail(props: {
  sandboxes: StudioSandboxSummary[];
  selectedRef: string;
  onSelect: (sandboxRef: string) => void;
}) {
  return (
    <div className={cn(panelClass, "grid grid-rows-[auto_minmax(0,1fr)]")}>
      <div className="px-4 pt-4 pb-2">
        <span className={panelLabelClass}>Workspaces</span>
      </div>
      <div className="min-h-0 overflow-y-auto px-2 pb-2">
        {props.sandboxes.map((sandbox) => (
          <Button
            className={cn(
              "mb-0.5 grid h-auto w-full justify-stretch gap-0.5 px-3 py-2 text-left",
              studioSelectableRowClass(sandbox.ref === props.selectedRef),
            )}
            aria-current={sandbox.ref === props.selectedRef ? "true" : undefined}
            key={sandbox.ref}
            type="button"
            variant="ghost"
            onClick={() => props.onSelect(sandbox.ref)}
          >
            <strong className="truncate text-sm font-medium text-foreground">{sandbox.id}</strong>
            <span className="truncate font-mono text-xs font-normal text-muted-foreground">
              {sandbox.provider} · {sandbox.workdir}
            </span>
          </Button>
        ))}
      </div>
    </div>
  );
}

function FileBrowser(props: {
  currentPath: string;
  files: StudioSandboxFileEntry[];
  loading: boolean;
  selectedPath: string | undefined;
  onOpenDirectory: (path: string) => void;
  onOpenFile: (file: StudioSandboxFileEntry) => void;
  onSelectPath: (path: string) => void;
}) {
  const breadcrumbs = useMemo(() => sandboxBreadcrumbs(props.currentPath), [props.currentPath]);
  return (
    <div className={cn(panelClass, "grid grid-rows-[auto_minmax(0,1fr)]")}>
      <div className="flex min-h-12 items-center gap-0.5 overflow-x-auto px-3 pt-2">
        {breadcrumbs.map((breadcrumb, index) => (
          <span className="flex shrink-0 items-center gap-0.5" key={breadcrumb.path}>
            {index > 1 ? <span className="text-dim">/</span> : null}
            <Button
              className="h-7 min-h-7 px-2 font-mono text-xs"
              size="sm"
              type="button"
              variant="ghost"
              onClick={() => props.onSelectPath(breadcrumb.path)}
            >
              {breadcrumb.label}
            </Button>
          </span>
        ))}
      </div>
      <div
        aria-busy={props.loading}
        className={cn(
          "min-h-0 overflow-y-auto px-2 pb-2 transition-opacity duration-150",
          props.loading && props.files.length > 0 && "opacity-50",
        )}
      >
        {props.loading && props.files.length === 0 ? <ListSkeleton /> : null}
        {!props.loading && props.files.length === 0 ? (
          <StudioEmptyState
            size="compact"
            title="Empty directory"
            text="This directory does not contain any files."
          />
        ) : null}
        {props.files.map((file) => (
          <Button
            className={cn(
              "mb-0.5 grid h-9 min-h-9 w-full grid-cols-[18px_minmax(0,1fr)_auto] justify-stretch gap-2 px-2.5 text-left text-sm font-normal",
              studioSelectableRowClass(file.path === props.selectedPath),
            )}
            key={file.path}
            type="button"
            variant="ghost"
            onClick={() =>
              file.type === "directory" ? props.onOpenDirectory(file.path) : props.onOpenFile(file)
            }
          >
            <StudioIcon
              className="text-muted-foreground"
              icon={file.type === "directory" ? FolderOpen : File}
              aria-hidden="true"
            />
            <span className="truncate text-foreground">{basename(file.path)}</span>
            <span className="font-mono text-xs font-normal text-muted-foreground">
              {file.type === "file" ? formatBytes(file.size) : ""}
            </span>
          </Button>
        ))}
      </div>
    </div>
  );
}

function SandboxOverview(props: { sandbox: StudioSandboxSummary; error: string }) {
  const views = props.sandbox.views.map((view) => `${view.label} (${view.protocol})`);
  return (
    <div className="grid min-w-0 gap-1.5 px-1">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h2 className="m-0 min-w-0 truncate font-heading text-base font-medium text-foreground">
          {props.sandbox.id}
        </h2>
        <span className="font-mono text-xs text-muted-foreground">
          {props.sandbox.provider} · {props.sandbox.workdir}
        </span>
      </div>
      <dl className="m-0 flex min-w-0 flex-wrap gap-x-6 gap-y-1 text-xs">
        <MetadataItem label="Agents" values={props.sandbox.agentIds} />
        <MetadataItem label="Tools" values={props.sandbox.toolNames} />
        <MetadataItem label="Views" values={views} />
      </dl>
      {props.error.length > 0 ? (
        <p className="m-0 mt-1 rounded-lg bg-status-danger-fill px-3 py-2 text-xs leading-5 text-destructive">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

function MetadataItem(props: { label: string; values: string[] }) {
  if (props.values.length === 0) return null;

  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <dt className="shrink-0 text-muted-foreground">{props.label}</dt>
      <dd className="m-0 min-w-0 break-words font-mono text-foreground">
        {props.values.join(", ")}
      </dd>
    </div>
  );
}

function FilePreviewPanel(props: { preview: FilePreview | undefined; sandboxRef: string }) {
  return (
    <FilePreviewContent
      key={props.preview?.file.path ?? ""}
      preview={props.preview}
      sandboxRef={props.sandboxRef}
    />
  );
}

function FilePreviewContent(props: { preview: FilePreview | undefined; sandboxRef: string }) {
  const [mode, setMode] = useState<"rendered" | "source">("rendered");
  const { preview } = props;
  const file = preview?.file;
  const rendered = preview?.kind === "text" ? preview.rendered : undefined;
  return (
    <div className={cn(panelClass, "grid grid-rows-[auto_minmax(0,1fr)]")}>
      <div className="flex min-h-12 items-center justify-between gap-3 px-4 pt-2">
        <div className="flex min-w-0 items-baseline gap-3">
          <span className={panelLabelClass}>Preview</span>
          <span className="truncate font-mono text-xs text-muted-foreground">
            {file?.path ?? "Select a file"}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {rendered !== undefined ? <ViewToggle mode={mode} onChange={setMode} /> : null}
          {file !== undefined ? (
            <Button asChild size="sm" variant="secondary">
              <a href={fileContentUrl(props.sandboxRef, file.path, true)}>
                <StudioIcon icon={DownloadSimple} aria-hidden="true" />
                Download
              </a>
            </Button>
          ) : null}
        </div>
      </div>
      <div className="grid min-h-0 place-items-center overflow-auto">
        {preview === undefined ? (
          <StudioEmptyState
            className="h-full border-0"
            size="compact"
            title="No file selected"
            text="Choose a regular file to inspect its contents."
          />
        ) : null}
        {preview?.kind === "loading" ? <PreviewSkeleton /> : null}
        {preview?.kind === "text" && rendered !== undefined && mode === "rendered" ? (
          <RenderedView kind={rendered} text={preview.text} title={basename(preview.file.path)} />
        ) : null}
        {preview?.kind === "text" && (rendered === undefined || mode === "source") ? (
          <CodeView language={preview.language} text={preview.text} />
        ) : null}
        {preview?.kind === "image" ? (
          <img
            className="max-h-full max-w-full rounded-lg object-contain p-4"
            src={preview.url}
            alt={basename(preview.file.path)}
          />
        ) : null}
        {preview?.kind === "media" ? (
          <MediaView
            kind={preview.mediaKind}
            title={basename(preview.file.path)}
            url={preview.url}
          />
        ) : null}
        {preview?.kind === "binary" ? (
          <PreviewNotice text="This file type is download-only and will not be rendered in Studio." />
        ) : null}
        {preview?.kind === "large" ? (
          <PreviewNotice
            text={`This file is larger than the ${formatBytes(preview.limit)} inline preview limit.`}
          />
        ) : null}
      </div>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-0.5">
      {[62, 44, 70, 52, 58].map((width, index) => (
        <div className="flex h-9 items-center gap-2 px-2.5" key={index}>
          <div className="size-4 animate-pulse rounded bg-muted" />
          <div className="h-3 animate-pulse rounded bg-muted" style={{ width: `${width}%` }} />
        </div>
      ))}
    </div>
  );
}

function PreviewSkeleton() {
  return (
    <div aria-hidden="true" className="grid h-full w-full content-start gap-2.5 px-4 pt-3">
      {[48, 72, 36, 64, 52, 28].map((width, index) => (
        <div
          className="h-3 animate-pulse rounded bg-muted"
          key={index}
          style={{ width: `${width}%` }}
        />
      ))}
    </div>
  );
}

type DockTab = "processes" | "ports";

function RuntimePanel(props: {
  loading: boolean;
  logs: StudioSandboxProcessLogsResponse | undefined;
  ports: StudioSandboxPort[];
  processes: StudioSandboxProcess[];
  selectedProcessId: string;
  supportsPorts: boolean;
  supportsProcesses: boolean;
  onSelectProcess: (processId: string) => void;
}) {
  const [tab, setTab] = useState<DockTab>("processes");
  const tabs: Array<{ id: DockTab; label: string; count: number }> = [
    { id: "processes", label: "Processes", count: props.processes.length },
    { id: "ports", label: "Ports", count: props.ports.length },
  ];

  return (
    <div className={cn(panelClass, "grid grid-rows-[auto_minmax(0,1fr)]")}>
      <div className="flex items-center gap-1 px-3 pt-2" role="tablist">
        {tabs.map((item) => (
          <Button
            aria-selected={tab === item.id}
            className={cn(
              "h-7 gap-1.5 px-2.5 text-xs font-medium",
              tab === item.id ? "bg-muted text-foreground" : "text-muted-foreground",
            )}
            key={item.id}
            role="tab"
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => setTab(item.id)}
          >
            {item.label}
            <span className="font-mono font-normal text-muted-foreground">{item.count}</span>
          </Button>
        ))}
        {props.loading ? (
          <span className="ml-auto pr-1 text-xs text-muted-foreground">Refreshing</span>
        ) : null}
      </div>
      {tab === "ports" ? (
        <div className="min-h-0 overflow-y-auto p-2" role="tabpanel">
          <PortList ports={props.ports} supported={props.supportsPorts} />
        </div>
      ) : (
        <div
          className="grid min-h-0 grid-cols-[minmax(200px,0.8fr)_minmax(0,1.6fr)] gap-2 p-2"
          role="tabpanel"
        >
          <div className="min-h-0 overflow-y-auto">
            <ProcessList
              processes={props.processes}
              selectedProcessId={props.selectedProcessId}
              supported={props.supportsProcesses}
              onSelect={props.onSelectProcess}
            />
          </div>
          <div className="min-h-0 overflow-y-auto">
            <ProcessLogs logs={props.logs} selectedProcessId={props.selectedProcessId} />
          </div>
        </div>
      )}
    </div>
  );
}

function PortList(props: { ports: StudioSandboxPort[]; supported: boolean }) {
  if (!props.supported) {
    return <RuntimeEmpty text="Published ports are not supported by this sandbox." />;
  }

  if (props.ports.length === 0) {
    return <RuntimeEmpty text="No ports are published." />;
  }

  return (
    <div className="grid gap-0.5">
      {props.ports.map((port) => (
        <div
          className="grid grid-cols-[96px_minmax(0,1fr)] gap-3 px-3 py-1.5 font-mono text-xs"
          key={`${port.containerPort}:${port.hostPort}`}
        >
          <span className="text-foreground">
            {port.containerPort}/{port.protocol}
          </span>
          <span className="truncate text-muted-foreground">
            {port.host}:{port.hostPort}
          </span>
        </div>
      ))}
    </div>
  );
}

function ProcessList(props: {
  processes: StudioSandboxProcess[];
  selectedProcessId: string;
  supported: boolean;
  onSelect: (processId: string) => void;
}) {
  if (!props.supported) {
    return <RuntimeEmpty text="Managed processes are not supported by this sandbox." />;
  }

  if (props.processes.length === 0) {
    return <RuntimeEmpty text="No managed processes are recorded." />;
  }

  return (
    <div className="grid gap-0.5">
      {props.processes.map((process) => (
        <Button
          className={cn(
            "grid h-9 w-full grid-cols-[minmax(0,1fr)_auto] justify-stretch gap-3 px-3 text-left",
            studioSelectableRowClass(process.id === props.selectedProcessId),
          )}
          aria-current={process.id === props.selectedProcessId ? "true" : undefined}
          key={process.id}
          type="button"
          variant="ghost"
          onClick={() => props.onSelect(process.id)}
        >
          <span className="flex min-w-0 items-center gap-2">
            <StudioIcon
              className="text-muted-foreground"
              icon={TerminalWindow}
              aria-hidden="true"
            />
            <span className="truncate font-mono text-xs text-foreground">
              {[process.command, ...process.args].join(" ")}
            </span>
          </span>
          <span className="text-xs font-normal text-muted-foreground">{process.status}</span>
        </Button>
      ))}
    </div>
  );
}

function ProcessLogs(props: {
  logs: StudioSandboxProcessLogsResponse | undefined;
  selectedProcessId: string;
}) {
  if (props.selectedProcessId.length === 0) {
    return <RuntimeEmpty text="Select a process to read its latest output." />;
  }

  if (props.logs === undefined) {
    return <RuntimeEmpty text="Loading the latest bounded output." />;
  }

  return (
    <div className="grid gap-2">
      <LogBlock label="stdout" text={props.logs.stdout} truncated={props.logs.stdoutTruncated} />
      <LogBlock label="stderr" text={props.logs.stderr} truncated={props.logs.stderrTruncated} />
    </div>
  );
}

function RuntimeEmpty(props: { text: string }) {
  return <p className="m-0 px-3 py-1 text-xs leading-5 text-muted-foreground">{props.text}</p>;
}

function LogBlock(props: { label: string; text: string; truncated: boolean }) {
  return (
    <div className="overflow-hidden rounded-lg bg-background">
      <div className="flex items-center justify-between px-3 pt-2 text-xs text-muted-foreground">
        <span className="font-medium">{props.label}</span>
        {props.truncated ? <span>truncated</span> : null}
      </div>
      <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-words px-3 pt-1 pb-3 font-mono text-xs leading-5 text-foreground">
        {props.text || "No output"}
      </pre>
    </div>
  );
}

function sandboxBreadcrumbs(filePath: string): Array<{ label: string; path: string }> {
  const segments = filePath === "." ? [] : filePath.split("/").filter(Boolean);
  const breadcrumbs = [{ label: "/", path: "." }];
  for (let index = 0; index < segments.length; index += 1) {
    breadcrumbs.push({
      label: segments[index] ?? "",
      path: segments.slice(0, index + 1).join("/"),
    });
  }
  return breadcrumbs;
}

function fileContentUrl(sandboxRef: string, filePath: string, download = false): string {
  const params = new URLSearchParams({ path: filePath });

  if (download) params.set("download", "1");

  return `/sandboxes/${encodeURIComponent(sandboxRef)}/files/content?${params}`;
}

function formatBytes(size: number | undefined): string {
  if (size === undefined) return "-";

  if (size < 1024) return `${size} B`;

  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;

  return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
}

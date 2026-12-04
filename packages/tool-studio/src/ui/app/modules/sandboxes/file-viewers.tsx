import { File } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { StudioIcon } from "../../components/ui/icon";
import { cn } from "../../lib/utils";
import { MarkdownText } from "../shared/renderers";
import type { MediaKind, RenderedKind } from "./file-kinds";
import { highlightCode } from "./highlight";

const htmlPreviewPolicy =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function CodeView(props: { text: string; language: string | undefined }) {
  const { lineCount, html } = useMemo(() => {
    const text = props.text.replace(/\n$/, "");
    return {
      lineCount: text.split("\n").length,
      html: highlightCode(text, props.language) ?? escapeHtml(text),
    };
  }, [props.language, props.text]);
  const gutter = useMemo(
    () => Array.from({ length: lineCount }, (_, index) => index + 1).join("\n"),
    [lineCount],
  );

  return (
    <div className="h-full w-full overflow-auto px-4 pt-2 pb-4 font-mono text-xs leading-5">
      <div className="flex w-max min-w-full gap-4">
        <pre aria-hidden="true" className="m-0 shrink-0 select-none text-right text-dim">
          {gutter}
        </pre>
        <pre className="m-0 min-w-0 flex-1 text-foreground">
          <code dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
      </div>
    </div>
  );
}

/** Rendered view of text the sandbox owns. Never executes scripts or loads remote resources. */
export function RenderedView(props: { kind: RenderedKind; text: string; title: string }) {
  if (props.kind === "markdown") {
    return (
      <div className="h-full w-full overflow-auto px-6 py-4">
        <MarkdownText text={props.text} />
      </div>
    );
  }

  if (props.kind === "html") {
    return (
      <iframe
        className="h-full w-full border-0 bg-white"
        referrerPolicy="no-referrer"
        sandbox=""
        srcDoc={`<meta http-equiv="Content-Security-Policy" content="${htmlPreviewPolicy}">${props.text}`}
        title={props.title}
      />
    );
  }

  return <SvgView text={props.text} title={props.title} />;
}

function SvgView(props: { text: string; title: string }) {
  const url = useBlobUrl(props.text, "image/svg+xml");

  if (url === undefined) return null;

  return (
    <div className="grid h-full w-full place-items-center p-6">
      <img className="max-h-full max-w-full object-contain" src={url} alt={props.title} />
    </div>
  );
}

export function MediaView(props: { kind: MediaKind; title: string; url: string }) {
  if (props.kind === "pdf") {
    return <iframe className="h-full w-full border-0" src={props.url} title={props.title} />;
  }

  if (props.kind === "video") {
    return (
      <div className="grid h-full w-full place-items-center p-4">
        <video className="max-h-full max-w-full rounded-lg" controls src={props.url}>
          <track kind="captions" />
        </video>
      </div>
    );
  }

  return (
    <div className="grid h-full w-full place-items-center p-6">
      <audio className="w-full max-w-md" controls src={props.url} />
    </div>
  );
}

export function PreviewNotice(props: { text: string }) {
  return (
    <div className="grid max-w-sm justify-items-center gap-2 p-6 text-center">
      <StudioIcon className="h-6 w-6 text-muted-foreground" icon={File} aria-hidden="true" />
      <p className="m-0 text-xs leading-5 text-muted-foreground">{props.text}</p>
    </div>
  );
}

export function ViewToggle(props: {
  mode: "rendered" | "source";
  onChange: (mode: "rendered" | "source") => void;
}) {
  return (
    <div className="flex items-center gap-0.5" role="tablist">
      {(["rendered", "source"] as const).map((mode) => (
        <button
          aria-selected={props.mode === mode}
          className={cn(
            "h-7 rounded-md px-2.5 text-xs font-medium capitalize outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
            props.mode === mode
              ? "bg-muted text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
          key={mode}
          role="tab"
          type="button"
          onClick={() => props.onChange(mode)}
        >
          {mode === "rendered" ? "Preview" : "Source"}
        </button>
      ))}
    </div>
  );
}

function useBlobUrl(text: string, type: string): string | undefined {
  const [url, setUrl] = useState<string | undefined>();

  useEffect(() => {
    const next = URL.createObjectURL(new Blob([text], { type }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [text, type]);

  return url;
}

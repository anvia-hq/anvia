// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  classifyFile,
  decodeTextBytes,
  maxInlineBytes,
} from "../src/ui/app/modules/sandboxes/file-kinds";
import { CodeView, MediaView, RenderedView } from "../src/ui/app/modules/sandboxes/file-viewers";
import { highlightCode } from "../src/ui/app/modules/sandboxes/highlight";

describe("classifyFile", () => {
  it("classifies text, rendered text, images and media by name", () => {
    expect(classifyFile("src/app.ts")).toEqual({
      kind: "text",
      language: "typescript",
      rendered: undefined,
    });
    expect(classifyFile("docs/README.md")).toMatchObject({ rendered: "markdown" });
    expect(classifyFile("logo.svg")).toMatchObject({ rendered: "svg" });
    expect(classifyFile("index.html")).toMatchObject({ rendered: "html" });
    expect(classifyFile("Dockerfile")).toMatchObject({ kind: "text", language: "dockerfile" });
    expect(classifyFile("shot.png")).toEqual({ kind: "image", mime: "image/png" });
    expect(classifyFile("paper.pdf")).toEqual({
      kind: "media",
      mediaKind: "pdf",
      mime: "application/pdf",
    });
    expect(classifyFile("clip.mp4")).toMatchObject({ mediaKind: "video" });
    expect(classifyFile("song.mp3")).toMatchObject({ mediaKind: "audio" });
    expect(classifyFile("data.unknownext")).toEqual({ kind: "sniff" });
  });

  it("allows larger inline media than text", () => {
    expect(maxInlineBytes(classifyFile("clip.mp4"))).toBeGreaterThan(
      maxInlineBytes(classifyFile("a.ts")),
    );
  });
});

describe("decodeTextBytes", () => {
  it("accepts UTF-8 text and rejects NUL bytes and invalid UTF-8", () => {
    expect(decodeTextBytes(new TextEncoder().encode("hello").buffer)).toBe("hello");
    expect(decodeTextBytes(new Uint8Array([104, 0, 105]).buffer)).toBeUndefined();
    expect(decodeTextBytes(new Uint8Array([0xff, 0xfe, 0xfd]).buffer)).toBeUndefined();
  });
});

describe("highlightCode", () => {
  it("escapes content and wraps tokens for known languages only", () => {
    const html = highlightCode('const a = "<b>";', "typescript");
    expect(html).toContain("hljs-keyword");
    expect(html).not.toContain("<b>");
    expect(highlightCode("x", undefined)).toBeUndefined();
    expect(highlightCode("x", "not-a-language")).toBeUndefined();
  });
});

describe("file viewers", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("renders html in a script-less sandboxed iframe with a locked-down policy", () => {
    act(() =>
      root.render(<RenderedView kind="html" text="<script>x()</script><p>hi</p>" title="page" />),
    );
    const frame = container.querySelector("iframe");
    expect(frame?.getAttribute("sandbox")).toBe("");
    expect(frame?.getAttribute("srcdoc")).toContain("default-src 'none'");
    expect(container.querySelector("script")).toBeNull();
  });

  it("renders markdown without executing raw html", () => {
    act(() =>
      root.render(
        <RenderedView kind="markdown" text={"# Title\n\n<script>x()</script>"} title="doc" />,
      ),
    );
    expect(container.textContent).toContain("Title");
    expect(container.querySelector("script")).toBeNull();
  });

  it("numbers lines and keeps code escaped", () => {
    act(() => root.render(<CodeView language="typescript" text={"a\n<b>\n"} />));
    expect(container.textContent).toContain("1\n2");
    expect(container.querySelector("b")).toBeNull();
  });

  it("uses native players for audio, video and pdf", () => {
    act(() => root.render(<MediaView kind="audio" title="a" url="blob:a" />));
    expect(container.querySelector("audio")?.hasAttribute("controls")).toBe(true);
    act(() => root.render(<MediaView kind="video" title="v" url="blob:v" />));
    expect(container.querySelector("video")).not.toBeNull();
    act(() => root.render(<MediaView kind="pdf" title="p" url="blob:p" />));
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe("blob:p");
  });
});

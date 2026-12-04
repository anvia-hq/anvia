export const maxInlineTextBytes = 1024 * 1024;
export const maxInlineMediaBytes = 10 * 1024 * 1024;

export type MediaKind = "audio" | "pdf" | "video";
export type RenderedKind = "html" | "markdown" | "svg";

export type FileClass =
  | { kind: "image"; mime: string }
  | { kind: "media"; mediaKind: MediaKind; mime: string }
  | { kind: "sniff" }
  | { kind: "text"; language: string | undefined; rendered: RenderedKind | undefined };

const textLanguages = new Map<string, string | undefined>([
  ["bash", "bash"],
  ["c", "c"],
  ["cfg", "ini"],
  ["changelog", undefined],
  ["codeowners", undefined],
  ["conf", "ini"],
  ["cpp", "cpp"],
  ["cs", "csharp"],
  ["css", "css"],
  ["csv", undefined],
  ["cts", "typescript"],
  ["diff", "diff"],
  ["dockerfile", "dockerfile"],
  ["env", "ini"],
  ["gemfile", "ruby"],
  ["gitignore", undefined],
  ["go", "go"],
  ["graphql", "graphql"],
  ["h", "c"],
  ["hpp", "cpp"],
  ["html", "xml"],
  ["ini", "ini"],
  ["java", "java"],
  ["js", "javascript"],
  ["json", "json"],
  ["jsonc", "json"],
  ["jsx", "javascript"],
  ["kt", "kotlin"],
  ["less", "less"],
  ["license", undefined],
  ["lock", undefined],
  ["log", undefined],
  ["lua", "lua"],
  ["makefile", "makefile"],
  ["md", "markdown"],
  ["mdx", "markdown"],
  ["mjs", "javascript"],
  ["cjs", "javascript"],
  ["mts", "typescript"],
  ["patch", "diff"],
  ["php", "php"],
  ["procfile", undefined],
  ["properties", "ini"],
  ["py", "python"],
  ["rakefile", "ruby"],
  ["rb", "ruby"],
  ["readme", undefined],
  ["rs", "rust"],
  ["scss", "scss"],
  ["sh", "bash"],
  ["sql", "sql"],
  ["svg", "xml"],
  ["swift", "swift"],
  ["toml", "ini"],
  ["ts", "typescript"],
  ["tsv", undefined],
  ["tsx", "typescript"],
  ["txt", undefined],
  ["xml", "xml"],
  ["yaml", "yaml"],
  ["yml", "yaml"],
  ["zsh", "bash"],
]);

const renderedKinds = new Map<string, RenderedKind>([
  ["html", "html"],
  ["md", "markdown"],
  ["mdx", "markdown"],
  ["svg", "svg"],
]);

const imageTypes = new Map([
  ["avif", "image/avif"],
  ["bmp", "image/bmp"],
  ["gif", "image/gif"],
  ["ico", "image/x-icon"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
]);

const mediaTypes = new Map<string, { mediaKind: MediaKind; mime: string }>([
  ["aac", { mediaKind: "audio", mime: "audio/aac" }],
  ["flac", { mediaKind: "audio", mime: "audio/flac" }],
  ["m4a", { mediaKind: "audio", mime: "audio/mp4" }],
  ["mov", { mediaKind: "video", mime: "video/quicktime" }],
  ["mp3", { mediaKind: "audio", mime: "audio/mpeg" }],
  ["mp4", { mediaKind: "video", mime: "video/mp4" }],
  ["oga", { mediaKind: "audio", mime: "audio/ogg" }],
  ["ogg", { mediaKind: "audio", mime: "audio/ogg" }],
  ["ogv", { mediaKind: "video", mime: "video/ogg" }],
  ["pdf", { mediaKind: "pdf", mime: "application/pdf" }],
  ["wav", { mediaKind: "audio", mime: "audio/wav" }],
  ["webm", { mediaKind: "video", mime: "video/webm" }],
]);

export function classifyFile(filePath: string): FileClass {
  const extension = fileExtension(filePath);
  const imageType = imageTypes.get(extension);

  if (imageType !== undefined) return { kind: "image", mime: imageType };

  const media = mediaTypes.get(extension);

  if (media !== undefined) return { kind: "media", ...media };

  if (textLanguages.has(extension)) {
    return {
      kind: "text",
      language: textLanguages.get(extension),
      rendered: renderedKinds.get(extension),
    };
  }

  return { kind: "sniff" };
}

export function maxInlineBytes(fileClass: FileClass): number {
  return fileClass.kind === "media" ? maxInlineMediaBytes : maxInlineTextBytes;
}

/** Whether bytes look like UTF-8 text: no NUL bytes in the head and a strict decode succeeds. */
export function decodeTextBytes(bytes: ArrayBuffer): string | undefined {
  const head = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8192));

  if (head.includes(0)) return undefined;

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function basename(filePath: string): string {
  return filePath.split("/").at(-1) ?? filePath;
}

export function fileExtension(filePath: string): string {
  const name = basename(filePath).toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot < 0 ? name : name.slice(dot + 1);
}

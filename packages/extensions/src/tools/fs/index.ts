import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type AnyTool,
  createTool,
  createToolkit,
  type Toolkit,
  type ToolkitOptions,
} from "@anvia/core/tool";
import { z } from "zod";
import { truncateText } from "../../internal/truncate";
import { readLineRange } from "./line-range";
import {
  resolveCanonicalRoot,
  resolveSafeDeleteTarget,
  resolveSafePath,
  toRelativePosixPath,
} from "./path-safety";
import { createRegexLineSearcher, type LineMatch, type RegexLineSearcher } from "./regex-search";

export type FilesystemReadToolName = "read_file" | "list_files" | "grep";
export type FilesystemWriteToolName = "write_file" | "edit_file" | "delete_file";
export type FilesystemToolName = FilesystemReadToolName | FilesystemWriteToolName;

export type FilesystemOptions = ToolkitOptions<FilesystemToolName> & {
  /** Directory all file operations are sandboxed to. */
  rootDir: string;
  /** When true, only read_file, list_files, and grep are registered. Default false. */
  readOnly?: boolean | undefined;
  /** Maximum file size in bytes for write/grep operations, and bytes returned by one read. Default 512_000 (512 KB). */
  maxFileBytes?: number | undefined;
  /** Maximum entries returned by list_files. Default 200. */
  maxEntries?: number | undefined;
  /** Maximum matches returned by grep. Default 100. */
  maxMatches?: number | undefined;
  /** Maximum files scanned by grep before truncating. Default 5_000. */
  maxScannedFiles?: number | undefined;
  /** Maximum characters per matched line in grep output. Default 500. */
  maxMatchLineChars?: number | undefined;
};

/** Listed but not walked: their contents would use up the entry and scan limits. */
const UNWALKED_DIRECTORIES = new Set([".git", "node_modules"]);

/** Total time one grep call may spend matching a regular expression. */
const GREP_REGEX_TIMEOUT_MS = 5_000;

const DEFAULT_INSTRUCTIONS =
  "Use filesystem tools to inspect and edit files inside the workspace root. Read files before editing them, and keep paths relative to the workspace root.";

const READONLY_INSTRUCTIONS =
  "Use filesystem tools to inspect files inside the workspace root. Keep paths relative to the workspace root.";

export function filesystem(options: FilesystemOptions): Toolkit {
  const maxFileBytes = options.maxFileBytes ?? 512_000;
  const maxEntries = options.maxEntries ?? 200;
  const maxMatches = options.maxMatches ?? 100;
  const maxScannedFiles = options.maxScannedFiles ?? 5_000;
  const maxMatchLineChars = options.maxMatchLineChars ?? 500;
  const readOnly = options.readOnly ?? false;

  if (options.rootDir.trim().length === 0) {
    throw new TypeError("filesystem rootDir must not be empty.");
  }

  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes <= 0) {
    throw new RangeError("filesystem maxFileBytes must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0) {
    throw new RangeError("filesystem maxEntries must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxMatches) || maxMatches <= 0) {
    throw new RangeError("filesystem maxMatches must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxScannedFiles) || maxScannedFiles <= 0) {
    throw new RangeError("filesystem maxScannedFiles must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxMatchLineChars) || maxMatchLineChars <= 0) {
    throw new RangeError("filesystem maxMatchLineChars must be a positive safe integer.");
  }

  let rootPromise: Promise<string> | undefined;
  const getRoot = (): Promise<string> => {
    if (rootPromise === undefined) {
      const pending = resolveCanonicalRoot(options.rootDir).catch((error) => {
        if (rootPromise === pending) rootPromise = undefined;

        throw error;
      });
      rootPromise = pending;
    }

    return rootPromise;
  };

  const readFileTool = createTool({
    name: "read_file",
    description: "Read a UTF-8 text file inside the workspace, with optional 1-based line paging.",
    inputSchema: z.object({
      path: z.string().min(1).describe("Workspace-relative path to the file."),
      offset: z.number().int().min(1).optional().describe("1-based starting line number."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(2_000)
        .optional()
        .describe("Maximum number of lines to return."),
    }),
    handler: async (args, context) => {
      const root = await getRoot();
      const target = await resolveSafePath(root, args.path);
      const info = await stat(target);

      if (!info.isFile()) {
        throw new Error(`"${args.path}" is not a file.`);
      }

      const startLine = args.offset ?? 1;

      if (info.size > maxFileBytes) {
        if (args.offset === undefined && args.limit === undefined) {
          throw new Error(
            `File "${args.path}" (${info.size} bytes) exceeds maxFileBytes (${maxFileBytes}). Read it in parts with offset and limit.`,
          );
        }

        const range = await readLineRange({
          filePath: target,
          startLine,
          limit: args.limit,
          maxBytes: maxFileBytes,
          abortSignal: context.abortSignal,
        });

        return {
          path: toRelativePosixPath(root, target),
          startLine,
          endLine: range.lines.length === 0 ? startLine : startLine + range.lines.length - 1,
          truncated: range.truncated,
          content: range.lines.join("\n"),
        };
      }

      const raw = await readFile(target, "utf8");
      const allLines = raw.split(/\r?\n/);
      const startIndex = startLine - 1;
      const endIndex =
        args.limit === undefined
          ? allLines.length
          : Math.min(allLines.length, startIndex + args.limit);
      const slice = allLines.slice(startIndex, endIndex);

      return {
        path: toRelativePosixPath(root, target),
        totalLines: allLines.length,
        startLine,
        endLine: slice.length === 0 ? startLine : startIndex + slice.length,
        truncated: endIndex < allLines.length,
        content: slice.join("\n"),
      };
    },
  });

  const listFilesTool = createTool({
    name: "list_files",
    description: "List files and directories inside the workspace.",
    inputSchema: z.object({
      path: z.string().optional().describe('Workspace-relative directory path (defaults to ".").'),
      recursive: z
        .boolean()
        .optional()
        .describe(
          "Whether to walk subdirectories recursively. Default false. The contents of .git and node_modules are skipped unless path points inside them.",
        ),
    }),
    handler: async (args, context) => {
      throwIfAborted(context.abortSignal);
      const root = await getRoot();
      const dir = await resolveSafePath(root, args.path ?? ".");
      const info = await stat(dir);

      if (!info.isDirectory()) {
        throw new Error(`"${args.path ?? "."}" is not a directory.`);
      }

      const entries: Array<{ path: string; type: "file" | "directory" | "other" }> = [];
      let truncated = false;

      const walk = async (currentDir: string): Promise<void> => {
        throwIfAborted(context.abortSignal);
        const items = await readdir(currentDir, { withFileTypes: true }).catch((error) => {
          if (isSkippableFsError(error)) return [];

          throw error;
        });
        items.sort((a, b) => a.name.localeCompare(b.name));

        for (const item of items) {
          throwIfAborted(context.abortSignal);

          if (entries.length >= maxEntries) {
            truncated = true;
            return;
          }

          const fullPath = path.join(currentDir, item.name);
          let type: "file" | "directory" | "other" = "other";

          if (item.isDirectory()) {
            type = "directory";
          } else if (item.isFile()) {
            type = "file";
          }

          entries.push({ path: toRelativePosixPath(root, fullPath), type });

          if (args.recursive && item.isDirectory() && !UNWALKED_DIRECTORIES.has(item.name)) {
            await walk(fullPath);
          }
        }
      };

      await walk(dir);

      return {
        path: toRelativePosixPath(root, dir),
        entries,
        truncated,
      };
    },
  });

  const grepTool = createTool({
    name: "grep",
    description: "Search for a text or regular expression pattern across files in the workspace.",
    inputSchema: z.object({
      pattern: z.string().min(1).describe("Substring or regex pattern to search for."),
      path: z
        .string()
        .optional()
        .describe('Workspace-relative file or directory to search (defaults to ".").'),
      regex: z
        .boolean()
        .optional()
        .describe(
          "Treat pattern as a regular expression instead of a literal string. Default false.",
        ),
      caseSensitive: z.boolean().optional().describe("Case-sensitive match. Default true."),
    }),
    handler: async (args, context) => {
      throwIfAborted(context.abortSignal);
      const root = await getRoot();
      const target = await resolveSafePath(root, args.path ?? ".");
      const targetStat = await stat(target);
      const caseSensitive = args.caseSensitive ?? true;
      const regex = args.regex ? compileGrepRegex(args.pattern, caseSensitive) : undefined;
      let searcher: RegexLineSearcher | undefined;

      const matches: Array<{ path: string; line: number; text: string }> = [];
      let scannedFiles = 0;
      let truncated = false;

      const scanFile = async (filePath: string): Promise<void> => {
        throwIfAborted(context.abortSignal);

        if (matches.length >= maxMatches || scannedFiles >= maxScannedFiles) {
          truncated = true;
          return;
        }

        const fileInfo = await stat(filePath).catch((error) => {
          if (isSkippableFsError(error)) return undefined;

          throw error;
        });

        if (fileInfo === undefined || !fileInfo.isFile() || fileInfo.size > maxFileBytes) return;

        scannedFiles += 1;

        const buffer = await readFile(filePath).catch((error) => {
          if (isSkippableFsError(error)) return undefined;

          throw error;
        });

        if (buffer === undefined || buffer.includes(0)) return;

        const text = buffer.toString("utf8");
        const remaining = maxMatches - matches.length;
        let found: LineMatch[];

        if (regex === undefined) {
          found = findLiteralLines(text, args.pattern, caseSensitive, remaining);
        } else {
          searcher ??= await createRegexLineSearcher({
            regex,
            timeoutMs: GREP_REGEX_TIMEOUT_MS,
            abortSignal: context.abortSignal,
          });
          found = await searcher.search(text, remaining);
        }

        const rel = toRelativePosixPath(root, filePath);

        for (const match of found.slice(0, remaining)) {
          const clipped = truncateText(match.text, maxMatchLineChars, "...").text;
          matches.push({ path: rel, line: match.line, text: clipped });
        }

        if (found.length > remaining) truncated = true;
      };

      const walkDir = async (dirPath: string): Promise<void> => {
        throwIfAborted(context.abortSignal);
        const items = await readdir(dirPath, { withFileTypes: true }).catch((error) => {
          if (isSkippableFsError(error)) return [];

          throw error;
        });
        items.sort((a, b) => a.name.localeCompare(b.name));

        for (const item of items) {
          throwIfAborted(context.abortSignal);

          if (matches.length >= maxMatches || scannedFiles >= maxScannedFiles) {
            truncated = true;
            return;
          }

          if (UNWALKED_DIRECTORIES.has(item.name)) continue;

          const childPath = path.join(dirPath, item.name);

          if (item.isDirectory()) {
            await walkDir(childPath);
          } else if (item.isFile()) {
            await scanFile(childPath);
          }
        }
      };

      try {
        if (targetStat.isFile()) {
          await scanFile(target);
        } else if (targetStat.isDirectory()) {
          await walkDir(target);
        }
      } finally {
        await searcher?.close();
      }

      return { matches, truncated };
    },
  });

  const tools: AnyTool[] = [readFileTool, listFilesTool, grepTool];

  if (!readOnly) {
    const writeFileTool = createTool({
      name: "write_file",
      description: "Create or overwrite a UTF-8 text file inside the workspace.",
      inputSchema: z.object({
        path: z.string().min(1).describe("Workspace-relative path to write."),
        content: z.string().describe("Full UTF-8 file contents to write."),
      }),
      handler: async (args) => {
        const bytes = Buffer.byteLength(args.content, "utf8");

        if (bytes > maxFileBytes) {
          throw new Error(`Content (${bytes} bytes) exceeds maxFileBytes (${maxFileBytes}).`);
        }

        const root = await getRoot();
        const target = await resolveSafePath(root, args.path, { allowMissing: true });
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, args.content, "utf8");

        return {
          path: toRelativePosixPath(root, target),
          bytesWritten: bytes,
        };
      },
    });

    const editFileTool = createTool({
      name: "edit_file",
      description: "Replace an exact text block in an existing UTF-8 file inside the workspace.",
      inputSchema: z.object({
        path: z.string().min(1).describe("Workspace-relative path to edit."),
        oldText: z.string().min(1).describe("Exact text to search for."),
        newText: z.string().describe("Replacement text."),
        replaceAll: z
          .boolean()
          .optional()
          .describe("Replace all occurrences instead of requiring a unique match. Default false."),
      }),
      handler: async (args) => {
        const root = await getRoot();
        const target = await resolveSafePath(root, args.path);
        const info = await stat(target);

        if (!info.isFile()) {
          throw new Error(`"${args.path}" is not a file.`);
        }

        if (info.size > maxFileBytes) {
          throw new Error(
            `File "${args.path}" (${info.size} bytes) exceeds maxFileBytes (${maxFileBytes}).`,
          );
        }

        const existing = await readFile(target, "utf8");
        const { updated, occurrences } = replaceTextBlock(existing, args.oldText, args.newText);

        if (occurrences === 0) {
          throw new Error(`oldText was not found in "${args.path}".`);
        }

        if (occurrences > 1 && !args.replaceAll) {
          throw new Error(
            `oldText matched ${occurrences} times in "${args.path}". Provide more context or set replaceAll: true.`,
          );
        }

        const bytes = Buffer.byteLength(updated, "utf8");

        if (bytes > maxFileBytes) {
          throw new Error(`Edited file (${bytes} bytes) exceeds maxFileBytes (${maxFileBytes}).`);
        }

        await writeFile(target, updated, "utf8");
        return {
          path: toRelativePosixPath(root, target),
          replacements: args.replaceAll ? occurrences : 1,
        };
      },
    });

    const deleteFileTool = createTool({
      name: "delete_file",
      description: "Delete a file inside the workspace.",
      inputSchema: z.object({
        path: z.string().min(1).describe("Workspace-relative path to the file to delete."),
      }),
      requiresApproval: { reason: "Deleting a workspace file requires approval." },
      handler: async (args) => {
        const root = await getRoot();
        const target = await resolveSafeDeleteTarget(root, args.path);
        await rm(target);
        return {
          path: toRelativePosixPath(root, target),
          deleted: true,
        };
      },
    });

    tools.push(writeFileTool, editFileTool, deleteFileTool);
  }

  return createToolkit<FilesystemToolName>(
    {
      name: "filesystem",
      tools,
      instructions: readOnly ? READONLY_INSTRUCTIONS : DEFAULT_INSTRUCTIONS,
    },
    options,
  );
}

function compileGrepRegex(pattern: string, caseSensitive: boolean): RegExp {
  try {
    return new RegExp(pattern, caseSensitive ? "" : "i");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid grep regular expression "${pattern}": ${detail}`);
  }
}

/** Returns up to `limit + 1` matches, so the caller can tell when more exist. */
function findLiteralLines(
  text: string,
  pattern: string,
  caseSensitive: boolean,
  limit: number,
): LineMatch[] {
  const needle = caseSensitive ? pattern : pattern.toLowerCase();
  const lines = text.split(/\r?\n/);
  const found: LineMatch[] = [];

  for (let i = 0; i < lines.length && found.length <= limit; i++) {
    const line = lines[i]!;

    if ((caseSensitive ? line : line.toLowerCase()).includes(needle)) {
      found.push({ line: i + 1, text: line });
    }
  }

  return found;
}

/**
 * Replaces every occurrence of `oldText`. `read_file` returns `\n` line endings, so a block that
 * is not found as written is matched again with line endings ignored, and the file's own line
 * endings are kept in the replacement.
 */
function replaceTextBlock(
  existing: string,
  oldText: string,
  newText: string,
): { updated: string; occurrences: number } {
  const usesCrlfOnly = existing.includes("\r\n") && !/(?:^|[^\r])\n/.test(existing);
  const crlfText = newText.replace(/\r?\n/g, "\r\n");
  const exactParts = existing.split(oldText);

  if (exactParts.length > 1) {
    return {
      updated: exactParts.join(usesCrlfOnly ? crlfText : newText),
      occurrences: exactParts.length - 1,
    };
  }

  const needle = oldText.replace(/\r\n/g, "\n");
  const parts = existing.replace(/\r\n/g, "\n").split(needle);
  let updated = "";
  let position = 0;

  for (const [index, part] of parts.entries()) {
    const partEnd = advancePastText(existing, position, part);
    updated += existing.slice(position, partEnd);
    position = partEnd;

    if (index === parts.length - 1) break;

    const matchEnd = advancePastText(existing, position, needle);
    updated += existing.slice(position, matchEnd).includes("\r\n") ? crlfText : newText;
    position = matchEnd;
  }

  return { updated, occurrences: parts.length - 1 };
}

/** Returns the index in `text` after `segment`, whose `\r\n` pairs were reduced to `\n`. */
function advancePastText(text: string, start: number, segment: string): number {
  let position = start;

  for (const char of segment.split("")) {
    if (char === "\n" && text[position] === "\r") position += 1;

    position += 1;
  }

  return position;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new Error("Filesystem operation aborted.");
  }
}

function isSkippableFsError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;

  const code = (error as { code?: unknown }).code;
  return code === "ENOENT" || code === "EACCES" || code === "EPERM" || code === "ENOTDIR";
}

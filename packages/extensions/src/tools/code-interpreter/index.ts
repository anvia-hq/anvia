import { randomUUID } from "node:crypto";
import { createTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { z } from "zod";
import { truncateText } from "../../internal/truncate";

export type CodeInterpreterToolName = "run_code";

/**
 * The slice of a sandbox runtime the interpreter needs. `@anvia/sandbox`'s
 * `DockerSandbox["runtime"]` satisfies it structurally, so `@anvia/extensions` has no dependency
 * on Docker tooling. Any other isolated runtime (remote sandbox, microVM) can implement it too.
 */
export interface CodeSandbox {
  writeTextFile(options: {
    path: string;
    text: string;
    abortSignal?: AbortSignal | undefined;
  }): Promise<void>;
  execText(options: {
    command: string;
    args?: readonly string[];
    cwd?: string;
    timeoutMs?: number;
    abortSignal?: AbortSignal | undefined;
  }): Promise<
    | { status: "exited"; exitCode: number; stdout: string; stderr: string; durationMs: number }
    | { status: "timed_out"; stdout: string; stderr: string; durationMs: number }
  >;
}

export type CodeLanguage = {
  /** Command that runs the script file, e.g. `python3`. */
  command: string;
  /** File extension without the dot, e.g. `py`. */
  extension: string;
  /** Extra arguments placed before the script path. */
  args?: readonly string[] | undefined;
};

export type CodeInterpreterOptions = ToolkitOptions<CodeInterpreterToolName> & {
  /** Isolated sandbox that runs the code. Never pass the host machine here. */
  sandbox: CodeSandbox;
  /** Languages the model may run. Default: `python` (python3) and `javascript` (node). */
  languages?: Record<string, CodeLanguage> | undefined;
  /** Maximum characters of code accepted. Default 50_000. */
  maxCodeChars?: number | undefined;
  /** Maximum characters returned per stdout/stderr stream. Default 16_000. */
  maxOutputChars?: number | undefined;
  /**
   * Sandbox run timeout in milliseconds. Default 30_000. It bounds the script itself, so a
   * timeout comes back as `timedOut: true` with the output collected so far; it is not applied as
   * a toolkit call timeout.
   */
  timeoutMs?: number | undefined;
  /** Directory inside the sandbox where scripts are written. Default `.anvia-code`. */
  scriptDir?: string | undefined;
};

export const DEFAULT_CODE_LANGUAGES: Record<string, CodeLanguage> = {
  python: { command: "python3", extension: "py" },
  javascript: { command: "node", extension: "js" },
};

const DEFAULT_INSTRUCTIONS =
  "Use the code runner tool to compute, transform data, or test ideas by running short scripts in an isolated sandbox. Print results to stdout; state is not kept between calls except files written to the working directory.";

export function codeInterpreter(options: CodeInterpreterOptions): Toolkit {
  const { sandbox, timeoutMs: requestedTimeoutMs, ...toolkitOptions } = options;

  if (typeof sandbox?.execText !== "function" || typeof sandbox.writeTextFile !== "function") {
    throw new TypeError("codeInterpreter sandbox must implement execText and writeTextFile.");
  }

  const languages = options.languages ?? DEFAULT_CODE_LANGUAGES;
  const names = Object.keys(languages);

  if (names.length === 0) {
    throw new TypeError("codeInterpreter languages must not be empty.");
  }

  for (const [name, lang] of Object.entries(languages)) {
    if (lang.command.trim().length === 0 || !/^[A-Za-z0-9]+$/.test(lang.extension)) {
      throw new TypeError(`codeInterpreter language "${name}" needs a command and an extension.`);
    }
  }

  const maxCodeChars = options.maxCodeChars ?? 50_000;
  const maxOutputChars = options.maxOutputChars ?? 16_000;
  const timeoutMs = requestedTimeoutMs ?? 30_000;
  const scriptDir = (options.scriptDir ?? ".anvia-code").replace(/^\/+|\/+$/g, "");

  if (!Number.isSafeInteger(maxCodeChars) || maxCodeChars <= 0) {
    throw new RangeError("codeInterpreter maxCodeChars must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxOutputChars) || maxOutputChars <= 0) {
    throw new RangeError("codeInterpreter maxOutputChars must be a positive safe integer.");
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("codeInterpreter timeoutMs must be a positive finite number.");
  }

  if (scriptDir.length === 0 || scriptDir.split("/").includes("..")) {
    throw new TypeError("codeInterpreter scriptDir must be a relative path inside the sandbox.");
  }

  const runCode = createTool({
    name: "run_code",
    description: `Run a script in an isolated sandbox and return its stdout, stderr, and exit code. Languages: ${names.join(", ")}.`,
    inputSchema: z.object({
      language: z
        .string()
        .min(1)
        .describe(`One of: ${names.join(", ")}.`),
      code: z.string().min(1).describe("Complete script source. Print results to stdout."),
    }),
    async handler(args, context) {
      const lang = Object.hasOwn(languages, args.language) ? languages[args.language] : undefined;

      if (lang === undefined) {
        throw new Error(
          `Unsupported language "${args.language}". Use one of: ${names.join(", ")}.`,
        );
      }

      if (args.code.length > maxCodeChars) {
        throw new Error(`Code is too long (${args.code.length} > ${maxCodeChars} characters).`);
      }

      const path = `${scriptDir}/${randomUUID()}.${lang.extension}`;
      await sandbox.writeTextFile({ path, text: args.code, abortSignal: context?.abortSignal });

      const result = await sandbox.execText({
        command: lang.command,
        args: [...(lang.args ?? []), path],
        timeoutMs,
        abortSignal: context?.abortSignal,
      });

      const stdout = truncateText(result.stdout, maxOutputChars);
      const stderr = truncateText(result.stderr, maxOutputChars);

      return {
        language: args.language,
        timedOut: result.status === "timed_out",
        exitCode: result.status === "exited" ? result.exitCode : null,
        stdout: stdout.text,
        stderr: stderr.text,
        durationMs: result.durationMs,
        truncated: stdout.truncated || stderr.truncated,
      };
    },
  });

  return createToolkit(
    { name: "code-interpreter", tools: [runCode], instructions: DEFAULT_INSTRUCTIONS },
    toolkitOptions,
  );
}

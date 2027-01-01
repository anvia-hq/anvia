import { stat } from "node:fs/promises";
import path from "node:path";

const NATIVE_EXTENSIONS = [".com", ".exe"];
const BATCH_EXTENSIONS = [".bat", ".cmd"];

/**
 * Finds the batch file a command such as `npm` refers to on Windows. `spawn` only starts native
 * executables, so those return `undefined` and take the normal path.
 */
export async function findWindowsBatchFile(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  const hasDirectory = /[\\/]/.test(command);
  const name = path.win32.basename(command);
  const directories = hasDirectory
    ? [path.dirname(path.resolve(cwd, command))]
    : searchPathDirectories(env);
  const extension = path.win32.extname(name).toLowerCase();

  if (NATIVE_EXTENSIONS.includes(extension)) return undefined;

  if (BATCH_EXTENSIONS.includes(extension)) return findFile(directories, name, [""]);

  if ((await findFile(directories, name, NATIVE_EXTENSIONS)) !== undefined) return undefined;

  return findFile(directories, name, BATCH_EXTENSIONS);
}

/**
 * Builds the `cmd.exe` arguments that run a batch file. cmd.exe parses the line again inside the
 * batch file, where quotes and percent signs cannot be escaped reliably, so those are rejected:
 * letting them through would allow an argument to start another command.
 */
export function buildBatchCommandArgs(file: string, args: readonly string[]): string[] {
  const line = [file, ...args].map((value) => quoteBatchValue(value, file)).join(" ");
  return ["/d", "/s", "/v:off", "/c", `"${line}"`];
}

function quoteBatchValue(value: string, file: string): string {
  if (/["%\r\n]/.test(value)) {
    throw new Error(
      `Cannot run "${path.win32.basename(file)}" with this command: double quotes, percent signs, and line breaks cannot be passed safely to a Windows batch file.`,
    );
  }

  return `"${value.replace(/\\+$/, "$&$&")}"`;
}

/** Relative entries are skipped so a file planted in the workspace cannot shadow a command. */
function searchPathDirectories(env: NodeJS.ProcessEnv): string[] {
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  const value = key === undefined ? "" : (env[key] ?? "");
  return value
    .split(";")
    .map((entry) => entry.trim().replace(/^"(.*)"$/, "$1"))
    .filter((entry) => path.win32.isAbsolute(entry));
}

async function findFile(
  directories: readonly string[],
  name: string,
  extensions: readonly string[],
): Promise<string | undefined> {
  for (const directory of directories) {
    for (const extension of extensions) {
      const candidate = path.join(directory, `${name}${extension}`);
      const info = await stat(candidate).catch(() => undefined);

      if (info?.isFile()) return candidate;
    }
  }

  return undefined;
}

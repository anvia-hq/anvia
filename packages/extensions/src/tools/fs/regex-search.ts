import { Worker } from "node:worker_threads";

export type LineMatch = { line: number; text: string };

export type RegexLineSearcher = {
  /** Returns up to `limit + 1` matching lines, so callers can tell when more exist. */
  search(text: string, limit: number): Promise<LineMatch[]>;
  close(): Promise<void>;
};

const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const regex = new RegExp(workerData.source, workerData.flags);
parentPort.on("message", ({ text, limit }) => {
  const lines = text.split(/\\r?\\n/);
  const matches = [];
  for (let index = 0; index < lines.length && matches.length <= limit; index += 1) {
    if (regex.test(lines[index])) matches.push({ line: index + 1, text: lines[index] });
  }
  parentPort.postMessage(matches);
});
`;

/**
 * Runs a model-supplied regular expression in a worker. A pattern such as `(a+)+$` can backtrack
 * for minutes, and on the main thread nothing could interrupt it. `timeoutMs` bounds the total
 * matching time across all `search` calls.
 */
export async function createRegexLineSearcher(options: {
  regex: RegExp;
  timeoutMs: number;
  abortSignal?: AbortSignal | undefined;
}): Promise<RegexLineSearcher> {
  const { regex, timeoutMs, abortSignal } = options;
  const worker = new Worker(WORKER_SOURCE, {
    eval: true,
    execArgv: [],
    workerData: { source: regex.source, flags: regex.flags },
  });
  let remainingMs = timeoutMs;

  /** Between searches nobody else listens, and an unhandled `error` event would end the process. */
  worker.on("error", () => undefined);

  const waitFor = <T>(event: "online" | "message", limitMs?: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = (): void => {
        clearTimeout(timer);
        worker.off(event, onEvent);
        worker.off("error", onError);
        worker.off("exit", onExit);
        abortSignal?.removeEventListener("abort", onAbort);
      };
      const fail = (error: unknown): void => {
        cleanup();
        reject(error);
      };
      const onEvent = (value: T): void => {
        cleanup();
        resolve(value);
      };
      const onError = (error: unknown): void => fail(error);
      const onExit = (): void => fail(new Error("The regular expression search stopped early."));
      const onAbort = (): void => {
        const reason: unknown = abortSignal?.reason;
        fail(reason instanceof Error ? reason : new Error("Filesystem operation aborted."));
      };

      worker.on(event, onEvent);
      worker.on("error", onError);
      worker.on("exit", onExit);

      if (abortSignal?.aborted) {
        onAbort();
        return;
      }

      abortSignal?.addEventListener("abort", onAbort, { once: true });

      if (limitMs !== undefined) {
        timer = setTimeout(() => {
          fail(
            new Error(
              `Regular expression "${regex.source}" took longer than ${timeoutMs}ms to search. Simplify the pattern or narrow the path.`,
            ),
          );
        }, limitMs);
      }
    });

  const close = async (): Promise<void> => {
    await worker.terminate();
  };

  try {
    await waitFor("online");
  } catch (error) {
    await close();
    throw error;
  }

  return {
    async search(text, limit) {
      const startedAt = performance.now();
      const reply = waitFor<LineMatch[]>("message", Math.max(1, remainingMs));
      worker.postMessage({ text, limit });
      const matches = await reply;
      remainingMs -= performance.now() - startedAt;
      return matches;
    },
    close,
  };
}

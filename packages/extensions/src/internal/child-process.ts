import { spawn } from "node:child_process";
import path from "node:path";
import { createOutputCollector } from "./output-collector";

/** How long a timed-out command may take to close its output before the call returns anyway. */
const CLOSE_GRACE_MS = 3_000;

export type ChildProcessExecution = {
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  byteTruncated: boolean;
  stdout: string;
  stderr: string;
};

export function executeChildProcess(options: {
  file: string;
  args: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  maxOutputBytes: number;
  /** Keep the end of oversized output as well as the start. Default false. */
  keepOutputTail?: boolean | undefined;
  /** Pass `args` to Windows unquoted, for command lines that are already quoted for cmd.exe. */
  windowsVerbatimArguments?: boolean | undefined;
  abortSignal?: AbortSignal | undefined;
}): Promise<ChildProcessExecution> {
  return new Promise((resolve, reject) => {
    if (options.abortSignal?.aborted) {
      const reason = options.abortSignal.reason;
      reject(reason instanceof Error ? reason : new Error("Command execution aborted."));
      return;
    }

    const useProcessGroup = process.platform !== "win32";
    const child = spawn(options.file, [...options.args], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: useProcessGroup,
      windowsVerbatimArguments: options.windowsVerbatimArguments ?? false,
    });

    const output = createOutputCollector(options.maxOutputBytes, options.keepOutputTail ?? false);
    let timedOut = false;
    let settled = false;
    let exited = false;
    let closed = false;
    let terminating = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let closeTimer: ReturnType<typeof setTimeout> | undefined;

    const clearKillTimer = (): void => {
      if (killTimer !== undefined) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }
    };

    const terminateChild = (): void => {
      if (closed || terminating || child.pid === undefined) return;

      terminating = true;
      const pid = child.pid;

      if (!useProcessGroup) {
        /** taskkill finds descendants through the command itself, so it must still be running. */
        if (exited) return;

        killWindowsProcessTree(pid, () => {
          if (!exited) child.kill();
        });
        return;
      }

      /** The group outlives the command while background processes it started are running. */
      try {
        process.kill(-pid, exited ? "SIGKILL" : "SIGTERM");
      } catch {
        return;
      }

      if (exited) return;

      killTimer = setTimeout(() => {
        killTimer = undefined;

        if (closed) return;

        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          return;
        }
      }, 1_000);
      killTimer.unref();
    };

    const cleanupWaiters = (): void => {
      clearTimeout(timeoutTimer);
      clearTimeout(closeTimer);
      options.abortSignal?.removeEventListener("abort", onAbort);

      if (closed) {
        clearKillTimer();
      }
    };

    const onAbort = (): void => {
      terminateChild();

      if (!settled) {
        settled = true;
        cleanupWaiters();
        const reason = options.abortSignal?.reason;
        reject(reason instanceof Error ? reason : new Error("Command execution aborted."));
      }
    };

    options.abortSignal?.addEventListener("abort", onAbort, { once: true });

    const finish = (exitCode: number | null, signal: string | null): void => {
      if (settled) return;

      settled = true;
      cleanupWaiters();
      resolve({
        exitCode,
        signal,
        timedOut,
        byteTruncated: output.truncated,
        stdout: output.text("stdout"),
        stderr: output.text("stderr"),
      });
    };

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      terminateChild();

      /** A background process the command started can hold its output open after it is gone. */
      closeTimer = setTimeout(
        () => {
          child.stdout.destroy();
          child.stderr.destroy();
          child.unref();
          finish(child.exitCode, child.signalCode);
        },
        exited ? 0 : CLOSE_GRACE_MS,
      );
    }, options.timeoutMs);
    timeoutTimer.unref();

    child.stdout.on("data", (chunk: Buffer) => {
      output.append("stdout", chunk);
    });

    child.stderr.on("data", (chunk: Buffer) => {
      output.append("stderr", chunk);
    });

    child.once("exit", () => {
      exited = true;
    });

    child.on("error", (error) => {
      exited = true;
      closed = true;
      clearKillTimer();

      if (settled) return;

      settled = true;
      cleanupWaiters();
      reject(error);
    });

    child.on("close", (exitCode, signal) => {
      exited = true;
      closed = true;
      clearKillTimer();
      finish(exitCode, signal);
    });
  });
}

/** Killing only the direct child would leave everything a shell or batch file started running. */
function killWindowsProcessTree(pid: number, onFailure: () => void): void {
  const taskkill = path.join(process.env.SYSTEMROOT ?? "C:\\Windows", "System32", "taskkill.exe");
  const killer = spawn(taskkill, ["/pid", String(pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
  });
  killer.once("error", onFailure);
  killer.once("exit", (code) => {
    if (code !== 0) onFailure();
  });
}

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createOutputCollector } from "../src/internal/output-collector";
import { buildBatchCommandArgs } from "../src/internal/windows-batch";
import { shell, type ShellCommandResult, type ShellOptions } from "../src/tools/shell";

let rootDir: string;

beforeEach(async () => {
  rootDir = await mkdtemp(path.join(os.tmpdir(), "anvia-shell-"));
});

afterEach(async () => {
  await rm(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function run(args: object, options: Partial<ShellOptions> = {}): Promise<ShellCommandResult> {
  const tool = shell({ rootDir, ...options }).tools[0]!;
  return Promise.resolve(tool.call(args)) as Promise<ShellCommandResult>;
}

describe("long command output", () => {
  const noisy = {
    command: process.execPath,
    args: [
      "-e",
      "for (let i = 0; i < 5000; i++) console.log('ok ' + i); console.log('FAILED: the error')",
    ],
  };

  it.each([
    ["the character limit", {}],
    ["the byte limit", { maxOutputBytes: 2_000 }],
  ])("keeps the start and the end when it exceeds %s", async (_name, options) => {
    const result = await run(noisy, options);

    expect(result.truncated).toBe(true);
    expect(result.stdout.startsWith("ok 0\n")).toBe(true);
    expect(result.stdout).toContain("\n...[truncated]...\n");
    expect(result.stdout.trimEnd().endsWith("FAILED: the error")).toBe(true);
    expect(result.stdout.length).toBeLessThanOrEqual(16_000);
  });

  it("shares the byte limit between streams and marks only the one that lost output", () => {
    const output = createOutputCollector(10, true);
    output.append("stdout", Buffer.from("abcdefghij"));
    output.append("stderr", Buffer.from("xyz"));

    expect(output.text("stdout")).toBe("abcde\n...[truncated]...\nij");
    expect(output.text("stderr")).toBe("xyz");
    expect(output.truncated).toBe(true);
  });
});

describe("command timeouts", () => {
  const startedWithin = async (limitMs: number, result: Promise<ShellCommandResult>) => {
    const startedAt = Date.now();
    expect((await result).timedOut).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(limitMs);
  };

  it("stops what the shell started, not only the shell", async () => {
    await writeFile(path.join(rootDir, "sleep.cjs"), "setTimeout(() => {}, 20000)", "utf8");

    await startedWithin(
      10_000,
      run({ command: "node sleep.cjs" }, { mode: "shell", timeoutMs: 300 }),
    );
  }, 25_000);

  it("returns even if a background process keeps the output open", async () => {
    const background = `require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 12000)"], { detached: true, stdio: "inherit", cwd: require("node:os").tmpdir() }).unref()`;
    await writeFile(path.join(rootDir, "background.cjs"), background, "utf8");

    await startedWithin(
      9_000,
      run({ command: process.execPath, args: ["background.cjs"] }, { timeoutMs: 1_500 }),
    );
  }, 25_000);
});

describe.skipIf(process.platform === "win32")("POSIX command timeouts", () => {
  const isRunning = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it.each([
    ["after the command itself exited", "", ""],
    ["that ignores SIGTERM", "process.on('SIGTERM', () => {});", "setTimeout(() => {}, 30000);"],
  ])(
    "stops a background process %s",
    async (_name, childSetup, parentWait) => {
      const childCode = `${childSetup}setTimeout(() => {}, 30000)`;
      const script = `const child = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(childCode)}], { stdio: "inherit" }); console.log(child.pid); child.unref(); ${parentWait}`;
      const result = await run(
        { command: process.execPath, args: ["-e", script] },
        { timeoutMs: 1_500 },
      );

      expect(result.timedOut).toBe(true);
      const pid = Number(result.stdout);
      expect(pid).toBeGreaterThan(0);
      await expect.poll(() => isRunning(pid), { timeout: 5_000 }).toBe(false);
    },
    20_000,
  );
});

describe("buildBatchCommandArgs", () => {
  it("quotes every value and doubles trailing backslashes", () => {
    expect(buildBatchCommandArgs("C:\\bin\\npm.cmd", ["run", "a&b", "dir\\"])).toEqual([
      "/d",
      "/s",
      "/v:off",
      "/c",
      '""C:\\bin\\npm.cmd" "run" "a&b" "dir\\\\""',
    ]);
  });

  it.each(['"&calc&"', "%PATH%", "a\r\nb"])("rejects %j", (value) => {
    expect(() => buildBatchCommandArgs("C:\\bin\\npm.cmd", [value])).toThrow(/passed safely/);
  });
});

describe.skipIf(process.platform !== "win32")("Windows commands", () => {
  it("runs batch files such as npm.cmd with arguments intact", async () => {
    const bin = path.join(rootDir, "bin dir");
    await mkdir(bin);
    await writeFile(path.join(bin, "tool.cmd"), '@node "%~dp0args.cjs" %*\r\n', "utf8");
    await writeFile(
      path.join(bin, "args.cjs"),
      "console.log(JSON.stringify(process.argv.slice(2)))",
      "utf8",
    );
    const env = { PATH: `${bin};${process.env.PATH ?? ""}` };
    const args = ["a b", "x&whoami", "c^d|e>f", "tail\\", "!USERNAME!", "(é)", ""];

    for (const command of ["tool", "tool.cmd", "./bin dir/tool"]) {
      const result = await run({ command, args }, { env });
      expect(JSON.parse(result.stdout)).toEqual(args);
    }

    const allowed = await run({ command: "tool" }, { env, allowedCommands: ["tool"] });
    expect(allowed.exitCode).toBe(0);
    await expect(run({ command: "tool", args: ['"&whoami&"'] }, { env })).rejects.toThrow(
      /passed safely/,
    );
  });

  it("does not run a batch file planted in the working directory", async () => {
    await writeFile(path.join(rootDir, "planted.cmd"), "@echo planted\r\n", "utf8");

    await expect(run({ command: "planted" })).rejects.toThrow(/ENOENT/);
  });

  it("keeps quotes in shell mode", async () => {
    const result = await run({ command: 'node -p "1 + 1"' }, { mode: "shell" });

    expect(result.stdout.trim()).toBe("2");
  });
});

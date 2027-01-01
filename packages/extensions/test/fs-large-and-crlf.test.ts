import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filesystem, type FilesystemToolName } from "../src/tools/fs";
import { createRegexLineSearcher } from "../src/tools/fs/regex-search";

let rootDir: string;

beforeEach(async () => {
  rootDir = await mkdtemp(path.join(os.tmpdir(), "anvia-ext-fs-"));
});

afterEach(async () => {
  await rm(rootDir, { recursive: true, force: true });
});

function fsTool(name: FilesystemToolName, options: { maxFileBytes?: number } = {}) {
  return filesystem({ rootDir, ...options }).tools.find((tool) => tool.name === name)!;
}

describe("edit_file line endings", () => {
  const edit = async (content: string, oldText: string, newText: string, replaceAll = false) => {
    await writeFile(path.join(rootDir, "file.txt"), content, "utf8");
    await fsTool("edit_file").call({ path: "file.txt", oldText, newText, replaceAll });
    return readFile(path.join(rootDir, "file.txt"), "utf8");
  };

  it("edits a CRLF file using the text read_file returned", async () => {
    await writeFile(path.join(rootDir, "file.txt"), "one\r\ntwo\r\nthree\r\n", "utf8");
    const read = (await fsTool("read_file").call({ path: "file.txt", limit: 2 })) as {
      content: string;
    };

    expect(await edit("one\r\ntwo\r\nthree\r\n", read.content, "1\n2")).toBe("1\r\n2\r\nthree\r\n");
  });

  it.each([
    ["a one-line match in a CRLF file", "a\r\nb\r\n", "a", "x\ny", "x\r\ny\r\nb\r\n"],
    ["a CRLF file when the match starts at a line break", "a\r\nb\r\n", "\nb", "\nx", "a\r\nx\r\n"],
    ["an LF file", "a\nb\n", "a\nb", "x\ny", "x\ny\n"],
    ["CRLF input for an LF file", "a\nb\nc", "a\r\nb", "x", "x\nc"],
    ["the CRLF part of a mixed file", "a\nb\r\nc\r\nd\n", "b\nc", "x\ny", "a\nx\r\ny\r\nd\n"],
    ["a match next to multi-byte text", "é\r\n😀\r\nz", "é\n😀", "ok", "ok\r\nz"],
  ])("keeps the line endings of %s", async (_name, content, oldText, newText, expected) => {
    expect(await edit(content, oldText, newText)).toBe(expected);
  });

  it("replaces every CRLF match, and still requires a unique one without replaceAll", async () => {
    const content = "a\r\nb\r\n--\r\na\r\nb\r\n";

    expect(await edit(content, "a\nb", "x", true)).toBe("x\r\n--\r\nx\r\n");
    await expect(edit(content, "a\nb", "x")).rejects.toThrow(/matched 2 times/);
    await expect(edit(content, "b\na", "x")).rejects.toThrow(/was not found/);
  });
});

describe("read_file on files over maxFileBytes", () => {
  const maxFileBytes = 1_000;
  const read = (args: object) =>
    fsTool("read_file", { maxFileBytes }).call({ path: "big", ...args });

  it("reads parts of the file", async () => {
    const lines = Array.from({ length: 20_000 }, (_, index) => `línea ${index + 1}`);
    await writeFile(path.join(rootDir, "big"), lines.join("\r\n"), "utf8");

    await expect(read({ offset: 15_000, limit: 2 })).resolves.toEqual({
      path: "big",
      startLine: 15_000,
      endLine: 15_001,
      truncated: true,
      content: "línea 15000\nlínea 15001",
    });
    await expect(read({ offset: 19_999 })).resolves.toMatchObject({
      endLine: 20_000,
      truncated: false,
      content: "línea 19999\nlínea 20000",
    });
    await expect(read({ offset: 30_000, limit: 5 })).resolves.toMatchObject({
      content: "",
      truncated: false,
    });
  });

  it("still bounds what one call returns", async () => {
    await writeFile(path.join(rootDir, "big"), "x".repeat(5_000), "utf8");

    await expect(read({})).rejects.toThrow(/Read it in parts with offset and limit/);
    await expect(read({ limit: 1 })).rejects.toThrow(/Request fewer lines/);
  });
});

it("list_files names .git and node_modules without walking them", async () => {
  await mkdir(path.join(rootDir, ".git/objects"), { recursive: true });
  await mkdir(path.join(rootDir, "app/node_modules/pkg"), { recursive: true });
  await writeFile(path.join(rootDir, "app/main.ts"), "", "utf8");
  const paths = async (args: object) => {
    const result = await fsTool("list_files").call({ recursive: true, ...args });
    return (result as { entries: { path: string }[] }).entries.map((entry) => entry.path);
  };

  expect(await paths({})).toEqual([".git", "app", "app/main.ts", "app/node_modules"]);
  expect(await paths({ path: ".git" })).toEqual([".git/objects"]);
});

describe("grep with a regular expression", () => {
  const slowPattern = "^(a+)+$";
  const slowText = `${"a".repeat(40)}!`;

  it("matches across files and reports truncation", async () => {
    await writeFile(path.join(rootDir, "a.txt"), "Foo1\r\nbar\r\nfoo2", "utf8");
    await writeFile(path.join(rootDir, "b.txt"), "foo3", "utf8");
    const grep = (maxMatches: number) =>
      filesystem({ rootDir, maxMatches })
        .tools.find((tool) => tool.name === "grep")!
        .call({ pattern: "^foo\\d$", regex: true, caseSensitive: false });

    await expect(grep(10)).resolves.toEqual({
      truncated: false,
      matches: [
        { path: "a.txt", line: 1, text: "Foo1" },
        { path: "a.txt", line: 3, text: "foo2" },
        { path: "b.txt", line: 1, text: "foo3" },
      ],
    });
    await expect(grep(1)).resolves.toMatchObject({
      truncated: true,
      matches: [{ path: "a.txt", line: 1 }],
    });
  });

  it("stays responsive and can be aborted while a pattern backtracks", async () => {
    await writeFile(path.join(rootDir, "slow.txt"), slowText, "utf8");
    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error("cancelled by test")), 200);

    await expect(
      fsTool("grep").call(
        { pattern: slowPattern, regex: true },
        { abortSignal: controller.signal },
      ),
    ).rejects.toThrow("cancelled by test");
  });

  it("stops a pattern that exceeds the time limit", async () => {
    const searcher = await createRegexLineSearcher({
      regex: new RegExp(slowPattern),
      timeoutMs: 200,
    });

    try {
      await expect(searcher.search(slowText, 10)).rejects.toThrow(/longer than 200ms/);
    } finally {
      await searcher.close();
    }
  });
});

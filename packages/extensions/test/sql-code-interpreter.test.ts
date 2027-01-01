import { describe, expect, it, vi } from "vitest";
import { codeInterpreter, type CodeSandbox } from "../src/tools/code-interpreter";
import { assertReadOnlySql, sql, type SqlDriver, type SqlQueryRequest } from "../src/tools/sql";

function fakeDriver(rows: Record<string, unknown>[] = [{ id: 1, name: "Ada" }]) {
  const requests: SqlQueryRequest[] = [];
  const driver: SqlDriver = {
    async query(request) {
      requests.push(request);
      return { rows, rowCount: 1 };
    },
    async listTables() {
      return ["users", "orders"];
    },
    async describeTable({ table }) {
      return [{ name: "id", type: "integer", primaryKey: true, nullable: false }].map((c) => ({
        ...c,
        defaultValue: table,
      }));
    },
  };
  return { driver, requests };
}

const tool = (kit: ReturnType<typeof sql>, name: string) => {
  const found = kit.tools.find((t) => t.name === name);

  if (found === undefined) throw new Error(`missing tool ${name}`);

  return found;
};

describe("assertReadOnlySql", () => {
  it.each([
    "SELECT * FROM users",
    "select 1;",
    "WITH a AS (SELECT 1) SELECT * FROM a",
    "SELECT 'DROP TABLE users; --' AS note",
    "SELECT \"update\", replace(name, 'a', 'b') FROM t -- delete everything",
    "SELECT $$; DROP TABLE x$$",
    "EXPLAIN SELECT 1",
    "SELECT comment, load FROM posts",
    'SELECT "pg_sleep", "delete" FROM settings',
    "SELECT 'pg_sleep(1)' AS note",
  ])("allows %s", (statement) => {
    expect(() => assertReadOnlySql(statement)).not.toThrow();
  });

  it.each([
    "DELETE FROM users",
    "SELECT 1; DROP TABLE users",
    "/* hi */ UPDATE users SET a = 1",
    "WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d",
    "SELECT * INTO backup FROM users",
    "SELECT 1 FOR UPDATE",
    "EXPLAIN ANALYZE SELECT 1",
    "EXPLAIN (ANALYZE) DELETE FROM t",
    "SELECT /*! DROP TABLE x */ 1",
    "SELECT 'unterminated",
    "SELECT pg_sleep(100)",
    'SELECT "pg_sleep"(100)',
    "SELECT pg_catalog.\"pg_read_file\" ('/etc/passwd')",
    "SELECT `load_file`('/etc/passwd')",
    "PRAGMA writable_schema = 1",
    "SELECT '\\' , '; DROP TABLE x; -- '",
    "SELECT /* /* */ DROP TABLE x; /* */ 1 */",
    "SELECT 1 AS a$x$; DROP TABLE t; SELECT 1 AS b$x$",
    "",
    "-- only a comment",
    "SELECT 1 /* open",
  ])("rejects %s", (statement) => {
    expect(() => assertReadOnlySql(statement)).toThrow();
  });
});

describe("sql toolkit", () => {
  it("is read-only by default: no write tool, writes rejected before reaching the driver", async () => {
    const { driver, requests } = fakeDriver();
    const kit = sql({ driver });

    expect(kit.tools.map((t) => t.name).sort()).toEqual([
      "describe_table",
      "list_tables",
      "sql_query",
    ]);
    await expect(tool(kit, "sql_query").call({ sql: "DELETE FROM users" })).rejects.toThrow(
      /read-only/i,
    );
    expect(requests).toHaveLength(0);

    const res = (await tool(kit, "sql_query").call({ sql: "SELECT * FROM users;" })) as {
      rows: unknown[];
      columns: string[];
    };
    expect(res.rows).toEqual([{ id: 1, name: "Ada" }]);
    expect(res.columns).toEqual(["id", "name"]);
    expect(requests[0]).toMatchObject({ sql: "SELECT * FROM users", readOnly: true });
  });

  it("adds an approval-gated sql_execute only when readOnly is false", async () => {
    const { driver, requests } = fakeDriver();
    const kit = sql({ driver, readOnly: false });
    const exec = tool(kit, "sql_execute");

    expect(exec.requiresApproval).toBe(true);
    await expect(exec.call({ sql: "DELETE FROM a; DROP TABLE b" })).rejects.toThrow(/single/i);
    await exec.call({ sql: "DELETE FROM users WHERE id = 1" });
    expect(requests[0]).toMatchObject({ readOnly: false });
    await expect(tool(kit, "sql_query").call({ sql: "DROP TABLE users" })).rejects.toThrow();
  });

  it("limits rows and characters and normalizes odd cell values", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      i,
      big: BigInt(i),
      blob: new Uint8Array(3),
      text: "x".repeat(50),
    }));
    const kit = sql({ driver: fakeDriver(rows).driver, maxRows: 5, maxCellChars: 20 });
    const res = (await tool(kit, "sql_query").call({ sql: "SELECT * FROM t" })) as {
      rows: Record<string, unknown>[];
      truncated: boolean;
    };

    expect(res.rows).toHaveLength(5);
    expect(res.truncated).toBe(true);
    expect(res.rows[1]).toMatchObject({ big: "1", blob: "<binary 3 bytes>" });
    expect(String(res.rows[0]!.text).length).toBeLessThanOrEqual(20);

    const small = sql({ driver: fakeDriver(rows).driver, maxChars: 200 });
    const cut = (await tool(small, "sql_query").call({ sql: "SELECT * FROM t" })) as {
      rows: unknown[];
      truncated: boolean;
    };
    expect(JSON.stringify(cut.rows).length).toBeLessThanOrEqual(200);
    expect(cut.truncated).toBe(true);
  });

  it("times out a hanging driver and aborts its signal", async () => {
    let signal: AbortSignal | undefined;
    const driver: SqlDriver = {
      ...fakeDriver().driver,
      query: (request) => {
        signal = request.abortSignal;
        return new Promise(() => undefined);
      },
    };
    const kit = sql({ driver, timeoutMs: 20 });

    await expect(tool(kit, "sql_query").call({ sql: "SELECT 1" })).rejects.toThrow(/timed out/);
    expect(signal?.aborted).toBe(true);
  });

  it("lists and describes tables through the driver", async () => {
    const kit = sql({ driver: fakeDriver().driver });

    expect(await tool(kit, "list_tables").call({})).toEqual({ tables: ["users", "orders"] });
    expect(await tool(kit, "describe_table").call({ table: "users" })).toMatchObject({
      table: "users",
      columns: [{ name: "id", primaryKey: true }],
    });
  });

  it("validates driver and limits", () => {
    expect(() => sql({ driver: {} as SqlDriver })).toThrow(/driver must implement/);
    expect(() => sql({ driver: fakeDriver().driver, maxRows: 0 })).toThrow(RangeError);
  });
});

describe("codeInterpreter toolkit", () => {
  function fakeSandbox(result?: Awaited<ReturnType<CodeSandbox["execText"]>>) {
    const writes: { path: string; text: string }[] = [];
    const sandbox: CodeSandbox = {
      writeTextFile: vi.fn(async ({ path, text }) => {
        writes.push({ path, text });
      }),
      execText: vi.fn(
        async () =>
          result ?? {
            status: "exited" as const,
            exitCode: 0,
            stdout: "42\n",
            stderr: "",
            durationMs: 5,
          },
      ),
    };
    return { sandbox, writes };
  }

  it("writes the script into the sandbox and runs it with the language command", async () => {
    const { sandbox, writes } = fakeSandbox();
    const kit = codeInterpreter({ sandbox, timeoutMs: 1234 });
    const res = (await kit.tools[0]!.call({ language: "python", code: "print(42)" })) as {
      stdout: string;
      exitCode: number;
      timedOut: boolean;
    };

    expect(res).toMatchObject({ stdout: "42\n", exitCode: 0, timedOut: false });
    expect(writes[0]!.path).toMatch(/^\.anvia-code\/[\w-]+\.py$/);
    expect(writes[0]!.text).toBe("print(42)");
    expect(sandbox.execText).toHaveBeenCalledWith(
      expect.objectContaining({
        command: "python3",
        args: [writes[0]!.path],
        timeoutMs: 1234,
      }),
    );
  });

  it("reports timeouts, truncates output, and rejects unknown languages or oversized code", async () => {
    const { sandbox } = fakeSandbox({
      status: "timed_out",
      stdout: "y".repeat(500),
      stderr: "",
      durationMs: 9,
    });
    const kit = codeInterpreter({ sandbox, maxOutputChars: 100, maxCodeChars: 10 });

    expect(await kit.tools[0]!.call({ language: "javascript", code: "while(1){}" })).toMatchObject({
      timedOut: true,
      exitCode: null,
      truncated: true,
    });
    await expect(kit.tools[0]!.call({ language: "ruby", code: "puts 1" })).rejects.toThrow(
      /Unsupported language/,
    );
    await expect(kit.tools[0]!.call({ language: "python", code: "x".repeat(11) })).rejects.toThrow(
      /too long/,
    );
    await expect(kit.tools[0]!.call({ language: "constructor", code: "1" })).rejects.toThrow(
      /Unsupported language/,
    );
  });

  it("requires a sandbox implementation", () => {
    expect(() => codeInterpreter({ sandbox: {} as CodeSandbox })).toThrow(/sandbox must implement/);
  });

  it("leaves the timeout to the sandbox so partial output survives", async () => {
    const sandbox: CodeSandbox = {
      writeTextFile: async () => undefined,
      execText: async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return { status: "timed_out" as const, stdout: "partial", stderr: "", durationMs: 40 };
      },
    };
    const kit = codeInterpreter({ sandbox, timeoutMs: 5 });

    expect(await kit.tools[0]!.call({ language: "python", code: "print(1)" })).toMatchObject({
      timedOut: true,
      stdout: "partial",
    });
  });
});

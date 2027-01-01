import {
  type AnyTool,
  createTool,
  createToolkit,
  type Toolkit,
  type ToolkitOptions,
} from "@anvia/core/tool";
import { z } from "zod";
import { markNonRepeatable } from "../../internal/non-repeatable";
import { truncateText } from "../../internal/truncate";
import { assertReadOnlySql, assertSingleSqlStatement } from "./read-only";

export { assertReadOnlySql, assertSingleSqlStatement } from "./read-only";

export type SqlReadToolName = "sql_query" | "list_tables" | "describe_table";
export type SqlWriteToolName = "sql_execute";
export type SqlToolName = SqlReadToolName | SqlWriteToolName;

export type SqlColumn = {
  name: string;
  type: string;
  nullable?: boolean | undefined;
  primaryKey?: boolean | undefined;
  defaultValue?: string | null | undefined;
};

export type SqlQueryRequest = {
  sql: string;
  /** True for `sql_query`: the driver should also enforce read-only access (e.g. a read-only transaction). */
  readOnly: boolean;
  /** Maximum rows the toolkit will keep. Drivers may use it to stop fetching early. */
  maxRows: number;
  abortSignal?: AbortSignal | undefined;
};

export type SqlQueryResult = {
  /** Column names in order. Derived from the first row when omitted. */
  columns?: readonly string[] | undefined;
  rows: readonly Record<string, unknown>[];
  /** Rows affected by a write statement, when the driver reports it. */
  rowCount?: number | undefined;
};

/**
 * Minimal database driver the toolkit talks to. Implement it on top of any SDK
 * (pg, mysql2, better-sqlite3, ...); `@anvia/extensions` has no database dependency.
 */
export interface SqlDriver {
  query(request: SqlQueryRequest): Promise<SqlQueryResult>;
  listTables(request: {
    schema?: string | undefined;
    abortSignal?: AbortSignal | undefined;
  }): Promise<readonly string[]>;
  describeTable(request: {
    table: string;
    schema?: string | undefined;
    abortSignal?: AbortSignal | undefined;
  }): Promise<readonly SqlColumn[]>;
}

export type SqlOptions = ToolkitOptions<SqlToolName> & {
  /** Database driver. */
  driver: SqlDriver;
  /** When true (default), only read-only tools are registered. */
  readOnly?: boolean | undefined;
  /** Maximum rows returned to the model. Default 100. */
  maxRows?: number | undefined;
  /** Maximum characters of serialized rows returned to the model. Default 16_000. */
  maxChars?: number | undefined;
  /** Maximum characters of any single cell. Default 1_000. */
  maxCellChars?: number | undefined;
  /** Dialect hint added to tool descriptions (e.g. "postgres"). */
  dialect?: string | undefined;
};

const READONLY_INSTRUCTIONS =
  "Use the schema tools to learn the tables and columns before writing SQL, then run a single read-only SELECT with the query tool. Add a LIMIT and select only the columns you need.";

const READWRITE_INSTRUCTIONS =
  "Use the schema tools to learn the tables and columns, run read-only SELECTs with the query tool, and use the write tool only for changes the user asked for (it requires approval).";

export function sql(options: SqlOptions): Toolkit {
  const { driver } = options;

  if (
    typeof driver?.query !== "function" ||
    typeof driver.listTables !== "function" ||
    typeof driver.describeTable !== "function"
  ) {
    throw new TypeError("sql driver must implement query, listTables, and describeTable.");
  }

  const readOnly = options.readOnly ?? true;
  const maxRows = options.maxRows ?? 100;
  const maxChars = options.maxChars ?? 16_000;
  const maxCellChars = options.maxCellChars ?? 1_000;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const dialect = options.dialect?.trim();
  const dialectNote = dialect ? ` (${dialect})` : "";

  if (!Number.isSafeInteger(maxRows) || maxRows <= 0) {
    throw new RangeError("sql maxRows must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxChars) || maxChars <= 0) {
    throw new RangeError("sql maxChars must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxCellChars) || maxCellChars <= 0) {
    throw new RangeError("sql maxCellChars must be a positive safe integer.");
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("sql timeoutMs must be a positive finite number.");
  }

  const runQuery = async (
    statement: string,
    readOnlyRequest: boolean,
    abortSignal: AbortSignal | undefined,
  ) => {
    const result = await withTimeout(
      (signal) =>
        driver.query({ sql: statement, readOnly: readOnlyRequest, maxRows, abortSignal: signal }),
      timeoutMs,
      abortSignal,
      "SQL query",
    );
    return formatResult(result, { maxRows, maxChars, maxCellChars });
  };

  const queryTool = createTool({
    name: "sql_query",
    description: `Run a single read-only SQL SELECT statement${dialectNote} and return up to ${maxRows} rows.`,
    inputSchema: z.object({
      sql: z.string().min(1).describe("One read-only SQL statement (SELECT / WITH ... SELECT)."),
    }),
    async handler(args, context) {
      const statement = assertReadOnlySql(args.sql);
      return runQuery(statement, true, context?.abortSignal);
    },
  });

  const listTablesTool = createTool({
    name: "list_tables",
    description: "List the tables available in the database.",
    inputSchema: z.object({
      schema: z.string().min(1).optional().describe("Optional schema/namespace to list."),
    }),
    async handler(args, context) {
      const schema =
        args.schema === undefined ? undefined : assertIdentifier(args.schema, "schema");
      const tables = await withTimeout(
        (signal) => driver.listTables({ schema, abortSignal: signal }),
        timeoutMs,
        context?.abortSignal,
        "list_tables",
      );
      return { tables: [...tables] };
    },
  });

  const describeTableTool = createTool({
    name: "describe_table",
    description: "Describe a table's columns: name, type, nullability, and primary key.",
    inputSchema: z.object({
      table: z.string().min(1).describe("Table name."),
      schema: z.string().min(1).optional().describe("Optional schema/namespace."),
    }),
    async handler(args, context) {
      const table = assertIdentifier(args.table, "table");
      const schema =
        args.schema === undefined ? undefined : assertIdentifier(args.schema, "schema");
      const columns = await withTimeout(
        (signal) => driver.describeTable({ table, schema, abortSignal: signal }),
        timeoutMs,
        context?.abortSignal,
        "describe_table",
      );
      return { table, columns: [...columns] };
    },
  });

  const tools: AnyTool[] = [listTablesTool, describeTableTool, queryTool];

  if (!readOnly) {
    tools.push(
      createTool({
        name: "sql_execute",
        description: `Run a single data-changing SQL statement${dialectNote} (INSERT, UPDATE, DELETE, DDL). Requires approval.`,
        requiresApproval: true,
        inputSchema: z.object({
          sql: z.string().min(1).describe("One SQL statement."),
        }),
        async handler(args, context) {
          const statement = assertSingleSqlStatement(args.sql);
          return runQuery(statement, false, context?.abortSignal);
        },
      }),
    );
  }

  const toolkitOptions: ToolkitOptions<SqlToolName> = {
    instructions:
      options.instructions ?? (readOnly ? READONLY_INSTRUCTIONS : READWRITE_INSTRUCTIONS),
  };

  if (options.include !== undefined) toolkitOptions.include = options.include;

  if (options.exclude !== undefined) toolkitOptions.exclude = options.exclude;

  if (options.prefix !== undefined) toolkitOptions.prefix = options.prefix;

  if (options.requiresApproval !== undefined) {
    toolkitOptions.requiresApproval = options.requiresApproval;
  }

  const toolkit = createToolkit({ name: "sql", tools }, toolkitOptions);
  return markNonRepeatable(toolkit, ["sql_execute"], options.prefix);
}

function assertIdentifier(raw: string, label: string): string {
  const value = raw.trim();

  if (value.length === 0 || /[\0\r\n]/.test(value) || value.length > 256) {
    throw new Error(`Invalid ${label} name.`);
  }

  return value;
}

async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  outer: AbortSignal | undefined,
  label: string,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms.`));
      controller.abort();
    }, timeoutMs);

    if (outer !== undefined) {
      onAbort = () => {
        reject(new Error(`${label} was aborted.`));
        controller.abort();
      };

      if (outer.aborted) onAbort();
      else outer.addEventListener("abort", onAbort, { once: true });
    }
  });
  guard.catch(() => undefined);

  try {
    return await Promise.race([run(controller.signal), guard]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);

    if (onAbort !== undefined) outer?.removeEventListener("abort", onAbort);
  }
}

function formatResult(
  result: SqlQueryResult,
  limits: { maxRows: number; maxChars: number; maxCellChars: number },
) {
  const rowsTruncated = result.rows.length > limits.maxRows;
  const kept = result.rows.slice(0, limits.maxRows).map((row) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      out[key] = normalizeCell(value, limits.maxCellChars);
    }
    return out;
  });

  const columns = result.columns !== undefined ? [...result.columns] : Object.keys(kept[0] ?? {});

  let rows = kept;
  let charsTruncated = false;
  while (rows.length > 0 && JSON.stringify(rows).length > limits.maxChars) {
    rows = rows.slice(0, Math.floor(rows.length / 2));
    charsTruncated = true;
  }

  const output: {
    columns: string[];
    rows: Record<string, unknown>[];
    rowCount: number;
    truncated: boolean;
    affectedRows?: number;
    firstRowPreview?: string;
  } = {
    columns,
    rows,
    rowCount: rows.length,
    truncated: rowsTruncated || charsTruncated,
  };

  if (result.rowCount !== undefined) output.affectedRows = result.rowCount;

  if (rows.length === 0 && kept.length > 0) {
    output.firstRowPreview = truncateText(JSON.stringify(kept[0]), limits.maxChars).text;
  }

  return output;
}

function normalizeCell(value: unknown, maxCellChars: number): unknown {
  if (value === null || value === undefined) return null;

  if (typeof value === "string") return truncateText(value, maxCellChars, "…[truncated]").text;

  if (typeof value === "bigint") return value.toString();

  if (value instanceof Date) return value.toISOString();

  if (value instanceof Uint8Array) return `<binary ${value.byteLength} bytes>`;

  if (typeof value === "object") {
    try {
      return truncateText(JSON.stringify(value), maxCellChars, "…[truncated]").text;
    } catch {
      return String(value);
    }
  }

  return value;
}

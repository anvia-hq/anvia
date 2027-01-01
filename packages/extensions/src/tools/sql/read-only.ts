/**
 * Conservative SQL guard. It is a defense layer, not a parser: the statement must be a single
 * SELECT/WITH/VALUES/SHOW/DESCRIBE/EXPLAIN with no data-changing keyword outside string literals,
 * quoted identifiers, and comments. When unsure it rejects. Always pair it with a database
 * account that only has read privileges (and a driver that opens read-only transactions).
 *
 * Dialects disagree about where a literal ends: MySQL and Postgres `E'...'` strings escape quotes
 * with a backslash, Postgres nests block comments and MySQL does not, and dollar quoting cannot
 * start inside an identifier. The guard rejects each of those instead of guessing, because a wrong
 * guess hides the statement the database actually runs.
 */

const ALLOWED_FIRST_KEYWORDS = new Set([
  "SELECT",
  "WITH",
  "VALUES",
  "SHOW",
  "DESCRIBE",
  "DESC",
  "EXPLAIN",
]);

const FORBIDDEN_KEYWORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "MERGE",
  "UPSERT",
  "DROP",
  "ALTER",
  "CREATE",
  "TRUNCATE",
  "GRANT",
  "REVOKE",
  "INTO",
  "EXEC",
  "EXECUTE",
  "CALL",
  "COPY",
  "ATTACH",
  "DETACH",
  "VACUUM",
  "REINDEX",
  "ANALYZE",
  "PRAGMA",
]);

const FORBIDDEN_FUNCTIONS =
  /\b(pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|lo_import|lo_export|load_file|dblink\w*|set_config|pg_terminate_backend|pg_cancel_backend)\s*\(/i;

type Masked = {
  masked: string;
  /** Like `masked`, but simple quoted identifiers stay readable: `"pg_sleep"(1)` is still a call. */
  calls: string;
};

/**
 * Postgres identifiers may continue with letters, digits, `_` and `$`, while dollar quoting only
 * starts at a token boundary. Reading `a$x$` as a quote would let the guard hide a statement the
 * database still runs.
 */
function isIdentifierChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_$]/.test(ch);
}

/** Replaces strings, quoted identifiers, and comments with spaces. Throws on anything ambiguous. */
function mask(sql: string): Masked {
  let out = "";
  let calls = "";
  let i = 0;
  const n = sql.length;

  const emit = (text: string, callText = text) => {
    out += text;
    calls += callText;
  };

  const blank = (from: number, to: number) => emit(" ".repeat(to - from));

  while (i < n) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    if (ch === "-" && next === "-") {
      const end = sql.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      blank(i, stop);
      i = stop;
      continue;
    }

    if (ch === "#") {
      throw new Error("`#` is not allowed in read-only SQL.");
    }

    if (ch === "/" && next === "*") {
      if (sql[i + 2] === "!") {
        throw new Error("Executable comments (/*! ... */) are not allowed.");
      }

      let j = i + 2;
      let closed = false;
      while (j < n) {
        if (sql[j] === "/" && sql[j + 1] === "*") {
          throw new Error("Nested comments are not allowed in read-only SQL.");
        }

        if (sql[j] === "*" && sql[j + 1] === "/") {
          closed = true;
          j += 2;
          break;
        }

        j++;
      }

      if (!closed) throw new Error("Unterminated comment in SQL.");

      blank(i, j);
      i = j;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (sql[j] === "\\") {
          throw new Error("Backslash escapes are not allowed in read-only SQL.");
        }

        if (sql[j] === ch) {
          if (sql[j + 1] === ch) {
            j += 2;
            continue;
          }

          closed = true;
          j++;
          break;
        }

        j++;
      }

      if (!closed) throw new Error("Unterminated quoted string or identifier in SQL.");

      const content = sql.slice(i + 1, j - 1);
      const padding = " ".repeat(j - i - 2);

      if (ch === "'") emit(`''${padding}`);
      else emit(`""${padding}`, /^[\w$]+$/.test(content) ? ` ${content} ` : `""${padding}`);

      i = j;
      continue;
    }

    if (ch === "$" && !isIdentifierChar(sql[i - 1])) {
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i));

      if (tag !== null) {
        const close = sql.indexOf(tag[0], i + tag[0].length);

        if (close === -1) throw new Error("Unterminated dollar-quoted string in SQL.");

        const j = close + tag[0].length;
        emit(`''${" ".repeat(j - i - 2)}`);
        i = j;
        continue;
      }
    }

    emit(ch);
    i++;
  }

  return { masked: out, calls };
}

type StatementPart = { statement: string; masked: string; calls: string };

function splitMasked(sql: string): StatementPart[] {
  const { masked, calls } = mask(sql);
  const parts: StatementPart[] = [];
  let start = 0;

  for (let i = 0; i <= masked.length; i++) {
    if (i === masked.length || masked[i] === ";") {
      const statement = sql.slice(start, i).trim();
      const maskedPart = masked.slice(start, i).trim();

      if (maskedPart.length > 0) {
        parts.push({ statement, masked: maskedPart, calls: calls.slice(start, i) });
      }

      start = i + 1;
    }
  }

  return parts;
}

/** Returns the single statement (without trailing `;`) or throws if there is not exactly one. */
export function assertSingleSqlStatement(raw: string): string {
  const parts = splitMasked(raw);

  if (parts.length === 0) throw new Error("SQL statement must not be empty.");

  if (parts.length > 1) throw new Error("Only a single SQL statement is allowed.");

  return parts[0]!.statement;
}

/** Returns the statement when it is provably read-only by the rules above; throws otherwise. */
export function assertReadOnlySql(raw: string): string {
  const statement = assertSingleSqlStatement(raw);
  const { masked, calls } = splitMasked(statement)[0]!;
  const words = masked.toUpperCase().match(/[A-Z_][A-Z0-9_]*/g) ?? [];
  const first = words[0];

  if (first === undefined || !ALLOWED_FIRST_KEYWORDS.has(first)) {
    throw new Error(
      `Only read-only statements are allowed (SELECT, WITH, VALUES, SHOW, DESCRIBE, EXPLAIN); got "${first ?? ""}".`,
    );
  }

  for (const word of words) {
    if (FORBIDDEN_KEYWORDS.has(word)) {
      throw new Error(
        `Read-only SQL must not contain "${word}". Quote identifiers that share a keyword's name.`,
      );
    }
  }

  if (FORBIDDEN_FUNCTIONS.test(calls)) {
    throw new Error("Read-only SQL must not call side-effecting or file-access functions.");
  }

  return statement;
}

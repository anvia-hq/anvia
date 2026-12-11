import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { isJsonValue, type JsonObject, type JsonValue, type Message } from "@anvia/core/completion";
import type {
  MemoryAppendOptions,
  MemoryCompactionCapability,
  MemoryCompactionReplacePrefixOptions,
  MemoryErrorOptions,
  MemoryScope,
} from "@anvia/core/memory";
import { serializeError } from "../runtime/errors";
import { traceContextBreakdown } from "../runtime/trace-summary";
import { renumberTranscript, transcriptFromMessages } from "../runtime/transcript";
import { isJsonObject } from "../runtime/type-guards";
import {
  activeStudioCompactionMessages,
  parseStudioCompactionState,
  projectStudioCompactionMessages,
  type StoredStudioCompactionState,
  type StudioCompactionMessageRow,
} from "./compaction-state";
import type {
  StudioPipelineLogAppendInput,
  StudioPipelineLogEntry,
  StudioPipelineLogListOptions,
  StudioPipelineLogStore,
  StudioPipelineRunListOptions,
  StudioPipelineRunRecord,
  StudioPipelineRunSaveInput,
  StudioPipelineRunStore,
  StudioPipelineStageRunRecord,
  StudioSession,
  StudioSessionCreateInput,
  StudioSessionListOptions,
  StudioSessionLogAppendInput,
  StudioSessionLogEntry,
  StudioSessionLogListOptions,
  StudioSessionRunStatus,
  StudioSessionRunTranscriptInput,
  StudioSessionStore,
  StudioSessionSummary,
  StudioSessionTraceListOptions,
  StudioTrace,
  StudioTraceListOptions,
  StudioTraceStore,
  StudioTraceSummary,
  StudioTranscriptEntry,
} from "../types";

export type SqliteSessionStoreOptions = {
  path?: string;
};

/** A SQLite-backed Studio store plus an explicit handle release. */
export type SqliteSessionStoreHandle = StudioSessionStore &
  StudioTraceStore &
  StudioPipelineLogStore &
  StudioPipelineRunStore & {
    /**
     * Releases the underlying SQLite handle. Safe to call more than once; the store
     * reopens lazily on the next call. Closing matters because the database file stays
     * locked while the handle is open, which blocks removing or relocating its directory
     * on Windows (`EPERM`).
     */
    close(): void;
  };

type DatabaseSyncConstructor = typeof DatabaseSyncType;

let DatabaseSync: DatabaseSyncConstructor | undefined;

type SessionRow = {
  id: string;
  agent_id: string;
  title: string | null;
  metadata_json: string | null;
  created_at: string;
  updated_at: string;
};

type CompactionSessionRow = {
  id: string;
  compaction_state_json: string | null;
  revision: number;
};

type SessionSummaryRow = SessionRow & {
  message_count: number;
};

type MessageRow = {
  session_id: string;
  message_index: number;
  role: Message["role"];
  message_id: string | null;
  metadata_json: string | null;
  created_at: string;
};

type MessagePartRow = {
  session_id: string;
  message_index: number;
  part_index: number;
  type: string;
  part_json: string;
};

type StoredMessagePart = {
  type: string;
  value: unknown;
};

type TableInfoRow = {
  name: string;
  pk?: number;
};

type TraceRow = {
  id: string;
  run_id: string | null;
  session_id: string;
  name: string | null;
  status: StudioTrace["status"];
  trace_json: string | null;
  input_json: string | null;
  output: string | null;
  error_json: string | null;
  usage_json: string | null;
  metadata_json: string | null;
  observations_json: string;
  observation_count: number | null;
  context_json: string | null;
  started_at: string;
  ended_at: string | null;
  duration_ms: number | null;
};

type SessionRunRow = {
  run_id: string;
  session_id: string;
  status: StudioSessionRunStatus;
  title: string | null;
  transcript_json: string;
  error_json: string | null;
  created_at: string;
  updated_at: string;
};

type SessionLogRow = {
  id: string;
  session_id: string;
  run_id: string | null;
  sequence: number;
  timestamp: string;
  level: StudioSessionLogEntry["level"];
  category: StudioSessionLogEntry["category"];
  event: string;
  message: string;
  metadata_json: string | null;
};

type PipelineLogRow = {
  id: string;
  pipeline_id: string;
  run_id: string | null;
  sequence: number;
  timestamp: string;
  level: StudioPipelineLogEntry["level"];
  category: StudioPipelineLogEntry["category"];
  event: string;
  message: string;
  metadata_json: string | null;
};

type PipelineRunRow = {
  run_id: string;
  pipeline_id: string;
  status: StudioPipelineRunRecord["status"];
  input_json: string;
  output_json: string | null;
  error_json: string | null;
  stages_json: string | null;
  metadata_json: string | null;
  started_at: string;
  ended_at: string | null;
  duration_ms: number | null;
};

export function createSqliteSessionStore(
  options: SqliteSessionStoreOptions = {},
): SqliteSessionStoreHandle {
  return new SqliteSessionStore(options.path ?? ":memory:");
}

class SqliteSessionStore
  implements StudioSessionStore, StudioTraceStore, StudioPipelineLogStore, StudioPipelineRunStore
{
  readonly kind = "sqlite";
  readonly compaction: MemoryCompactionCapability = {
    snapshot: ({ scope }) =>
      Promise.resolve(
        this.withTransaction("DEFERRED", () => {
          const session = this.getCompactionSessionRow(scope.sessionId);
          const state = parseStudioCompactionState(session?.compaction_state_json ?? null);
          const rows = this.listCompactionMessages(scope.sessionId, state);
          return {
            revision: String(session?.revision ?? 0),
            messages: projectStudioCompactionMessages(rows, state),
          };
        }),
      ),
    replacePrefix: (options) => this.replaceCompactionPrefix(options),
  };
  private db: DatabaseSyncType | undefined;

  constructor(private readonly path: string) {}

  /**
   * Releases the SQLite handle so the database file is no longer locked. Safe to call
   * repeatedly; the store reopens lazily on the next operation.
   */
  close(): void {
    if (this.db === undefined) return;

    const db = this.db;
    this.db = undefined;
    db.close();
  }

  listSessions(options: StudioSessionListOptions): StudioSessionSummary[] {
    const db = this.database();
    const agentClause = options.agentId === undefined ? "" : "WHERE s.agent_id = $agentId";
    const rows = db
      .prepare(
        `SELECT s.id, s.agent_id, s.title, s.metadata_json, s.created_at, s.updated_at,
                COUNT(m.message_index) AS message_count
         FROM anvia_studio_sessions s
         LEFT JOIN anvia_studio_session_messages m ON m.session_id = s.id
         ${agentClause}
         GROUP BY s.id, s.agent_id, s.title, s.metadata_json, s.created_at, s.updated_at
         ORDER BY s.updated_at DESC
         LIMIT $limit`,
      )
      .all({
        $agentId: options.agentId ?? null,
        $limit: options.limit,
      }) as SessionSummaryRow[];

    return rows.map(toSessionSummary);
  }

  createSession(input: StudioSessionCreateInput): StudioSessionSummary {
    const db = this.database();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO anvia_studio_sessions (
        id,
        agent_id,
        title,
        metadata_json,
        created_at,
        updated_at
      ) VALUES ($id, $agentId, $title, $metadata, $now, $now)`,
    ).run({
      $id: input.id,
      $agentId: input.agentId,
      $title: input.title ?? null,
      $metadata: input.metadata === undefined ? null : JSON.stringify(input.metadata),
      $now: now,
    });

    const session: StudioSessionSummary = {
      id: input.id,
      agentId: input.agentId,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    };

    if (input.title !== undefined) session.title = input.title;

    if (input.metadata !== undefined) session.metadata = input.metadata;

    return session;
  }

  getSession(id: string): StudioSession | undefined {
    return this.withTransaction("DEFERRED", () => this.readSessionInTransaction(id));
  }

  updateSessionMetadata(id: string, metadata: JsonObject | undefined): StudioSession | undefined {
    return this.withTransaction("IMMEDIATE", (db) => {
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `UPDATE anvia_studio_sessions
           SET metadata_json = $metadata,
               updated_at = $now
           WHERE id = $id`,
        )
        .run({
          $id: id,
          $metadata: metadata === undefined ? null : JSON.stringify(metadata),
          $now: now,
        });

      if (result.changes === 0) {
        return undefined;
      }

      return this.readSessionInTransaction(id);
    });
  }

  load({ scope }: { scope: MemoryScope }): Promise<Message[]> {
    return Promise.resolve(
      this.withTransaction("DEFERRED", () => this.listSessionMessages(scope.sessionId)),
    );
  }

  append(input: MemoryAppendOptions): Promise<void> {
    this.withTransaction("IMMEDIATE", (db) => {
      const row = db
        .prepare(
          `SELECT id, agent_id, title, metadata_json, created_at, updated_at
           FROM anvia_studio_sessions
           WHERE id = $id`,
        )
        .get({ $id: input.scope.sessionId }) as SessionRow | undefined;

      if (row === undefined) {
        return;
      }

      const updatedAt = new Date().toISOString();
      const nextIndex = this.nextMessageIndex(input.scope.sessionId);

      this.insertMessages(input.scope.sessionId, input.messages, nextIndex, updatedAt);
      const revisionBump = input.messages.length > 0 ? 1 : 0;
      db.prepare(
        `UPDATE anvia_studio_sessions
         SET updated_at = $updatedAt,
             revision = revision + $revisionBump
         WHERE id = $id`,
      ).run({
        $id: input.scope.sessionId,
        $updatedAt: updatedAt,
        $revisionBump: revisionBump,
      });
    });
    return Promise.resolve();
  }

  clear({ scope }: { scope: MemoryScope }): Promise<void> {
    const updatedAt = new Date().toISOString();
    this.withTransaction("IMMEDIATE", (db) => {
      db.prepare(
        `UPDATE anvia_studio_sessions
         SET compaction_state_json = NULL,
             revision = revision + 1,
             updated_at = $updatedAt
         WHERE id = $id`,
      ).run({
        $id: scope.sessionId,
        $updatedAt: updatedAt,
      });
      db.prepare("DELETE FROM anvia_studio_session_messages WHERE session_id = $id").run({
        $id: scope.sessionId,
      });
      db.prepare("DELETE FROM anvia_studio_session_runs WHERE session_id = $id").run({
        $id: scope.sessionId,
      });
    });
    return Promise.resolve();
  }

  recordError(input: MemoryErrorOptions): Promise<void> {
    const runId = studioRunId(input.scope) ?? input.runId;
    this.withTransaction("IMMEDIATE", () => {
      const existing = this.getSessionRun(input.scope.sessionId, runId);
      const existingTranscript =
        existing === undefined
          ? []
          : parseJsonArray<StudioTranscriptEntry>(existing.transcript_json);
      const transcript =
        existingTranscript.length === 0
          ? transcriptFromMessages(input.messages)
          : existingTranscript;
      this.saveSessionRunTranscript({
        id: input.scope.sessionId,
        runId,
        transcript,
        status: "error",
        error: serializeError(input.error),
      });
    });
    return Promise.resolve();
  }

  private replaceCompactionPrefix(
    input: MemoryCompactionReplacePrefixOptions,
  ): Promise<{ status: "committed" | "conflict" }> {
    if (!Number.isSafeInteger(input.messageCount) || input.messageCount < 1) {
      throw new RangeError("messageCount must be a positive integer.");
    }

    const result = this.withTransaction("IMMEDIATE", (db): { status: "committed" | "conflict" } => {
      const session = this.getCompactionSessionRow(input.scope.sessionId);

      if (session === undefined || String(session.revision) !== input.revision) {
        return { status: "conflict" };
      }

      const state = parseStudioCompactionState(session.compaction_state_json);
      const rows = this.listCompactionMessages(input.scope.sessionId, state);
      const physicalPrefixCount = input.messageCount - (state === undefined ? 0 : 1);
      const activeRows = activeStudioCompactionMessages(rows, state);

      if (physicalPrefixCount < 0 || physicalPrefixCount > activeRows.length) {
        return { status: "conflict" };
      }

      const summarizedThroughPosition =
        physicalPrefixCount === 0
          ? state?.summarizedThroughPosition
          : activeRows[physicalPrefixCount - 1]?.position;

      if (summarizedThroughPosition === undefined) {
        return { status: "conflict" };
      }

      const nextState: StoredStudioCompactionState = {
        version: 1,
        generation: (state?.generation ?? 0) + 1,
        summary: input.replacement,
        summarizedThroughPosition,
      };
      const updatedAt = new Date().toISOString();
      db.prepare(
        `UPDATE anvia_studio_sessions
         SET compaction_state_json = $compactionState,
             revision = revision + 1,
             updated_at = $updatedAt
         WHERE id = $id`,
      ).run({
        $id: input.scope.sessionId,
        $compactionState: JSON.stringify(nextState),
        $updatedAt: updatedAt,
      });
      return { status: "committed" };
    });
    return Promise.resolve(result);
  }

  saveSessionRunTranscript(input: StudioSessionRunTranscriptInput): StudioSession | undefined {
    const now = new Date().toISOString();

    return this.withTransaction("IMMEDIATE", (db) => {
      const row = this.getSessionRow(input.id);

      if (row === undefined) {
        return undefined;
      }

      const title = row.title ?? input.title;

      db.prepare(
        `INSERT INTO anvia_studio_session_runs (
          run_id,
          session_id,
          status,
          title,
          transcript_json,
          error_json,
          created_at,
          updated_at
        ) VALUES (
          $runId,
          $sessionId,
          $status,
          $title,
          $transcript,
          $error,
          $now,
          $now
        )
        ON CONFLICT(session_id, run_id) DO UPDATE SET
          status = excluded.status,
          title = COALESCE(anvia_studio_session_runs.title, excluded.title),
          transcript_json = excluded.transcript_json,
          error_json = excluded.error_json,
          updated_at = excluded.updated_at`,
      ).run({
        $runId: input.runId,
        $sessionId: input.id,
        $status: input.status,
        $title: input.title ?? null,
        $transcript: JSON.stringify(renumberTranscript(input.transcript)),
        $error: input.error === undefined ? null : JSON.stringify(input.error),
        $now: now,
      });

      db.prepare(
        `UPDATE anvia_studio_sessions
         SET title = $title,
             updated_at = $updatedAt
         WHERE id = $id`,
      ).run({
        $id: input.id,
        $title: title ?? null,
        $updatedAt: now,
      });

      const updatedRow: SessionRow = {
        ...row,
        title: title ?? null,
        updated_at: now,
      };
      return toSession(
        updatedRow,
        this.listSessionMessages(input.id),
        this.listSessionRunRows(input.id),
      );
    });
  }

  appendSessionLog(input: StudioSessionLogAppendInput): StudioSessionLogEntry {
    const db = this.database();
    const now = new Date().toISOString();

    return this.withTransaction("IMMEDIATE", () => {
      const row = this.getSessionRow(input.sessionId);

      if (row === undefined) {
        throw new Error("Session not found");
      }

      const sequence = this.nextSessionLogSequence(input.sessionId);
      const entry: StudioSessionLogEntry = {
        id: globalThis.crypto.randomUUID(),
        sessionId: input.sessionId,
        sequence,
        timestamp: now,
        level: input.level,
        category: input.category,
        event: input.event,
        message: input.message,
      };

      if (input.runId !== undefined) entry.runId = input.runId;

      if (input.metadata !== undefined) entry.metadata = input.metadata;

      db.prepare(
        `INSERT INTO anvia_studio_session_logs (
          id,
          session_id,
          run_id,
          sequence,
          timestamp,
          level,
          category,
          event,
          message,
          metadata_json
        ) VALUES (
          $id,
          $sessionId,
          $runId,
          $sequence,
          $timestamp,
          $level,
          $category,
          $event,
          $message,
          $metadata
        )`,
      ).run({
        $id: entry.id,
        $sessionId: entry.sessionId,
        $runId: entry.runId ?? null,
        $sequence: entry.sequence,
        $timestamp: entry.timestamp,
        $level: entry.level,
        $category: entry.category,
        $event: entry.event,
        $message: entry.message,
        $metadata: entry.metadata === undefined ? null : JSON.stringify(entry.metadata),
      });

      return entry;
    });
  }

  listSessionLogs(options: StudioSessionLogListOptions): StudioSessionLogEntry[] {
    const db = this.database();
    const afterClause = options.after === undefined ? "" : "AND sequence > $after";
    const rows = db
      .prepare(
        `SELECT id, session_id, run_id, sequence, timestamp, level, category, event, message,
                metadata_json
         FROM anvia_studio_session_logs
         WHERE session_id = $sessionId
         ${afterClause}
         ORDER BY sequence ASC
         LIMIT $limit`,
      )
      .all({
        $sessionId: options.sessionId,
        $after: options.after ?? null,
        $limit: options.limit,
      }) as SessionLogRow[];

    return rows.map(toSessionLog);
  }

  appendPipelineLog(input: StudioPipelineLogAppendInput): StudioPipelineLogEntry {
    const db = this.database();
    const now = new Date().toISOString();

    return this.withTransaction("IMMEDIATE", () => {
      const sequence = this.nextPipelineLogSequence(input.pipelineId);
      const entry: StudioPipelineLogEntry = {
        id: globalThis.crypto.randomUUID(),
        pipelineId: input.pipelineId,
        sequence,
        timestamp: now,
        level: input.level,
        category: input.category,
        event: input.event,
        message: input.message,
      };

      if (input.runId !== undefined) entry.runId = input.runId;

      if (input.metadata !== undefined) entry.metadata = input.metadata;

      db.prepare(
        `INSERT INTO anvia_studio_pipeline_logs (
          id,
          pipeline_id,
          run_id,
          sequence,
          timestamp,
          level,
          category,
          event,
          message,
          metadata_json
        ) VALUES (
          $id,
          $pipelineId,
          $runId,
          $sequence,
          $timestamp,
          $level,
          $category,
          $event,
          $message,
          $metadata
        )`,
      ).run({
        $id: entry.id,
        $pipelineId: entry.pipelineId,
        $runId: entry.runId ?? null,
        $sequence: entry.sequence,
        $timestamp: entry.timestamp,
        $level: entry.level,
        $category: entry.category,
        $event: entry.event,
        $message: entry.message,
        $metadata: entry.metadata === undefined ? null : JSON.stringify(entry.metadata),
      });

      return entry;
    });
  }

  listPipelineLogs(options: StudioPipelineLogListOptions): StudioPipelineLogEntry[] {
    const db = this.database();
    const afterClause = options.after === undefined ? "" : "AND sequence > $after";
    const rows = db
      .prepare(
        `SELECT id, pipeline_id, run_id, sequence, timestamp, level, category, event, message,
                metadata_json
         FROM anvia_studio_pipeline_logs
         WHERE pipeline_id = $pipelineId
         ${afterClause}
         ORDER BY sequence ASC
         LIMIT $limit`,
      )
      .all({
        $pipelineId: options.pipelineId,
        $after: options.after ?? null,
        $limit: options.limit,
      }) as PipelineLogRow[];

    return rows.map(toPipelineLog);
  }

  savePipelineRun(input: StudioPipelineRunSaveInput): StudioPipelineRunRecord {
    const db = this.database();
    db.prepare(
      `INSERT INTO anvia_studio_pipeline_runs (
        run_id,
        pipeline_id,
        status,
        input_json,
        output_json,
        error_json,
        stages_json,
        metadata_json,
        started_at,
        ended_at,
        duration_ms
      ) VALUES (
        $runId,
        $pipelineId,
        $status,
        $input,
        $output,
        $error,
        $stages,
        $metadata,
        $startedAt,
        $endedAt,
        $durationMs
      )
      ON CONFLICT(pipeline_id, run_id) DO UPDATE SET
        status = excluded.status,
        input_json = excluded.input_json,
        output_json = excluded.output_json,
        error_json = excluded.error_json,
        stages_json = excluded.stages_json,
        metadata_json = excluded.metadata_json,
        started_at = excluded.started_at,
        ended_at = excluded.ended_at,
        duration_ms = excluded.duration_ms`,
    ).run({
      $runId: input.runId,
      $pipelineId: input.pipelineId,
      $status: input.status,
      $input: JSON.stringify(input.input),
      $output: input.output === undefined ? null : JSON.stringify(input.output),
      $error: input.error === undefined ? null : JSON.stringify(input.error),
      $stages: input.stages === undefined ? null : JSON.stringify(input.stages),
      $metadata: input.metadata === undefined ? null : JSON.stringify(input.metadata),
      $startedAt: input.startedAt,
      $endedAt: input.endedAt ?? null,
      $durationMs: input.durationMs ?? null,
    });

    const record: StudioPipelineRunRecord = {
      runId: input.runId,
      pipelineId: input.pipelineId,
      status: input.status,
      input: input.input,
      startedAt: input.startedAt,
    };

    if (input.output !== undefined) record.output = input.output;

    if (input.error !== undefined) record.error = input.error;

    if (input.stages !== undefined) record.stages = input.stages;

    if (input.metadata !== undefined) record.metadata = input.metadata;

    if (input.endedAt !== undefined) record.endedAt = input.endedAt;

    if (input.durationMs !== undefined) record.durationMs = input.durationMs;

    return record;
  }

  getPipelineRun(options: {
    pipelineId: string;
    runId: string;
  }): StudioPipelineRunRecord | undefined {
    const db = this.database();
    const row = db
      .prepare(
        `SELECT run_id, pipeline_id, status, input_json, output_json, error_json,
                stages_json, metadata_json, started_at, ended_at, duration_ms
         FROM anvia_studio_pipeline_runs
         WHERE pipeline_id = $pipelineId AND run_id = $runId`,
      )
      .get({
        $pipelineId: options.pipelineId,
        $runId: options.runId,
      }) as PipelineRunRow | undefined;

    return row === undefined ? undefined : toPipelineRun(row);
  }

  listPipelineRuns(options: StudioPipelineRunListOptions): StudioPipelineRunRecord[] {
    const db = this.database();
    const rows = db
      .prepare(
        `SELECT run_id, pipeline_id, status, input_json, output_json, error_json,
                stages_json, metadata_json, started_at, ended_at, duration_ms
         FROM anvia_studio_pipeline_runs
         WHERE pipeline_id = $pipelineId
         ORDER BY started_at DESC
         LIMIT $limit`,
      )
      .all({
        $pipelineId: options.pipelineId,
        $limit: options.limit,
      }) as PipelineRunRow[];

    return rows.map(toPipelineRun);
  }

  deleteSession(id: string): boolean {
    const db = this.database();

    return this.withTransaction("IMMEDIATE", () => {
      db.prepare("DELETE FROM anvia_studio_traces WHERE session_id = $id").run({ $id: id });
      db.prepare("DELETE FROM anvia_studio_session_runs WHERE session_id = $id").run({ $id: id });
      db.prepare("DELETE FROM anvia_studio_session_logs WHERE session_id = $id").run({ $id: id });
      const result = db
        .prepare("DELETE FROM anvia_studio_sessions WHERE id = $id")
        .run({ $id: id }) as {
        changes: number | bigint;
      };
      return Number(result.changes) > 0;
    });
  }

  listTraces(options: StudioTraceListOptions): StudioTraceSummary[] {
    return this.queryTraceRows(options, false).map((row) => toTraceSummary(row));
  }

  listTracesDetail(options: StudioTraceListOptions): StudioTrace[] {
    return this.queryTraceRows(options, true).map(toTrace);
  }

  private queryTraceRows(options: StudioTraceListOptions, includeDetail: boolean): TraceRow[] {
    const db = this.database();
    const filters: string[] = [];
    const values: Record<string, string | number | null> = {
      $limit: options.limit,
    };

    if (options.agentId !== undefined) {
      filters.push(
        "(s.agent_id = $agentId OR json_extract(t.metadata_json, '$.metadata.agentId') = $agentId)",
      );
      values.$agentId = options.agentId;
    }

    if (options.sessionId !== undefined) {
      filters.push("t.session_id = $sessionId");
      values.$sessionId = options.sessionId;
    }

    if (options.status !== undefined) {
      filters.push("t.status = $status");
      values.$status = options.status;
    }

    const whereClause = filters.length === 0 ? "" : `WHERE ${filters.join(" AND ")}`;
    const detailColumns = includeDetail
      ? "t.trace_json, t.input_json, t.observations_json"
      : "NULL AS trace_json, NULL AS input_json, CASE WHEN t.observation_count IS NULL THEN t.observations_json ELSE '[]' END AS observations_json";
    return db
      .prepare(
        `SELECT t.id, t.run_id, t.session_id, t.name, t.status, ${detailColumns},
                t.output, t.error_json, t.usage_json, t.metadata_json,
                t.observation_count, t.context_json, t.started_at, t.ended_at, t.duration_ms
         FROM anvia_studio_traces t
         LEFT JOIN anvia_studio_sessions s ON s.id = t.session_id
         ${whereClause}
         ORDER BY t.started_at DESC
         LIMIT $limit`,
      )
      .all(values) as TraceRow[];
  }

  listSessionTraces(options: StudioSessionTraceListOptions): StudioTraceSummary[] {
    const db = this.database();
    const rows = db
      .prepare(
        `SELECT id, run_id, session_id, name, status, NULL AS trace_json, NULL AS input_json,
                output, error_json, usage_json, metadata_json,
                CASE WHEN observation_count IS NULL THEN observations_json ELSE '[]' END AS observations_json,
                observation_count, context_json, started_at, ended_at, duration_ms
         FROM anvia_studio_traces
         WHERE session_id = $sessionId
         ORDER BY started_at DESC
         LIMIT $limit`,
      )
      .all({
        $sessionId: options.sessionId,
        $limit: options.limit,
      }) as TraceRow[];

    return rows.map((row) => toTraceSummary(row));
  }

  getTrace(id: string): StudioTrace | undefined {
    const db = this.database();
    const row = db
      .prepare(
        `SELECT id, run_id, session_id, name, status, trace_json, input_json, output, error_json,
                usage_json, metadata_json, observations_json, observation_count, context_json,
                started_at, ended_at, duration_ms
         FROM anvia_studio_traces
         WHERE id = $id`,
      )
      .get({ $id: id }) as TraceRow | undefined;

    return row === undefined ? undefined : toTrace(row);
  }

  saveTrace(trace: StudioTrace): StudioTrace {
    const db = this.database();
    const context = trace.context ?? traceContextBreakdown(trace.observations);
    db.prepare(
      `INSERT INTO anvia_studio_traces (
        id,
        run_id,
        session_id,
        name,
        status,
        trace_json,
        input_json,
        output,
        error_json,
        usage_json,
        metadata_json,
        observations_json,
        observation_count,
        context_json,
        started_at,
        ended_at,
        duration_ms
      ) VALUES (
        $id,
        $runId,
        $sessionId,
        $name,
        $status,
        $trace,
        $input,
        $output,
        $error,
        $usage,
        $metadata,
        $observations,
        $observationCount,
        $context,
        $startedAt,
        $endedAt,
        $durationMs
      )
      ON CONFLICT(id) DO UPDATE SET
        run_id = excluded.run_id,
        session_id = excluded.session_id,
        name = excluded.name,
        status = excluded.status,
        trace_json = excluded.trace_json,
        input_json = excluded.input_json,
        output = excluded.output,
        error_json = excluded.error_json,
        usage_json = excluded.usage_json,
        metadata_json = excluded.metadata_json,
        observations_json = excluded.observations_json,
        observation_count = excluded.observation_count,
        context_json = excluded.context_json,
        started_at = excluded.started_at,
        ended_at = excluded.ended_at,
        duration_ms = excluded.duration_ms`,
    ).run({
      $id: trace.id,
      $runId: trace.runId ?? null,
      $sessionId: trace.sessionId,
      $name: trace.name ?? null,
      $status: trace.status,
      $trace: trace.trace === undefined ? null : JSON.stringify(trace.trace),
      $input: trace.input === undefined ? null : JSON.stringify(trace.input),
      $output: trace.output ?? null,
      $error: trace.error === undefined ? null : JSON.stringify(trace.error),
      $usage: trace.usage === undefined ? null : JSON.stringify(trace.usage),
      $metadata: trace.metadata === undefined ? null : JSON.stringify(trace.metadata),
      $observations: JSON.stringify(trace.observations),
      $observationCount: trace.observations.length,
      $context: context === undefined ? null : JSON.stringify(context),
      $startedAt: trace.startedAt,
      $endedAt: trace.endedAt ?? null,
      $durationMs: trace.durationMs ?? null,
    });

    return trace;
  }

  private withTransaction<T>(mode: "DEFERRED" | "IMMEDIATE", fn: (db: DatabaseSyncType) => T): T {
    const db = this.database();

    if (db.isTransaction) {
      return fn(db);
    }

    db.exec(`BEGIN ${mode}`);
    try {
      const result = fn(db);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      if (db.isTransaction) {
        db.exec("ROLLBACK");
      }

      throw error;
    }
  }

  private readSessionInTransaction(id: string): StudioSession | undefined {
    const row = this.getSessionRow(id);
    return row === undefined
      ? undefined
      : toSession(row, this.listSessionMessages(id), this.listSessionRunRows(id));
  }

  private database(): DatabaseSyncType {
    if (this.db !== undefined) {
      return this.db;
    }

    if (this.path !== ":memory:") {
      mkdirSync(dirname(resolve(this.path)), { recursive: true });
    }

    const db = new (loadDatabaseSync())(this.path, {
      allowUnknownNamedParameters: true,
      timeout: 5000,
    });
    try {
      db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
    `);
      db.exec("BEGIN IMMEDIATE");
      guardAgainstLegacySessionSchema(db);
      db.exec(`
      CREATE TABLE IF NOT EXISTS anvia_studio_sessions (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        title TEXT,
        metadata_json TEXT,
        compaction_state_json TEXT,
        revision INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS anvia_studio_sessions_agent_updated_idx
        ON anvia_studio_sessions(agent_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS anvia_studio_session_messages (
        session_id TEXT NOT NULL,
        message_index INTEGER NOT NULL,
        role TEXT NOT NULL,
        message_id TEXT,
        metadata_json TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY(session_id, message_index),
        FOREIGN KEY(session_id) REFERENCES anvia_studio_sessions(id) ON DELETE CASCADE
      ) STRICT;
      CREATE INDEX IF NOT EXISTS anvia_studio_session_messages_session_idx
        ON anvia_studio_session_messages(session_id, message_index ASC);
      CREATE TABLE IF NOT EXISTS anvia_studio_session_message_parts (
        session_id TEXT NOT NULL,
        message_index INTEGER NOT NULL,
        part_index INTEGER NOT NULL,
        type TEXT NOT NULL,
        part_json TEXT NOT NULL,
        PRIMARY KEY(session_id, message_index, part_index),
        FOREIGN KEY(session_id, message_index)
          REFERENCES anvia_studio_session_messages(session_id, message_index)
          ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS anvia_studio_session_runs (
        run_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        status TEXT NOT NULL,
        title TEXT,
        transcript_json TEXT NOT NULL,
        error_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(session_id, run_id),
        FOREIGN KEY(session_id) REFERENCES anvia_studio_sessions(id) ON DELETE CASCADE
      ) STRICT;
      CREATE INDEX IF NOT EXISTS anvia_studio_session_runs_session_created_idx
        ON anvia_studio_session_runs(session_id, created_at ASC);
      CREATE TABLE IF NOT EXISTS anvia_studio_session_logs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        run_id TEXT,
        sequence INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        level TEXT NOT NULL,
        category TEXT NOT NULL,
        event TEXT NOT NULL,
        message TEXT NOT NULL,
        metadata_json TEXT,
        UNIQUE(session_id, sequence),
        FOREIGN KEY(session_id) REFERENCES anvia_studio_sessions(id) ON DELETE CASCADE
      ) STRICT;
      CREATE INDEX IF NOT EXISTS anvia_studio_session_logs_session_sequence_idx
        ON anvia_studio_session_logs(session_id, sequence ASC);
      CREATE TABLE IF NOT EXISTS anvia_studio_pipeline_logs (
        id TEXT PRIMARY KEY,
        pipeline_id TEXT NOT NULL,
        run_id TEXT,
        sequence INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        level TEXT NOT NULL,
        category TEXT NOT NULL,
        event TEXT NOT NULL,
        message TEXT NOT NULL,
        metadata_json TEXT,
        UNIQUE(pipeline_id, sequence)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS anvia_studio_pipeline_logs_pipeline_sequence_idx
        ON anvia_studio_pipeline_logs(pipeline_id, sequence ASC);
      CREATE TABLE IF NOT EXISTS anvia_studio_pipeline_runs (
        run_id TEXT NOT NULL,
        pipeline_id TEXT NOT NULL,
        status TEXT NOT NULL,
        input_json TEXT NOT NULL,
        output_json TEXT,
        error_json TEXT,
        stages_json TEXT,
        metadata_json TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_ms INTEGER,
        PRIMARY KEY(pipeline_id, run_id)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS anvia_studio_pipeline_runs_pipeline_started_idx
        ON anvia_studio_pipeline_runs(pipeline_id, started_at DESC);
      CREATE TABLE IF NOT EXISTS anvia_studio_traces (
        id TEXT PRIMARY KEY,
        run_id TEXT,
        session_id TEXT NOT NULL,
        name TEXT,
        status TEXT NOT NULL,
        trace_json TEXT,
        input_json TEXT,
        output TEXT,
        error_json TEXT,
        usage_json TEXT,
        metadata_json TEXT,
        observations_json TEXT NOT NULL,
        observation_count INTEGER,
        context_json TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_ms INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS anvia_studio_traces_session_started_idx
        ON anvia_studio_traces(session_id, started_at DESC);
    `);
      ensureSessionColumns(db);
      ensureMessageMetadataColumn(db);
      ensureTraceSummaryColumns(db);
      ensureSessionRunsCompositeKey(db);
      ensurePipelineRunsCompositeKey(db);
      db.exec("COMMIT");

      this.db = db;
      return db;
    } catch (error) {
      if (db.isTransaction) {
        db.exec("ROLLBACK");
      }

      db.close();
      throw error;
    }
  }

  private getSessionRow(id: string): SessionRow | undefined {
    return this.database()
      .prepare(
        `SELECT id, agent_id, title, metadata_json, created_at, updated_at
         FROM anvia_studio_sessions
         WHERE id = $id`,
      )
      .get({ $id: id }) as SessionRow | undefined;
  }

  private getCompactionSessionRow(id: string): CompactionSessionRow | undefined {
    return this.database()
      .prepare(
        `SELECT id, compaction_state_json, revision
         FROM anvia_studio_sessions
         WHERE id = $id`,
      )
      .get({ $id: id }) as CompactionSessionRow | undefined;
  }

  private getSessionRun(sessionId: string, runId: string): SessionRunRow | undefined {
    return this.database()
      .prepare(
        `SELECT run_id, session_id, status, title, transcript_json, error_json, created_at, updated_at
         FROM anvia_studio_session_runs
         WHERE session_id = $sessionId AND run_id = $runId`,
      )
      .get({ $sessionId: sessionId, $runId: runId }) as SessionRunRow | undefined;
  }

  private listSessionRunRows(sessionId: string): SessionRunRow[] {
    return this.database()
      .prepare(
        `SELECT run_id, session_id, status, title, transcript_json, error_json, created_at, updated_at
         FROM anvia_studio_session_runs
         WHERE session_id = $sessionId
         ORDER BY created_at ASC`,
      )
      .all({ $sessionId: sessionId }) as SessionRunRow[];
  }

  private nextSessionLogSequence(sessionId: string): number {
    const row = this.database()
      .prepare(
        `SELECT COALESCE(MAX(sequence) + 1, 0) AS next_sequence
         FROM anvia_studio_session_logs
         WHERE session_id = $sessionId`,
      )
      .get({ $sessionId: sessionId }) as { next_sequence: number };
    return row.next_sequence;
  }

  private nextPipelineLogSequence(pipelineId: string): number {
    const row = this.database()
      .prepare(
        `SELECT COALESCE(MAX(sequence) + 1, 0) AS next_sequence
         FROM anvia_studio_pipeline_logs
         WHERE pipeline_id = $pipelineId`,
      )
      .get({ $pipelineId: pipelineId }) as { next_sequence: number };
    return row.next_sequence;
  }

  private listSessionMessages(sessionId: string): Message[] {
    return this.listSessionMessageEntries(sessionId).map((entry) => entry.message);
  }

  private listCompactionMessages(
    sessionId: string,
    state: StoredStudioCompactionState | undefined,
  ): StudioCompactionMessageRow[] {
    return this.listSessionMessageEntries(sessionId, state?.summarizedThroughPosition);
  }

  private listSessionMessageEntries(
    sessionId: string,
    minimumIndex?: number,
  ): StudioCompactionMessageRow[] {
    const db = this.database();
    const boundaryClause = minimumIndex === undefined ? "" : "AND message_index >= $minimumIndex";
    const parameters =
      minimumIndex === undefined
        ? { $sessionId: sessionId }
        : { $sessionId: sessionId, $minimumIndex: minimumIndex };
    const messageRows = db
      .prepare(
        `SELECT session_id, message_index, role, message_id, metadata_json, created_at
         FROM anvia_studio_session_messages
         WHERE session_id = $sessionId
           ${boundaryClause}
         ORDER BY message_index ASC`,
      )
      .all(parameters) as MessageRow[];

    if (messageRows.length === 0) {
      return [];
    }

    const partRows = db
      .prepare(
        `SELECT session_id, message_index, part_index, type, part_json
         FROM anvia_studio_session_message_parts
         WHERE session_id = $sessionId
           ${boundaryClause}
         ORDER BY message_index ASC, part_index ASC`,
      )
      .all(parameters) as MessagePartRow[];
    const partsByMessage = new Map<number, MessagePartRow[]>();
    for (const partRow of partRows) {
      const parts = partsByMessage.get(partRow.message_index) ?? [];
      parts.push(partRow);
      partsByMessage.set(partRow.message_index, parts);
    }

    return messageRows.map((row) => ({
      position: row.message_index,
      message: messageFromRows(row, partsByMessage.get(row.message_index) ?? []),
    }));
  }

  private nextMessageIndex(sessionId: string): number {
    const row = this.database()
      .prepare(
        `SELECT COALESCE(MAX(message_index) + 1, 0) AS next_index
         FROM anvia_studio_session_messages
         WHERE session_id = $sessionId`,
      )
      .get({ $sessionId: sessionId }) as { next_index: number };
    return row.next_index;
  }

  private insertMessages(
    sessionId: string,
    messages: Message[],
    startIndex: number,
    createdAt: string,
  ): void {
    const db = this.database();
    const insertMessage = db.prepare(
      `INSERT INTO anvia_studio_session_messages (
        session_id,
        message_index,
        role,
        message_id,
        metadata_json,
        created_at
      ) VALUES ($sessionId, $messageIndex, $role, $messageId, $metadata, $createdAt)`,
    );
    const insertPart = db.prepare(
      `INSERT INTO anvia_studio_session_message_parts (
        session_id,
        message_index,
        part_index,
        type,
        part_json
      ) VALUES ($sessionId, $messageIndex, $partIndex, $type, $partJson)`,
    );

    messages.forEach((message, messageOffset) => {
      const messageIndex = startIndex + messageOffset;

      if (message.metadata !== undefined && !isJsonObject(message.metadata)) {
        throw new TypeError("Studio message metadata must be a strict JSON value.");
      }

      insertMessage.run({
        $sessionId: sessionId,
        $messageIndex: messageIndex,
        $role: message.role,
        $messageId: message.role === "assistant" ? (message.id ?? null) : null,
        $metadata: message.metadata === undefined ? null : JSON.stringify(message.metadata),
        $createdAt: createdAt,
      });

      messageParts(message).forEach((part, partIndex) => {
        insertPart.run({
          $sessionId: sessionId,
          $messageIndex: messageIndex,
          $partIndex: partIndex,
          $type: part.type,
          $partJson: JSON.stringify(part.value),
        });
      });
    });
  }
}

function toSession(
  row: SessionRow,
  messages: Message[],
  runRows: SessionRunRow[] = [],
): StudioSession {
  const summary = toSessionSummary({ ...row, message_count: messages.length });
  const runTranscript = runRows.flatMap((runRow) =>
    parseJsonArray<StudioTranscriptEntry>(runRow.transcript_json),
  );
  return {
    ...summary,
    messages,
    transcript: renumberTranscript(runTranscript),
  };
}

function toSessionSummary(row: SessionSummaryRow): StudioSessionSummary {
  const metadata = parseJsonValue<JsonObject>(row.metadata_json);
  const summary: StudioSessionSummary = {
    id: row.id,
    agentId: row.agent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: row.message_count,
  };

  if (row.title !== null) summary.title = row.title;

  if (metadata !== undefined) summary.metadata = metadata;

  return summary;
}

function toSessionLog(row: SessionLogRow): StudioSessionLogEntry {
  const metadata = parseJsonValue<JsonObject>(row.metadata_json);
  const entry: StudioSessionLogEntry = {
    id: row.id,
    sessionId: row.session_id,
    sequence: row.sequence,
    timestamp: row.timestamp,
    level: row.level,
    category: row.category,
    event: row.event,
    message: row.message,
  };

  if (row.run_id !== null) entry.runId = row.run_id;

  if (metadata !== undefined) entry.metadata = metadata;

  return entry;
}

function toPipelineLog(row: PipelineLogRow): StudioPipelineLogEntry {
  const metadata = parseJsonValue<JsonObject>(row.metadata_json);
  const entry: StudioPipelineLogEntry = {
    id: row.id,
    pipelineId: row.pipeline_id,
    sequence: row.sequence,
    timestamp: row.timestamp,
    level: row.level,
    category: row.category,
    event: row.event,
    message: row.message,
  };

  if (row.run_id !== null) entry.runId = row.run_id;

  if (metadata !== undefined) entry.metadata = metadata;

  return entry;
}

function toPipelineRun(row: PipelineRunRow): StudioPipelineRunRecord {
  const output = parseJsonValue<JsonValue>(row.output_json);
  const error = parseJsonValue<JsonValue>(row.error_json);
  const stages = parseJsonValue<StudioPipelineStageRunRecord[]>(row.stages_json);
  const metadata = parseJsonValue<JsonObject>(row.metadata_json);
  const record: StudioPipelineRunRecord = {
    runId: row.run_id,
    pipelineId: row.pipeline_id,
    status: row.status,
    input: JSON.parse(row.input_json) as JsonValue,
    startedAt: row.started_at,
  };

  if (output !== undefined) record.output = output;

  if (error !== undefined) record.error = error;

  if (stages !== undefined) record.stages = stages;

  if (metadata !== undefined) record.metadata = metadata;

  if (row.ended_at !== null) record.endedAt = row.ended_at;

  if (row.duration_ms !== null) record.durationMs = row.duration_ms;

  return record;
}

function messageParts(message: Message): StoredMessagePart[] {
  if (message.role === "system") {
    return [{ type: "text", value: { type: "text", text: message.content } }];
  }

  if (typeof message.content === "string") {
    return [{ type: "text", value: { type: "text", text: message.content } }];
  }

  return message.content.map((content) => ({
    type: content.type,
    value: content,
  }));
}

function messageFromRows(row: MessageRow, partRows: MessagePartRow[]): Message {
  const parts = partRows.map((partRow) => JSON.parse(partRow.part_json) as unknown);
  const metadata = parseJsonValue<JsonObject>(row.metadata_json);

  if (
    metadata !== undefined &&
    (!isJsonValue(metadata) ||
      typeof metadata !== "object" ||
      metadata === null ||
      Array.isArray(metadata))
  ) {
    throw new TypeError("Stored Studio message metadata is not a strict JSON object.");
  }

  if (row.role === "system") {
    let message: Extract<Message, { role: "system" }> = {
      role: "system",
      content: systemContentFromParts(parts),
    };

    if (metadata !== undefined) message = { ...message, metadata };

    return message;
  }

  if (row.role === "user") {
    let message: Extract<Message, { role: "user" }> = {
      role: "user",
      content: parts as Extract<Message, { role: "user" }>["content"],
    };

    if (metadata !== undefined) message = { ...message, metadata };

    return message;
  }

  if (row.role === "assistant") {
    let message: Extract<Message, { role: "assistant" }> = {
      role: "assistant",
      content: parts as Extract<Message, { role: "assistant" }>["content"],
    };

    if (row.message_id !== null) message = { ...message, id: row.message_id };

    if (metadata !== undefined) message = { ...message, metadata };

    return message;
  }

  if (row.role === "tool") {
    let message: Extract<Message, { role: "tool" }> = {
      role: "tool",
      content: parts as Extract<Message, { role: "tool" }>["content"],
    };

    if (metadata !== undefined) message = { ...message, metadata };

    return message;
  }

  throw new Error(`Unsupported stored message role: ${row.role}`);
}

function systemContentFromParts(parts: unknown[]): string {
  const first = parts[0];

  if (
    typeof first === "object" &&
    first !== null &&
    "type" in first &&
    first.type === "text" &&
    "text" in first &&
    typeof first.text === "string"
  ) {
    return first.text;
  }

  return "";
}

function guardAgainstLegacySessionSchema(db: DatabaseSyncType): void {
  const columns = db.prepare("PRAGMA table_info('anvia_studio_sessions')").all() as TableInfoRow[];

  if (columns.some((column) => column.name === "messages_json")) {
    throw new Error(
      "Existing Studio SQLite DB uses the legacy messages_json schema. Delete or recreate the Studio SQLite DB to use normalized session messages.",
    );
  }
}

function ensureMessageMetadataColumn(db: DatabaseSyncType): void {
  const columns = db
    .prepare("PRAGMA table_info('anvia_studio_session_messages')")
    .all() as TableInfoRow[];

  if (!columns.some((column) => column.name === "metadata_json")) {
    db.exec("ALTER TABLE anvia_studio_session_messages ADD COLUMN metadata_json TEXT");
  }
}

function ensureSessionColumns(db: DatabaseSyncType): void {
  const columns = db.prepare("PRAGMA table_info('anvia_studio_sessions')").all() as TableInfoRow[];

  if (!columns.some((column) => column.name === "compaction_state_json")) {
    db.exec("ALTER TABLE anvia_studio_sessions ADD COLUMN compaction_state_json TEXT");
  }

  if (!columns.some((column) => column.name === "revision")) {
    db.exec("ALTER TABLE anvia_studio_sessions ADD COLUMN revision INTEGER NOT NULL DEFAULT 0");
  }
}

function ensureTraceSummaryColumns(db: DatabaseSyncType): void {
  const columns = db.prepare("PRAGMA table_info('anvia_studio_traces')").all() as TableInfoRow[];

  if (!columns.some((column) => column.name === "run_id")) {
    db.exec("ALTER TABLE anvia_studio_traces ADD COLUMN run_id TEXT");
  }

  if (!columns.some((column) => column.name === "observation_count")) {
    db.exec("ALTER TABLE anvia_studio_traces ADD COLUMN observation_count INTEGER");
  }

  if (!columns.some((column) => column.name === "context_json")) {
    db.exec("ALTER TABLE anvia_studio_traces ADD COLUMN context_json TEXT");
  }
}

function ensureSessionRunsCompositeKey(db: DatabaseSyncType): void {
  const columns = db
    .prepare("PRAGMA table_info('anvia_studio_session_runs')")
    .all() as TableInfoRow[];
  const pkColumns = columns.filter((column) => (column.pk ?? 0) > 0);

  if (pkColumns.length >= 2) {
    return;
  }

  const titleExpr = columns.some((column) => column.name === "title") ? "title" : "NULL";
  const errorExpr = columns.some((column) => column.name === "error_json") ? "error_json" : "NULL";

  db.exec(`
    CREATE TABLE anvia_studio_session_runs_new (
      run_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      status TEXT NOT NULL,
      title TEXT,
      transcript_json TEXT NOT NULL,
      error_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(session_id, run_id),
      FOREIGN KEY(session_id) REFERENCES anvia_studio_sessions(id) ON DELETE CASCADE
    ) STRICT;
    INSERT INTO anvia_studio_session_runs_new (
      run_id, session_id, status, title, transcript_json, error_json, created_at, updated_at
    )
    SELECT run_id, session_id, status, ${titleExpr}, transcript_json, ${errorExpr}, created_at, updated_at
    FROM anvia_studio_session_runs;
    DROP TABLE anvia_studio_session_runs;
    ALTER TABLE anvia_studio_session_runs_new RENAME TO anvia_studio_session_runs;
    CREATE INDEX IF NOT EXISTS anvia_studio_session_runs_session_created_idx
      ON anvia_studio_session_runs(session_id, created_at ASC);
  `);
}

function ensurePipelineRunsCompositeKey(db: DatabaseSyncType): void {
  const columns = db
    .prepare("PRAGMA table_info('anvia_studio_pipeline_runs')")
    .all() as TableInfoRow[];
  const pkColumns = columns.filter((column) => (column.pk ?? 0) > 0);

  if (pkColumns.length >= 2) {
    if (!columns.some((column) => column.name === "stages_json")) {
      db.exec("ALTER TABLE anvia_studio_pipeline_runs ADD COLUMN stages_json TEXT;");
    }

    return;
  }

  db.exec(`
    CREATE TABLE anvia_studio_pipeline_runs_new (
      run_id TEXT NOT NULL,
      pipeline_id TEXT NOT NULL,
      status TEXT NOT NULL,
      input_json TEXT NOT NULL,
      output_json TEXT,
      error_json TEXT,
      stages_json TEXT,
      metadata_json TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_ms INTEGER,
      PRIMARY KEY(pipeline_id, run_id)
    ) STRICT;
    INSERT INTO anvia_studio_pipeline_runs_new (
      run_id, pipeline_id, status, input_json, output_json, error_json, metadata_json, started_at, ended_at, duration_ms
    )
    SELECT run_id, pipeline_id, status, input_json, output_json, error_json, metadata_json, started_at, ended_at, duration_ms
    FROM anvia_studio_pipeline_runs;
    DROP TABLE anvia_studio_pipeline_runs;
    ALTER TABLE anvia_studio_pipeline_runs_new RENAME TO anvia_studio_pipeline_runs;
    CREATE INDEX IF NOT EXISTS anvia_studio_pipeline_runs_pipeline_started_idx
      ON anvia_studio_pipeline_runs(pipeline_id, started_at DESC);
  `);
}

type BunStatement = {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  iterate(...params: unknown[]): IterableIterator<unknown>;
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
};

type BunDatabase = {
  readonly inTransaction: boolean;
  exec(sql: string): unknown;
  prepare(sql: string): BunStatement;
  close(): void;
};

type BunDatabaseConstructor = new (
  path: string,
  options?: { readonly?: boolean; strict?: boolean },
) => BunDatabase;

function createBunDatabaseSyncAdapter(
  BunDatabaseCtor: BunDatabaseConstructor,
): DatabaseSyncConstructor {
  class BunDatabaseSyncAdapter {
    private readonly db: BunDatabase;

    constructor(
      path: string,
      options?: {
        allowUnknownNamedParameters?: boolean;
        readOnly?: boolean;
        timeout?: number;
      },
    ) {
      const bunOptions: { readonly?: boolean; strict?: boolean } = {};

      if (options?.readOnly === true) {
        bunOptions.readonly = true;
      }

      if (options?.allowUnknownNamedParameters === true) {
        bunOptions.strict = false;
      }

      this.db =
        Object.keys(bunOptions).length > 0
          ? new BunDatabaseCtor(path, bunOptions)
          : new BunDatabaseCtor(path);

      if (
        typeof options?.timeout === "number" &&
        Number.isFinite(options.timeout) &&
        options.timeout >= 0
      ) {
        this.db.exec(`PRAGMA busy_timeout = ${Math.trunc(options.timeout)}`);
      }
    }

    get isTransaction(): boolean {
      return this.db.inTransaction;
    }

    exec(sql: string): void {
      this.db.exec(sql);
    }

    prepare(sql: string) {
      const statement = this.db.prepare(sql);
      return {
        all: (...params: unknown[]) => statement.all(...params),
        get: (...params: unknown[]) => {
          const row = statement.get(...params);
          return row === null ? undefined : row;
        },
        iterate: (...params: unknown[]) => statement.iterate(...params),
        run: (...params: unknown[]) => statement.run(...params),
      };
    }

    close(): void {
      this.db.close();
    }
  }

  return BunDatabaseSyncAdapter as unknown as DatabaseSyncConstructor;
}

function loadDatabaseSync(): DatabaseSyncConstructor {
  if (DatabaseSync !== undefined) {
    return DatabaseSync;
  }

  const require = createRequire(import.meta.url);

  if (process.versions.bun !== undefined) {
    try {
      const bunSqlite = require("bun:sqlite") as { Database: BunDatabaseConstructor };
      DatabaseSync = createBunDatabaseSyncAdapter(bunSqlite.Database);
      return DatabaseSync;
    } catch {
      DatabaseSync = undefined;
    }
  }

  try {
    ({ DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite"));
    return DatabaseSync;
  } catch (error) {
    throw new Error(
      "The default Studio SQLite store requires Node.js (node:sqlite) or Bun (bun:sqlite). Provide custom Studio stores or disable persisted stores when running Studio in a runtime without SQLite support.",
      { cause: error },
    );
  }
}

function toTrace(row: TraceRow): StudioTrace {
  const observations = parseJsonArray<StudioTrace["observations"][number]>(row.observations_json);
  const trace = parseJsonValue<StudioTrace["trace"]>(row.trace_json);
  const input = parseJsonValue<StudioTrace["input"]>(row.input_json);
  const result: StudioTrace = {
    ...toTraceSummary(row, observations),
    observations,
  };

  if (trace !== undefined) result.trace = trace;

  if (input !== undefined) result.input = input;

  return result;
}

function toTraceSummary(
  row: TraceRow,
  parsedObservations?: StudioTrace["observations"],
): StudioTraceSummary {
  const error = parseJsonValue<StudioTraceSummary["error"]>(row.error_json);
  const usage = parseJsonValue<StudioTraceSummary["usage"]>(row.usage_json);
  const metadata = parseJsonValue<JsonObject>(row.metadata_json);
  const observations =
    parsedObservations ??
    (row.observation_count === null
      ? parseJsonArray<StudioTrace["observations"][number]>(row.observations_json)
      : undefined);
  const observationCount = row.observation_count ?? observations?.length ?? 0;
  const summary: StudioTraceSummary = {
    id: row.id,
    sessionId: row.session_id,
    status: row.status,
    startedAt: row.started_at,
    observationCount,
  };

  if (row.name !== null) summary.name = row.name;

  if (row.ended_at !== null) summary.endedAt = row.ended_at;

  if (row.duration_ms !== null) summary.durationMs = row.duration_ms;

  if (row.output !== null) summary.output = row.output;

  if (error !== undefined) summary.error = error;

  if (usage !== undefined) summary.usage = usage;

  let context: StudioTraceSummary["context"];

  if (row.context_json !== null) {
    context = parseJsonValue<NonNullable<StudioTraceSummary["context"]>>(row.context_json);
  } else if (observations !== undefined) {
    context = traceContextBreakdown(observations);
  }

  if (context !== undefined) summary.context = context;

  if (metadata !== undefined) summary.metadata = metadata;

  const runId = row.run_id ?? (typeof metadata?.runId === "string" ? metadata.runId : undefined);

  if (runId !== undefined) summary.runId = runId;

  return summary;
}

function parseJsonArray<T>(value: string): T[] {
  const parsed: unknown = JSON.parse(value);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

function parseJsonValue<T>(value: string | null): T | undefined {
  if (value === null) {
    return undefined;
  }

  return JSON.parse(value) as T;
}

function studioRunId(scope: MemoryScope): string | undefined {
  const value = scope.metadata?.studioRunId;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

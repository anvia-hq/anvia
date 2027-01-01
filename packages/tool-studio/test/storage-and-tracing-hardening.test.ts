import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { MemoryCompactionMessage } from "@anvia/core/memory";
import type { AgentToolStartArgs } from "@anvia/core/observability";
import { describe, expect, it } from "vitest";
import { AssistantContent, Message, Usage } from "../../core/test/helpers/imports";
import { createInMemoryStudioStore } from "../src/index";
import { createSqliteSessionStore } from "../src/storage/sqlite-store";
import { StudioTraceObserver } from "../src/traces/trace-observer";

describe("Studio storage and tracing hardening", () => {
  it("prevents SQLite compaction ABA commits across clear and identical re-append", async () => {
    const store = createSqliteSessionStore({ path: ":memory:" });
    try {
      store.createSession({ id: "s1", agentId: "agent-a" });
      const opening = [Message.user("hello"), Message.assistant("world")];
      await store.append({ scope: { sessionId: "s1" }, runId: "r1", turn: 1, messages: opening });

      const snapshot = await store.compaction!.snapshot({ scope: { sessionId: "s1" } });
      await store.clear({ scope: { sessionId: "s1" } });
      await store.append({ scope: { sessionId: "s1" }, runId: "r2", turn: 1, messages: opening });

      const replacement = Message.system("summary", {
        metadata: {
          anvia: {
            memoryCompaction: { version: 1, compactedMessageCount: 2 },
          },
        },
      }) as MemoryCompactionMessage;

      const result = await store.compaction!.replacePrefix({
        scope: { sessionId: "s1" },
        revision: snapshot.revision,
        messageCount: 2,
        replacement,
        runId: "compaction-1",
      });
      expect(result).toEqual({ status: "conflict" });
    } finally {
      store.close();
    }
  });

  it("maintains store parity between memory and SQLite stores", async () => {
    const stores = [
      createInMemoryStudioStore(),
      createSqliteSessionStore({ path: ":memory:" }),
    ] as const;

    try {
      for (const store of stores) {
        store.createSession({ id: "s1", agentId: "agent-a" });
        store.createSession({ id: "s2", agentId: "agent-b" });

        const saved1 = await store.saveSessionRunTranscript({
          id: "s1",
          runId: "shared-run-id",
          title: "First Title",
          transcript: [{ entryId: 0, kind: "message", role: "user", text: "from s1" }],
          status: "running",
        });
        expect(saved1?.title).toBe("First Title");

        await store.saveSessionRunTranscript({
          id: "s2",
          runId: "shared-run-id",
          title: "Second Title",
          transcript: [{ entryId: 0, kind: "message", role: "user", text: "from s2" }],
          status: "success",
        });

        await store.recordError?.({
          scope: { sessionId: "s1", metadata: { studioRunId: "shared-run-id" } },
          runId: "shared-run-id",
          messages: [Message.user("fallback")],
          error: { code: "rate_limit", status: 429 },
        });

        const reloaded1 = await store.getSession("s1");
        const reloaded2 = await store.getSession("s2");
        expect(reloaded1?.title).toBe("First Title");
        expect(reloaded1?.transcript).toMatchObject([
          { kind: "message", role: "user", text: "from s1" },
        ]);
        expect(reloaded2?.transcript).toMatchObject([
          { kind: "message", role: "user", text: "from s2" },
        ]);

        expect(() =>
          store.appendSessionLog?.({
            sessionId: "missing-session",
            level: "info",
            category: "run",
            event: "run.started",
            message: "nope",
          }),
        ).toThrow("Session not found");

        await store.saveTrace({
          id: "t1",
          runId: "top-run-1",
          sessionId: "s1",
          status: "success",
          startedAt: new Date().toISOString(),
          observations: [],
          observationCount: 0,
          context: { estimatedTokens: 12, segments: [] },
        });

        const byAgent = await store.listTraces?.({ agentId: "agent-a", limit: 10 });
        expect(byAgent).toHaveLength(1);
        expect(byAgent?.[0]?.runId).toBe("top-run-1");
        expect(byAgent?.[0]?.context?.estimatedTokens).toBe(12);

        await store.savePipelineRun({
          pipelineId: "pipe-a",
          runId: "same-id",
          status: "success",
          input: "a",
          startedAt: new Date().toISOString(),
        });
        await store.savePipelineRun({
          pipelineId: "pipe-b",
          runId: "same-id",
          status: "error",
          input: "b",
          startedAt: new Date().toISOString(),
        });
        expect(
          (await store.getPipelineRun({ pipelineId: "pipe-a", runId: "same-id" }))?.status,
        ).toBe("success");
        expect(
          (await store.getPipelineRun({ pipelineId: "pipe-b", runId: "same-id" }))?.status,
        ).toBe("error");
      }
    } finally {
      stores[1].close();
    }
  });

  it("retains nested child-agent observations when a tool suspends", async () => {
    const store = createInMemoryStudioStore();
    const observer = new StudioTraceObserver({ store });
    const runObserver = observer.startRun({
      runId: "run-1",
      instructions: "delegate",
      prompt: Message.user("go"),
      history: [],
      maxTurns: 2,
      trace: { sessionId: "session-1" },
    });
    const toolArgs: AgentToolStartArgs = {
      turn: 1,
      toolCall: AssistantContent.toolCall("tc-1", "delegate_child", {}),
      toolName: "delegate_child",
      toolCallId: "tc-1",
      internalCallId: "ic-1",
      args: "{}",
    };
    const toolObserver = await runObserver.startTool?.(toolArgs);
    await toolObserver?.streamEvent?.({
      ...toolArgs,
      event: {
        agentId: "child",
        agentName: "Child",
        event: {
          type: "tool_call",
          toolCall: AssistantContent.toolCall("child-tc-1", "child_lookup", { q: "x" }),
        },
      },
    });
    await toolObserver?.streamEvent?.({
      ...toolArgs,
      event: {
        agentId: "child",
        agentName: "Child",
        event: {
          type: "tool_result",
          toolName: "child_lookup",
          toolCallId: "child-tc-1",
          result: "found",
        },
      },
    });
    const interaction = {
      id: "int-1",
      type: "tool-approval" as const,
      toolName: "delegate_child",
      toolCallId: "tc-1",
      internalCallId: "ic-1",
      input: {},
    };
    await toolObserver?.suspend?.({ ...toolArgs, interaction });
    await runObserver.end?.({
      runId: "run-1",
      status: "suspended",
      text: "",
      interaction,
      usage: Usage.empty(),
      messages: [],
    });

    const traces = await store.listTracesDetail?.({ limit: 10 });
    expect(traces).toHaveLength(1);
    const observations = traces?.[0]?.observations ?? [];
    expect(
      observations.some((obs) => obs.name === "delegate_child" && obs.status === "suspended"),
    ).toBe(true);
    expect(observations.some((obs) => obs.name === "Child.child_lookup")).toBe(true);
  });

  it("migrates legacy SQLite schemas to composite keys, compaction revisions, and trace summary columns", async () => {
    const dir = mkdtempSync(join(tmpdir(), "anvia-studio-legacy-sqlite-"));
    const dbPath = join(dir, "studio.sqlite");

    try {
      const legacy = new DatabaseSync(dbPath);
      try {
        legacy.exec(`
          PRAGMA synchronous = OFF;
          CREATE TABLE anvia_studio_sessions (
            id TEXT PRIMARY KEY,
            agent_id TEXT NOT NULL,
            title TEXT,
            metadata_json TEXT,
            compaction_state_json TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE anvia_studio_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            run_id TEXT,
            turn INTEGER,
            sequence INTEGER NOT NULL,
            message_json TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE TABLE anvia_studio_session_runs (
            run_id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            status TEXT NOT NULL,
            title TEXT,
            transcript_json TEXT NOT NULL,
            error_json TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE anvia_studio_pipeline_runs (
            run_id TEXT PRIMARY KEY,
            pipeline_id TEXT NOT NULL,
            status TEXT NOT NULL,
            input_json TEXT NOT NULL,
            output_json TEXT,
            error_json TEXT,
            metadata_json TEXT,
            started_at TEXT NOT NULL,
            ended_at TEXT,
            duration_ms INTEGER
          );
          CREATE TABLE anvia_studio_traces (
            id TEXT PRIMARY KEY,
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
            started_at TEXT NOT NULL,
            ended_at TEXT,
            duration_ms INTEGER
          );
        `);

        const now = "2026-06-20T12:00:00.000Z";
        legacy
          .prepare(
            `INSERT INTO anvia_studio_sessions (id, agent_id, title, created_at, updated_at)
             VALUES ('s1', 'agent-a', 'Legacy Chat', $now, $now)`,
          )
          .run({ $now: now });
        legacy
          .prepare(
            `INSERT INTO anvia_studio_session_runs (run_id, session_id, status, title, transcript_json, error_json, created_at, updated_at)
             VALUES ('shared-run', 's1', 'success', 'Legacy Run', '[{"entryId":0,"kind":"message","role":"user","text":"hi"}]', NULL, $now, $now)`,
          )
          .run({ $now: now });
        legacy
          .prepare(
            `INSERT INTO anvia_studio_pipeline_runs (run_id, pipeline_id, status, input_json, started_at)
             VALUES ('pipe-run', 'pipe-a', 'success', '"a"', $now)`,
          )
          .run({ $now: now });
        legacy
          .prepare(
            `INSERT INTO anvia_studio_traces (id, session_id, name, status, metadata_json, observations_json, started_at)
             VALUES ('legacy-trace', 's1', 'legacy.run', 'success', $metadata, $observations, $now)`,
          )
          .run({
            $metadata: JSON.stringify({ runId: "legacy-run-1" }),
            $observations: JSON.stringify([
              {
                id: "obs-1",
                kind: "generation",
                name: "model.generate",
                status: "success",
                turn: 1,
                startedAt: now,
                metadata: {
                  context: {
                    estimatedTokens: 42,
                    segments: [],
                  },
                },
              },
            ]),
            $now: now,
          });
      } finally {
        legacy.close();
      }

      const migrated = createSqliteSessionStore({ path: dbPath });
      try {
        const s1 = await migrated.getSession("s1");
        expect(s1?.title).toBe("Legacy Chat");
        expect(s1?.transcript).toMatchObject([{ kind: "message", role: "user", text: "hi" }]);

        await migrated.createSession({ id: "s2", agentId: "agent-b" });
        await migrated.saveSessionRunTranscript({
          id: "s2",
          runId: "shared-run",
          transcript: [{ entryId: 0, kind: "message", role: "user", text: "from s2" }],
          status: "success",
        });
        expect((await migrated.getSession("s1"))?.transcript).toMatchObject([{ text: "hi" }]);
        expect((await migrated.getSession("s2"))?.transcript).toMatchObject([{ text: "from s2" }]);

        await migrated.savePipelineRun({
          pipelineId: "pipe-b",
          runId: "pipe-run",
          status: "error",
          input: "b",
          startedAt: "2026-06-20T12:01:00.000Z",
        });
        expect(
          (await migrated.getPipelineRun({ pipelineId: "pipe-a", runId: "pipe-run" }))?.status,
        ).toBe("success");
        expect(
          (await migrated.getPipelineRun({ pipelineId: "pipe-b", runId: "pipe-run" }))?.status,
        ).toBe("error");

        const before = await migrated.compaction!.snapshot({ scope: { sessionId: "s1" } });
        await migrated.append({
          scope: { sessionId: "s1" },
          runId: "r-new",
          turn: 1,
          messages: [Message.user("after migration")],
        });
        const after = await migrated.compaction!.snapshot({ scope: { sessionId: "s1" } });
        expect(after.revision).not.toBe(before.revision);

        const traces = await migrated.listTraces?.({ limit: 10 });
        expect(traces).toHaveLength(1);
        expect(traces?.[0]?.observationCount).toBe(1);
        expect(traces?.[0]?.runId).toBe("legacy-run-1");
        expect(traces?.[0]?.context?.estimatedTokens).toBe(42);
      } finally {
        migrated.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

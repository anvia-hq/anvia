import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { Agent, type CompletionModel } from "@anvia/core";
import { DurableObserver, DurableRuntime } from "@anvia/durable";
import { backupSqlite, restoreSqlite } from "@anvia/durable/maintenance";
import { SqliteDurableStore } from "@anvia/durable/sqlite";
import { createSqliteRsiStore } from "@anvia/rsi/sqlite";
import { createSqliteSessionStore } from "@anvia/studio";

const tempDirectories: string[] = [];
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop()!;
    try {
      await cleanup();
    } catch {
      continue;
    }
  }

  await Promise.all(
    tempDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

function createStubModel(reply: string): CompletionModel {
  return {
    provider: "test",
    modelId: "bun-sqlite-model",
    capabilities: {
      streaming: false,
      tools: false,
      toolChoice: false,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    async completion() {
      return {
        choice: [{ type: "text", text: reply }],
        usage: {
          inputTokens: 4,
          outputTokens: 2,
          totalTokens: 6,
          cachedInputTokens: 0,
          cacheCreationInputTokens: 0,
        },
        rawResponse: {},
      };
    },
  };
}

describe("SQLite-backed packages under Bun (bun:sqlite)", () => {
  it("runs @anvia/durable SqliteDurableStore, readOnly guards, backupSqlite, and restoreSqlite", async () => {
    const root = await mkdtemp(join(tmpdir(), "anvia-bun-durable-"));
    tempDirectories.push(root);
    const missingPath = join(root, "missing.sqlite");
    const dbPath = join(root, "durable.sqlite");
    const backupPath = join(root, "durable-backup.sqlite");
    const restoredPath = join(root, "durable-restored.sqlite");

    expect(() => new SqliteDurableStore(missingPath, { readOnly: true })).toThrow();
    expect(existsSync(missingPath)).toBe(false);

    const agent = new Agent({ id: "bun-durable-agent", model: createStubModel("durable-ok") });
    const runtime = await DurableRuntime.open({
      store: new SqliteDurableStore(dbPath),
      agents: [{ agent, version: "1" }],
    });
    cleanups.push(() => runtime.close());

    const handle = await runtime.submit({
      agentId: "bun-durable-agent",
      sessionId: "bun-session",
      requestId: "req-1",
      prompt: "hello",
    });
    const outcome = await handle.result();
    expect(outcome.type).toBe("response");

    if (outcome.type === "response") {
      expect(outcome.output).toBe("durable-ok");
    }

    const observer = await DurableObserver.connect({
      store: new SqliteDurableStore(dbPath, { readOnly: true }),
    });
    cleanups.push(() => observer.close());
    const observed = await observer.getRun(handle.id);
    expect((await observed.snapshot()).run.status).toBe("completed");
    await observer.close();
    await runtime.close();

    const backupInfo = await backupSqlite(dbPath, backupPath);
    expect(backupInfo.schemaVersion).toBe(12);
    await expect(backupSqlite(dbPath, backupPath)).rejects.toMatchObject({ code: "EEXIST" });
    expect(() => new SqliteDurableStore(backupPath)).toThrow(/Sealed durable backup/);

    const restoreInfo = await restoreSqlite(backupPath, restoredPath);
    expect(restoreInfo.schemaVersion).toBe(12);
    await expect(restoreSqlite(backupPath, restoredPath)).rejects.toMatchObject({ code: "EEXIST" });

    const restoredObserver = await DurableObserver.connect({
      store: new SqliteDurableStore(restoredPath, { readOnly: true }),
    });
    cleanups.push(() => restoredObserver.close());
    const restoredRun = await restoredObserver.getRun(handle.id);
    expect((await restoredRun.snapshot()).run.status).toBe("completed");
    await restoredObserver.close();
  });

  it("persists revisions, rollouts, and locks in @anvia/rsi SqliteRsiStore", async () => {
    const root = await mkdtemp(join(tmpdir(), "anvia-bun-rsi-"));
    tempDirectories.push(root);
    const dbPath = join(root, "rsi.sqlite");
    const now = new Date();
    const nowIso = now.toISOString();

    const first = createSqliteRsiStore({ path: dbPath });
    cleanups.push(() => first.close());
    await first.putRevision({
      id: "rev-1",
      agentId: "agent-a",
      skeletonHash: "hash-1",
      config: { instructions: "initial" },
      rationale: "seed",
      evidenceRunIds: [],
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    await first.putRollout({
      agentId: "agent-a",
      championId: "rev-1",
      canaryWeight: 0,
      stageIndex: 0,
      paused: false,
      updatedAt: nowIso,
    });
    const lease = await first.acquireLock("cycle:agent-a", "worker-1", 60_000, now);
    expect(lease?.owner).toBe("worker-1");
    await first.releaseLock("cycle:agent-a", "worker-1");
    await first.close();

    const reopened = createSqliteRsiStore({ path: dbPath });
    cleanups.push(() => reopened.close());
    const revision = await reopened.getRevision("rev-1");
    expect(revision?.id).toBe("rev-1");
    const rollout = await reopened.getRollout("agent-a");
    expect(rollout?.championId).toBe("rev-1");
    const missing = await reopened.getRevision("does-not-exist");
    expect(missing).toBeUndefined();
    await reopened.close();
  });

  it("persists sessions, transactions, busy timeout, and updates in @anvia/studio createSqliteSessionStore", async () => {
    const root = await mkdtemp(join(tmpdir(), "anvia-bun-studio-"));
    tempDirectories.push(root);
    const dbPath = join(root, "studio.sqlite");

    const first = createSqliteSessionStore({ path: dbPath });
    cleanups.push(() => first.close());
    first.createSession({
      id: "bun-session-1",
      agentId: "studio-agent",
      title: "Bun Studio Session",
    });
    await first.append({
      scope: { sessionId: "bun-session-1" },
      runId: "run-1",
      turn: 1,
      messages: [
        { role: "user", content: [{ type: "text", text: "ping" }] },
        { role: "assistant", content: [{ type: "text", text: "pong" }] },
      ],
    });

    const snapshot = await first.compaction!.snapshot({ scope: { sessionId: "bun-session-1" } });
    expect(snapshot.messages).toHaveLength(2);

    const listed = await first.listSessions({ agentId: "studio-agent", limit: 10 });
    expect(listed.map((entry) => entry.id)).toEqual(["bun-session-1"]);

    const updated = await first.updateSessionMetadata?.("bun-session-1", {
      env: "bun",
    });
    expect(updated?.metadata).toEqual({ env: "bun" });

    const locker = Bun.spawn(
      [
        process.execPath,
        "-e",
        [
          'const { Database } = require("bun:sqlite");',
          "const db = new Database(process.argv[1]);",
          'db.exec("BEGIN IMMEDIATE");',
          'process.stdout.write("LOCKED\\n");',
          "setTimeout(() => {",
          '  db.exec("COMMIT");',
          "  db.close();",
          "}, 100);",
        ].join("\n"),
        dbPath,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    cleanups.push(async () => {
      locker.kill();
      await locker.exited;
    });
    const reader = locker.stdout.getReader();
    const { value } = await reader.read();
    reader.releaseLock();
    expect(new TextDecoder().decode(value)).toContain("LOCKED");

    await first.append({
      scope: { sessionId: "bun-session-1" },
      runId: "run-2",
      turn: 2,
      messages: [{ role: "user", content: [{ type: "text", text: "after lock" }] }],
    });
    await locker.exited;
    first.close();

    const reopened = createSqliteSessionStore({ path: dbPath });
    cleanups.push(() => reopened.close());
    const loaded = await reopened.getSession("bun-session-1");
    expect(loaded?.title).toBe("Bun Studio Session");
    expect(loaded?.metadata).toEqual({ env: "bun" });
    expect(await reopened.load({ scope: { sessionId: "bun-session-1" } })).toHaveLength(3);
    expect(await reopened.getSession("missing-session")).toBeUndefined();
    expect(await reopened.deleteSession?.("bun-session-1")).toBe(true);
    expect(await reopened.getSession("bun-session-1")).toBeUndefined();
    reopened.close();
  });
});

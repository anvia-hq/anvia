import { RsiNotFoundError, RsiStorageError } from "../errors.js";
import type {
  HarnessRevision,
  ListRunsOptions,
  RevisionStatus,
  RolloutState,
  RsiCycleRecord,
  RsiEvalReceipt,
  RsiLockLease,
  RsiRunRecord,
  RsiSignalRecord,
  RsiStore,
} from "../types.js";

/** In-memory `RsiStore` implementation for tests, prototypes, and single-process scripts. */
export class InMemoryRsiStore implements RsiStore {
  private readonly revisions = new Map<string, HarnessRevision>();
  private readonly revisionOrder: string[] = [];
  private readonly rollouts = new Map<string, RolloutState>();
  private readonly runs = new Map<string, RsiRunRecord>();
  private readonly runOrder: string[] = [];
  private readonly signals: RsiSignalRecord[] = [];
  private readonly receipts: RsiEvalReceipt[] = [];
  private readonly cycles: RsiCycleRecord[] = [];
  private readonly locks = new Map<string, RsiLockLease>();

  async getRevision(revisionId: string): Promise<HarnessRevision | undefined> {
    const rev = this.revisions.get(revisionId);
    return rev === undefined ? undefined : structuredClone(rev);
  }

  async listRevisions(agentId: string, limit = 100): Promise<readonly HarnessRevision[]> {
    if (limit <= 0) return [];

    const results: HarnessRevision[] = [];

    for (let index = this.revisionOrder.length - 1; index >= 0; index -= 1) {
      const rev = this.revisions.get(this.revisionOrder[index]!);

      if (rev !== undefined && rev.agentId === agentId) {
        results.push(structuredClone(rev));

        if (results.length >= limit) break;
      }
    }

    return results;
  }

  async putRevision(revision: HarnessRevision): Promise<void> {
    if (!this.revisions.has(revision.id)) {
      this.revisionOrder.push(revision.id);
    }

    this.revisions.set(revision.id, structuredClone(revision));
  }

  async updateRevisionStatus(
    revisionId: string,
    status: RevisionStatus,
    options?: { readonly rejectionReason?: string | undefined; readonly updatedAt: string },
  ): Promise<void> {
    const existing = this.revisions.get(revisionId);

    if (existing === undefined) {
      throw new RsiNotFoundError(`Revision "${revisionId}" not found.`);
    }

    const updated: HarnessRevision = {
      ...existing,
      status,
      rejectionReason: options?.rejectionReason ?? existing.rejectionReason,
      updatedAt: options?.updatedAt ?? new Date().toISOString(),
    };
    this.revisions.set(revisionId, updated);
  }

  async getRollout(agentId: string): Promise<RolloutState | undefined> {
    const rollout = this.rollouts.get(agentId);
    return rollout === undefined ? undefined : structuredClone(rollout);
  }

  async putRollout(rollout: RolloutState): Promise<void> {
    this.rollouts.set(rollout.agentId, structuredClone(rollout));
  }

  async putRun(run: RsiRunRecord): Promise<void> {
    if (!this.runs.has(run.runId)) {
      this.runOrder.push(run.runId);
    }

    this.runs.set(run.runId, structuredClone(run));
  }

  async getRun(runId: string): Promise<RsiRunRecord | undefined> {
    const run = this.runs.get(runId);
    return run === undefined ? undefined : structuredClone(run);
  }

  async listRuns(options: ListRunsOptions): Promise<readonly RsiRunRecord[]> {
    const limit = options.limit ?? 200;

    if (limit <= 0) return [];

    const results: RsiRunRecord[] = [];

    for (let index = this.runOrder.length - 1; index >= 0; index -= 1) {
      const run = this.runs.get(this.runOrder[index]!);

      if (run === undefined || run.agentId !== options.agentId) continue;

      if (options.revisionId !== undefined && run.revisionId !== options.revisionId) continue;

      if (options.role !== undefined && run.role !== options.role) continue;

      if (options.since !== undefined && run.createdAt < options.since) continue;

      results.push(structuredClone(run));

      if (results.length >= limit) break;
    }

    return results;
  }

  async putSignal(signal: RsiSignalRecord): Promise<void> {
    this.signals.push(structuredClone(signal));
  }

  async listSignals(options: {
    readonly agentId: string;
    readonly revisionId?: string | undefined;
    readonly runIds?: readonly string[] | undefined;
    readonly since?: string | undefined;
    readonly limit?: number | undefined;
  }): Promise<readonly RsiSignalRecord[]> {
    let limit = 500;

    if (options.limit !== undefined) {
      limit = options.limit;
    } else if (options.runIds !== undefined) {
      limit = Number.POSITIVE_INFINITY;
    }

    if (limit <= 0) return [];

    if (options.runIds !== undefined && options.runIds.length === 0) return [];

    const runIdSet = options.runIds === undefined ? undefined : new Set(options.runIds);
    const results: RsiSignalRecord[] = [];

    for (let index = this.signals.length - 1; index >= 0; index -= 1) {
      const signal = this.signals[index]!;

      if (signal.agentId !== options.agentId) continue;

      if (options.revisionId !== undefined && signal.revisionId !== options.revisionId) continue;

      if (runIdSet !== undefined && !runIdSet.has(signal.runId)) continue;

      if (options.since !== undefined && signal.createdAt < options.since) continue;

      results.push(structuredClone(signal));

      if (results.length >= limit) break;
    }

    return results;
  }

  async putEvalReceipt(receipt: RsiEvalReceipt): Promise<void> {
    this.receipts.push(structuredClone(receipt));
  }

  async getLatestEvalReceipt(revisionId: string): Promise<RsiEvalReceipt | undefined> {
    for (let index = this.receipts.length - 1; index >= 0; index -= 1) {
      const receipt = this.receipts[index]!;

      if (receipt.revisionId === revisionId) {
        return structuredClone(receipt);
      }
    }

    return undefined;
  }

  async listEvalReceipts(agentId: string, limit = 100): Promise<readonly RsiEvalReceipt[]> {
    if (limit <= 0) return [];

    const results: RsiEvalReceipt[] = [];

    for (let index = this.receipts.length - 1; index >= 0; index -= 1) {
      const receipt = this.receipts[index]!;

      if (receipt.agentId === agentId) {
        results.push(structuredClone(receipt));

        if (results.length >= limit) break;
      }
    }

    return results;
  }

  async putCycle(cycle: RsiCycleRecord): Promise<void> {
    this.cycles.push(structuredClone(cycle));
  }

  async listCycles(
    agentId: string,
    options?: { readonly since?: string | undefined; readonly limit?: number | undefined },
  ): Promise<readonly RsiCycleRecord[]> {
    const limit = options?.limit ?? 100;

    if (limit <= 0) return [];

    const results: RsiCycleRecord[] = [];

    for (let index = this.cycles.length - 1; index >= 0; index -= 1) {
      const cycle = this.cycles[index]!;

      if (cycle.agentId !== agentId) continue;

      if (options?.since !== undefined && cycle.createdAt < options.since) continue;

      results.push(structuredClone(cycle));

      if (results.length >= limit) break;
    }

    return results;
  }

  async acquireLock(
    key: string,
    owner: string,
    ttlMs: number,
    now: Date,
  ): Promise<RsiLockLease | undefined> {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RsiStorageError("Lock ttlMs must be a positive finite number.");
    }

    const existing = this.locks.get(key);
    const nowIso = now.toISOString();

    if (existing !== undefined && existing.expiresAt > nowIso && existing.owner !== owner) {
      return undefined;
    }

    const lease: RsiLockLease = {
      key,
      owner,
      expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
    };
    this.locks.set(key, lease);
    return structuredClone(lease);
  }

  async releaseLock(key: string, owner: string): Promise<void> {
    const existing = this.locks.get(key);

    if (existing !== undefined && existing.owner === owner) {
      this.locks.delete(key);
    }
  }
}

/** Creates an in-memory `RsiStore`. */
export function createInMemoryRsiStore(): InMemoryRsiStore {
  return new InMemoryRsiStore();
}

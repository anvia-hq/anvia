import { RsiNotFoundError, RsiStorageError } from "../errors.js";
import {
  normalizeScopeKey,
  requireScopeKey,
  rolloutCompositeKey,
  toScopeStorageKey,
} from "../runtime/scope.js";
import type {
  HarnessRevision,
  ListRunsOptions,
  ListScopeFilter,
  RevisionStatus,
  RolloutState,
  RsiCycleRecord,
  RsiEvalReceipt,
  RsiLockLease,
  RsiRunRecord,
  RsiSignalRecord,
  RsiStore,
} from "../types.js";

function resolveUpdatedRejectionReason(
  existing: HarnessRevision,
  status: RevisionStatus,
  rejectionReason: string | undefined,
): string | undefined {
  if (rejectionReason !== undefined) {
    return rejectionReason;
  }

  if (status === "active" || status === "canary") {
    return undefined;
  }

  return existing.rejectionReason;
}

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

  async listRevisions(
    agentId: string,
    limit = 100,
    filter?: ListScopeFilter,
  ): Promise<readonly HarnessRevision[]> {
    if (limit <= 0) return [];

    const allScopes = filter?.allScopes === true;
    const expectedScope = allScopes
      ? undefined
      : toScopeStorageKey(normalizeScopeKey(filter?.scopeKey));
    const results: HarnessRevision[] = [];

    for (let index = this.revisionOrder.length - 1; index >= 0; index -= 1) {
      const rev = this.revisions.get(this.revisionOrder[index]!);

      if (rev === undefined || rev.agentId !== agentId) continue;

      if (!allScopes && toScopeStorageKey(rev.scopeKey) !== expectedScope) continue;

      results.push(structuredClone(rev));

      if (results.length >= limit) break;
    }

    return results;
  }

  async putRevision(revision: HarnessRevision): Promise<void> {
    const normalizedScope = normalizeScopeKey(revision.scopeKey);

    if (!this.revisions.has(revision.id)) {
      this.revisionOrder.push(revision.id);
    }

    this.revisions.set(revision.id, {
      ...structuredClone(revision),
      scopeKey: normalizedScope,
    });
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
      rejectionReason: resolveUpdatedRejectionReason(existing, status, options?.rejectionReason),
      updatedAt: options?.updatedAt ?? new Date().toISOString(),
    };
    this.revisions.set(revisionId, updated);
  }

  async getRollout(agentId: string, scopeKey?: string): Promise<RolloutState | undefined> {
    const normalized = normalizeScopeKey(scopeKey);
    const rollout = this.rollouts.get(rolloutCompositeKey(agentId, normalized));
    return rollout === undefined ? undefined : structuredClone(rollout);
  }

  async listRollouts(agentId: string): Promise<readonly RolloutState[]> {
    const results: RolloutState[] = [];

    for (const rollout of this.rollouts.values()) {
      if (rollout.agentId === agentId) {
        results.push(structuredClone(rollout));
      }
    }

    results.sort((left, right) => {
      const leftKey = toScopeStorageKey(left.scopeKey);
      const rightKey = toScopeStorageKey(right.scopeKey);
      return leftKey.localeCompare(rightKey);
    });
    return results;
  }

  async putRollout(rollout: RolloutState): Promise<void> {
    const normalized = normalizeScopeKey(rollout.scopeKey);
    const stored: RolloutState = {
      ...structuredClone(rollout),
      scopeKey: normalized,
    };
    this.rollouts.set(rolloutCompositeKey(rollout.agentId, normalized), stored);
  }

  async deleteRollout(agentId: string, scopeKey: string): Promise<void> {
    const normalized = requireScopeKey(scopeKey);
    this.rollouts.delete(rolloutCompositeKey(agentId, normalized));
  }

  async putRun(run: RsiRunRecord): Promise<void> {
    const normalizedScope = normalizeScopeKey(run.scopeKey);

    if (!this.runs.has(run.runId)) {
      this.runOrder.push(run.runId);
    }

    this.runs.set(run.runId, {
      ...structuredClone(run),
      scopeKey: normalizedScope,
    });
  }

  async getRun(runId: string): Promise<RsiRunRecord | undefined> {
    const run = this.runs.get(runId);
    return run === undefined ? undefined : structuredClone(run);
  }

  async listRuns(options: ListRunsOptions): Promise<readonly RsiRunRecord[]> {
    const limit = options.limit ?? 200;

    if (limit <= 0) return [];

    const scopeFilter = normalizeScopeKey(options.scopeKey);
    const results: RsiRunRecord[] = [];

    for (let index = this.runOrder.length - 1; index >= 0; index -= 1) {
      const run = this.runs.get(this.runOrder[index]!);

      if (run === undefined || run.agentId !== options.agentId) continue;

      if (options.revisionId !== undefined && run.revisionId !== options.revisionId) continue;

      if (options.role !== undefined && run.role !== options.role) continue;

      if (scopeFilter !== undefined) {
        if (run.scopeKey !== scopeFilter) continue;
      } else if (options.globalOnly === true && run.scopeKey !== undefined) {
        continue;
      }

      if (options.since !== undefined && run.createdAt < options.since) continue;

      results.push(structuredClone(run));

      if (results.length >= limit) break;
    }

    return results;
  }

  async putSignal(signal: RsiSignalRecord): Promise<void> {
    const existing = this.signals.findIndex((item) => item.id === signal.id);
    const copy = structuredClone(signal);

    if (existing >= 0) {
      this.signals[existing] = copy;
      return;
    }

    this.signals.push(copy);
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
    const normalizedScope = normalizeScopeKey(cycle.scopeKey);
    this.cycles.push({
      ...structuredClone(cycle),
      scopeKey: normalizedScope,
    });
  }

  async listCycles(
    agentId: string,
    options?: {
      readonly since?: string | undefined;
      readonly limit?: number | undefined;
      readonly scopeKey?: string | undefined;
      readonly allScopes?: boolean | undefined;
    },
  ): Promise<readonly RsiCycleRecord[]> {
    const limit = options?.limit ?? 100;

    if (limit <= 0) return [];

    const allScopes = options?.allScopes === true;
    const expectedScope = allScopes
      ? undefined
      : toScopeStorageKey(normalizeScopeKey(options?.scopeKey));
    const results: RsiCycleRecord[] = [];

    for (let index = this.cycles.length - 1; index >= 0; index -= 1) {
      const cycle = this.cycles[index]!;

      if (cycle.agentId !== agentId) continue;

      if (!allScopes && toScopeStorageKey(cycle.scopeKey) !== expectedScope) continue;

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

  async getLock(key: string, now = new Date()): Promise<RsiLockLease | undefined> {
    const existing = this.locks.get(key);

    if (existing === undefined || existing.expiresAt <= now.toISOString()) {
      return undefined;
    }

    return structuredClone(existing);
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

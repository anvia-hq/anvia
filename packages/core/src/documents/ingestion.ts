import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import { snapshotValues, type ArtifactCache, artifacts, hash } from "./artifacts";
export type { ArtifactCache } from "./artifacts";
import type { VectorMetadata } from "../embeddings";
import { chunk, type ChunkInput, type Chunker } from "./chunkers";
import type { TextDocument, TextDocumentChunk, TextDocumentChunkingOptions } from "./text-document";

export type Chunking = TextDocumentChunkingOptions | Chunker | false;
export type SourceDocument<M extends VectorMetadata = VectorMetadata> =
  | string
  | ({
      id?: string | undefined;
      metadata?: M | undefined;
      revision?: string;
    } & (
      | { text: string; chunks?: never }
      | { id: string; chunks: readonly (ChunkInput & { id: string })[]; text?: never }
    ));
export type DocumentStream<T> = Iterable<T> | AsyncIterable<T>;
export type SourceMapping<T, M extends VectorMetadata = VectorMetadata> = {
  id: (item: T) => string;
  text: (item: T) => string;
  metadata?: (item: T) => M | undefined;
};
export function defineSource<T, M extends VectorMetadata = VectorMetadata>(
  mapping: SourceMapping<T, M> & { chunking?: Chunking },
) {
  return {
    async *from(items: DocumentStream<T>) {
      for await (const item of items) {
        const doc = {
          id: mapping.id(item),
          text: mapping.text(item),
          metadata: mapping.metadata?.(item),
        };
        yield { ...doc, chunking: mapping.chunking };
      }
    },
  };
}

export type IngestionOptions = {
  chunking?: Chunking | undefined;
  force?: boolean;
  dryRun?: boolean;
  abortSignal?: AbortSignal | undefined;
  scope?: string;
};
export type IngestionConfig = {
  /** Private, single-writer snapshot. Use a distinct path for each index. */
  path?: string;
  version?: string;
  maxArtifacts?: number;
};
export type IndexedChunk<M extends VectorMetadata = VectorMetadata> = TextDocumentChunk<M> & {
  start?: number;
  end?: number;
  hash: string;
  key?: string;
};
export type IngestionSummary = {
  documents: { added: number; updated: number; unchanged: number; deleted: number };
  chunks: { added: number; updated: number; reused: number; removed: number };
  dryRun: boolean;
  durationMs: number;
  computations: { generated: number; reused: number };
};
type BatchOptions = { batchSize?: number; sync?: boolean; allowEmpty?: boolean };
type Sync = { scope: string; allowEmpty?: boolean };
export interface IngestionMethods<M extends VectorMetadata, O extends IngestionOptions, R> {
  ingest(
    input: SourceDocument<M> | DocumentStream<SourceDocument<M>>,
    options?: O,
  ): Promise<R & { summary: IngestionSummary }>;
  ingest<T>(
    input: DocumentStream<T>,
    options: O & SourceMapping<T, M>,
  ): Promise<R & { summary: IngestionSummary }>;
  sync(
    input: DocumentStream<SourceDocument<M>>,
    options: O & Sync,
  ): Promise<R & { summary: IngestionSummary }>;
  sync<T>(
    input: DocumentStream<T>,
    options: O & Sync & SourceMapping<T, M>,
  ): Promise<R & { summary: IngestionSummary }>;
  /** Consume a source in bounded batches. Completed batches remain committed on interruption. */
  ingestBatches(
    input: DocumentStream<SourceDocument<M>>,
    options?: O & BatchOptions,
  ): Promise<IngestionSummary>;
  ingestBatches<T>(
    input: DocumentStream<T>,
    options: O & BatchOptions & SourceMapping<T, M>,
  ): Promise<IngestionSummary>;
  document(
    id: string,
    options?: { scope?: string },
  ): {
    chunks(): Promise<readonly IndexedChunk<M>[]>;
    upsert(
      input: (ChunkInput & { id: string }) | readonly (ChunkInput & { id: string })[],
    ): Promise<void>;
    delete(key: string): Promise<void>;
  };
}

type Entry<M extends VectorMetadata> = {
  document: TextDocument<M>;
  chunks: IndexedChunk<M>[];
  structured?: readonly (ChunkInput & { id: string })[] | undefined;
  signature: string;
  sourceHash: string;
  recordHashes: string[];

  scope?: string | undefined;
  layout: string;
};
function scoped(id: string, scope?: string) {
  if (typeof id !== "string" || !id.length || id.startsWith("@anvia/") || id.includes(":chunk:"))
    throw new TypeError("Invalid or reserved document id");

  return scope === undefined ? id : "@anvia/" + hash([scope, id]);
}

async function prepare<M extends VectorMetadata>(
  document: TextDocument<M>,
  strategy: Chunking | undefined,
  previous: Entry<M> | undefined,
  structured?: readonly ChunkInput[],
) {
  let split: Chunker = chunk.none();

  if (typeof strategy === "function") split = strategy;
  else if (strategy && strategy.strategy === "fixed") split = chunk.fixed(strategy);
  else if (strategy && strategy.strategy !== "none") split = chunk.recursive(strategy);

  const parts = structured ?? (await split(document));

  if (!Array.isArray(parts) || !parts.length) throw new TypeError("Expected at least one chunk");

  const available = new Map<string, string[]>();
  const old = previous?.chunks ?? [];
  for (const item of old) {
    if (item.key !== undefined) continue;

    const group = available.get(item.hash) ?? [];
    group.push(item.id);
    available.set(item.hash, group);
  }
  const used = new Set<string>();
  const planned = parts.map((part: ChunkInput, index) => {
    if (!part || typeof part.text !== "string" || !part.text.length)
      throw new TypeError("Expected non-empty chunk text");

    if ((structured || part.id !== undefined) && (!part.id || typeof part.id !== "string"))
      throw new TypeError("Expected a stable chunk id");

    const digest = hash(part.text);
    const id =
      part.id !== undefined
        ? document.id + ":chunk:key-" + hash(part.id)
        : available.get(digest)?.shift();

    if (id && used.has(id)) throw new TypeError("Duplicate chunk id");

    if (id) used.add(id);

    const metadata = part.metadata
      ? ({ ...document.metadata, ...part.metadata } as M)
      : document.metadata;
    const result: {
      id: string | undefined;
      index: number;
      text: string;
      documentId: string;
      hash: string;
      key?: string;
      metadata?: M;
      start?: number;
      end?: number;
    } = { id, index, text: part.text, documentId: document.id, hash: digest };

    if (part.id !== undefined) result.key = part.id;

    if (metadata) result.metadata = metadata;

    if (part.start !== undefined) result.start = part.start;

    if (part.end !== undefined) result.end = part.end;

    if (
      (part.start !== undefined || part.end !== undefined) &&
      (!Number.isSafeInteger(part.start) ||
        !Number.isSafeInteger(part.end) ||
        part.start! < 0 ||
        part.end! > document.text.length ||
        document.text.slice(part.start, part.end) !== part.text)
    )
      throw new RangeError("Invalid chunk offsets");

    return result;
  });
  let next = old.length;
  const reserved = new Set(old.map((c) => c.id));
  return planned.map((part) => {
    let id = part.id;

    if (!id) {
      const prior = old[part.index];

      if (prior && prior.key === undefined && !used.has(prior.id)) id = prior.id;
      else
        do {
          id = document.id + ":chunk:" + next++;
        } while (reserved.has(id) || used.has(id));

      used.add(id);
    }

    return { ...part, id };
  });
}

type PriorRecords<M extends VectorMetadata> = {
  id: string;
  layout: string;
  chunks: IndexedChunk<M>[];
  pendingIds: string[];
};
export type IngestionBatch<M extends VectorMetadata> = {
  documents: TextDocument<M>[];
  chunks: IndexedChunk<M>[];
  previous: PriorRecords<M>[];
  changed: Set<string>;
  removed: string[];
  summary: IngestionSummary;
  revision: string;
  cache: ArtifactCache;
};
/** Evaluate an input transformation once for both fingerprinting and model calls. */
export function chunkTextInput<M extends VectorMetadata>(
  transform?: (chunk: IndexedChunk<M>) => string,
) {
  const inputs = new WeakMap<IndexedChunk<M>, string>();
  return (part: IndexedChunk<M>) => {
    if (!transform) return part.text;

    const cached = inputs.get(part);

    if (cached !== undefined) return cached;

    const text = transform(part);

    if (typeof text !== "string" || !text.length)
      throw new TypeError("Expected non-empty model input");

    inputs.set(part, text);
    return text;
  };
}

export function createIngestion<M extends VectorMetadata, O extends IngestionOptions, R>(config: {
  ingestion?: IngestionConfig | undefined;
  chunking?: Chunking | undefined;
  reconcileTogether?: boolean;
  validatePruning?: (options: O) => void;
  validate?: (batch: IngestionBatch<M>, options: O) => void;
  layout: (options: O) => string;
  fingerprint: (options: O, chunks: IndexedChunk<M>[]) => unknown;
  write: (batch: IngestionBatch<M>, options: O) => Promise<R>;
  remove: (ids: string[], options: O, previous: PriorRecords<M>[]) => Promise<unknown>;
}) {
  let entries = new Map<string, Entry<M>>();
  let values = new Map<string, unknown>();
  const path = config.ingestion?.path;
  const limit = config.ingestion?.maxArtifacts;

  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0))
    throw new RangeError("Expected a non-negative maxArtifacts");

  let loading: Promise<void> | undefined;
  let dirty = new Map<string, { scope?: string | undefined; ids: string[] }>();
  function previous(id: string): PriorRecords<M>[] {
    const old = entries.get(id);
    const pending = dirty.get(id);

    if (!old && !pending) return [];

    return [
      {
        id,
        layout: old?.layout ?? "pending",
        chunks: old?.chunks ?? [],
        pendingIds: pending?.ids ?? [],
      },
    ];
  }
  async function loadSnapshot() {
    if (!path) return;

    const raw = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });

    if (raw) {
      const data = JSON.parse(raw);

      if (data.format !== 1) throw new Error("Unknown ingestion snapshot format");

      entries = new Map(data.entries);
      dirty = new Map(data.dirty);
      values = new Map(data.values);
    }
  }
  function ready() {
    loading ??= loadSnapshot().catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
    return loading;
  }
  let tail = Promise.resolve();
  function serial<T>(fn: () => Promise<T>) {
    const work = tail.then(async () => {
      await ready();
      return fn();
    });
    tail = work.then(
      () => {},
      () => {},
    );
    return work;
  }
  async function commit(
    next: Map<string, Entry<M>>,
    pending: typeof dirty,
    phase: "begin" | "finish",
  ) {
    if (!next.size && !pending.size) values.clear();

    while (values.size > (config.ingestion?.maxArtifacts ?? 10000))
      values.delete(values.keys().next().value!);

    if (path) {
      const temp = path + "." + randomUUID();
      try {
        const cached = phase === "finish" ? snapshotValues(values) : "";
        const payload = `{"format":1,"entries":${JSON.stringify([...next])},"dirty":${JSON.stringify([...pending])},"values":[${cached}]}`;
        await writeFile(temp, payload, { mode: 0o600, flag: "wx" });
        await rename(temp, path);
      } finally {
        await rm(temp, { force: true });
      }
    }

    entries = next;
    dirty = pending;
  }
  /** Record possible new rows before touching the database, even for stores without inspect(). */
  async function begin(ids: readonly string[], next?: Map<string, Entry<M>>) {
    const staged = new Map(dirty);
    for (const id of ids) {
      const candidate = next?.get(id);
      const records = new Set(dirty.get(id)?.ids);

      if (candidate?.layout === "chunk") for (const part of candidate.chunks) records.add(part.id);

      if (candidate?.layout === "document") records.add(id);

      staged.set(id, {
        scope: candidate?.scope ?? entries.get(id)?.scope ?? dirty.get(id)?.scope,
        ids: [...records],
      });
    }
    await commit(entries, staged, "begin");
  }
  async function finish(next: Map<string, Entry<M>>, ids: readonly string[]) {
    const pending = new Map(dirty);
    for (const id of ids) pending.delete(id);
    await commit(next, pending, "finish");
  }
  async function run<T>(
    input: SourceDocument<M> | DocumentStream<T>,
    options: O & Partial<SourceMapping<T, M>> & { allowEmpty?: boolean },
    sync = false,
    keep?: Set<string>,
  ) {
    const started = performance.now();
    const { scope, abortSignal } = options;
    abortSignal?.throwIfAborted();

    if ((sync || scope !== undefined) && !scope?.trim())
      throw new TypeError("Expected a non-empty scope");

    const next = new Map(entries);
    const summary: IngestionSummary = {
      documents: { added: 0, updated: 0, unchanged: 0, deleted: 0 },
      chunks: { added: 0, updated: 0, reused: 0, removed: 0 },
      dryRun: !!options.dryRun,
      durationMs: 0,
      computations: { generated: 0, reused: 0 },
    };
    const batch: IngestionBatch<M> = {
      documents: [],
      chunks: [],
      previous: [],
      changed: new Set(),
      removed: [],
      revision: "",
      summary,
      cache: artifacts(
        values,
        [scope, config.ingestion?.version],
        !!options.force,
        summary.computations,
      ),
    };
    const incoming = new Map<
      string,
      { doc: Exclude<SourceDocument<M>, string> & { chunking?: Chunking }; auto: boolean }
    >();
    const stream =
      typeof input === "string" || !(Symbol.iterator in input || Symbol.asyncIterator in input)
        ? [input]
        : input;
    for await (const item of stream) {
      abortSignal?.throwIfAborted();
      const source = options.text
        ? {
            id: options.id!(item as T),
            text: options.text(item as T),
            metadata: options.metadata?.(item as T),
          }
        : (item as SourceDocument<M>);
      const doc = typeof source === "string" ? { text: source } : source;

      if (
        !doc ||
        typeof doc !== "object" ||
        (doc.chunks !== undefined &&
          (!Array.isArray(doc.chunks) || doc.text !== undefined || !doc.id))
      )
        throw new TypeError("Expected text or structured chunks with a document id");

      const auto = doc.id === undefined;

      if ((sync || keep) && auto) throw new TypeError("Sync requires explicit document ids");

      const id = scoped(
        doc.id ?? "doc_" + createHash("sha256").update(doc.text!).digest("hex").slice(0, 16),
        scope,
      );
      const seen = incoming.get(id);

      if (keep?.has(id) || (seen && !(auto && seen.auto)))
        throw new TypeError("Duplicate text document id: " + id);

      incoming.set(id, { doc, auto });
      keep?.add(id);
    }
    const layout = config.layout(options);
    for (const [id, { doc }] of incoming) {
      abortSignal?.throwIfAborted();
      const document: { id: string; text: string; metadata?: M } = {
        id,
        text: doc.chunks?.map((c) => c.text).join("\n") ?? doc.text!,
      };

      if (doc.metadata !== undefined) document.metadata = doc.metadata;

      if (typeof document.text !== "string" || !document.text.length)
        throw new TypeError("Text document " + id + " must contain non-empty text");

      const old = entries.get(id);
      const strategy = options.chunking ?? doc.chunking ?? config.chunking;
      const sourceHash = hash([document, doc.chunks, strategy]);
      const chunks =
        old?.sourceHash === sourceHash && typeof strategy !== "function" && !options.force
          ? structuredClone(old.chunks)
          : await prepare(document, strategy, old, doc.chunks);
      const signature = hash([
        document,
        chunks,
        doc.revision,
        config.ingestion?.version,
        layout,
        config.fingerprint(options, chunks),
      ]);

      if (old?.signature === signature && !options.force && !dirty.has(id)) {
        summary.documents.unchanged++;
        summary.chunks.reused += chunks.length;
        continue;
      }

      if (old) {
        summary.documents.updated++;
      } else summary.documents.added++;

      batch.previous.push(...previous(id));
      const recordHashes =
        layout === "chunk"
          ? chunks.map((c) =>
              hash([
                c.id,
                c.index,
                c.hash,
                c.metadata,
                config.ingestion?.version,
                config.fingerprint(options, [c]),
              ]),
            )
          : [];

      if (layout === "chunk")
        for (const [i, part] of chunks.entries()) {
          if (options.force || dirty.has(id) || old?.recordHashes?.[i] !== recordHashes[i])
            batch.changed.add(part.id);
        }

      const before = new Map(old?.chunks.map((c) => [c.id, c.hash]));
      for (const c of chunks) {
        if (!before.has(c.id)) summary.chunks.added++;
        else if (before.get(c.id) === c.hash) summary.chunks.reused++;
        else summary.chunks.updated++;

        before.delete(c.id);
      }
      summary.chunks.removed += before.size;
      batch.documents.push(document);
      batch.chunks.push(...chunks);
      next.set(
        id,
        structuredClone({
          document,
          chunks,
          signature,
          recordHashes,
          sourceHash,
          scope,
          layout,
          structured: doc.chunks,
        }),
      );
    }

    if (config.reconcileTogether && batch.documents.length && summary.documents.unchanged) {
      const members = Array.from(incoming.keys(), (id) => next.get(id)!);
      batch.documents = members.map((entry) => entry.document);
      batch.chunks = members.flatMap((entry) => entry.chunks);
    }

    if (sync) {
      if (!incoming.size && !keep?.size && !options.allowEmpty)
        throw new TypeError("Empty sync requires allowEmpty: true");

      for (const [id, entry] of new Map<string, { scope?: string | undefined }>([
        ...dirty,
        ...entries,
      ]))
        if (entry.scope === scope && !incoming.has(id) && !keep?.has(id)) {
          batch.removed.push(id);
          summary.documents.deleted++;
          summary.chunks.removed += entries.get(id)?.chunks.length ?? 0;
          next.delete(id);
        }
    }

    abortSignal?.throwIfAborted();
    batch.revision = hash(batch.documents.map((doc) => next.get(doc.id)?.signature));
    const affected = batch.documents.map((d) => d.id).concat(batch.removed);

    if (batch.removed.length && !options.dryRun) config.validatePruning?.(options);

    config.validate?.(batch, options);

    if (!options.dryRun && affected.length) await begin(affected, next);

    const result = await config.write(batch, options);

    if (!options.dryRun && (batch.documents.length || batch.removed.length)) {
      abortSignal?.throwIfAborted();

      if (batch.removed.length)
        await config.remove(batch.removed, options, batch.removed.flatMap(previous));

      await finish(next, affected);
    }

    summary.durationMs = performance.now() - started;
    return { ...result, summary };
  }
  function document(id: string, { scope }: { scope?: string } = {}) {
    const key = scoped(id, scope);
    function edit(change: (parts: (ChunkInput & { id: string })[]) => void) {
      return serial(async () => {
        const entry = entries.get(key);

        if (!entry?.structured) throw new TypeError("Chunk edits require a structured document");

        const parts = [...entry.structured];
        change(parts);

        if (!parts.length) throw new TypeError("Delete the document to remove its last chunk");

        const editOptions: IngestionOptions & { granularity?: string } = {};

        if (scope !== undefined) editOptions.scope = scope;

        if (entry.layout !== "graph") editOptions.granularity = entry.layout;

        await run({ id, chunks: parts, metadata: entry.document.metadata }, editOptions as O);
      });
    }
    return {
      chunks: async () => {
        await ready();
        return structuredClone(entries.get(key)?.chunks ?? []);
      },
      upsert: (input: (ChunkInput & { id: string }) | readonly (ChunkInput & { id: string })[]) =>
        edit((parts) => {
          for (const part of Array.isArray(input) ? input : [input]) {
            const index = parts.findIndex((p) => p.id === part.id);

            if (index < 0) parts.push(part);
            else parts[index] = part;
          }
        }),
      delete: (target: string) =>
        edit((parts) => {
          const i = parts.findIndex((p) => p.id === target);

          if (i >= 0) parts.splice(i, 1);
        }),
    };
  }
  const methods: IngestionMethods<M, O, R> = {
    ingest: <T>(
      input: SourceDocument<M> | DocumentStream<T>,
      options?: O & Partial<SourceMapping<T, M>>,
    ) => serial(() => run(input, options ?? ({} as O))),
    sync: <T>(input: DocumentStream<T>, options: O & Sync & Partial<SourceMapping<T, M>>) =>
      serial(() => run(input, options, true)),
    ingestBatches: <T>(
      input: DocumentStream<T>,
      opts?: O & BatchOptions & Partial<SourceMapping<T, M>>,
    ) =>
      serial(async () => {
        const options = opts ?? ({} as O & BatchOptions);
        const size = options.batchSize ?? 100;

        if (!Number.isSafeInteger(size) || size < 1)
          throw new RangeError("Expected a positive batchSize");

        if (options.sync && !options.scope?.trim()) throw new TypeError("Sync requires a scope");

        if (options.sync && !options.dryRun) config.validatePruning?.(options);

        const keep = options.sync ? new Set<string>() : undefined;
        const start = performance.now();
        let batch: T[] = [];
        let total: IngestionSummary | undefined;
        async function flush(last: boolean) {
          const { summary } = await run(batch, options, last && options.sync, keep);

          if (!total) total = summary;
          else {
            for (const k of Object.keys(
              summary.documents,
            ) as (keyof IngestionSummary["documents"])[])
              total.documents[k] += summary.documents[k];
            for (const k of Object.keys(summary.chunks) as (keyof IngestionSummary["chunks"])[])
              total.chunks[k] += summary.chunks[k];
            total.computations.generated += summary.computations.generated;
            total.computations.reused += summary.computations.reused;
          }

          batch = [];
        }
        for await (const item of input) {
          options.abortSignal?.throwIfAborted();
          batch.push(item);

          if (batch.length === size) await flush(false);
        }
        await flush(true);
        return { ...total!, durationMs: performance.now() - start };
      }),
    document,
  };
  return {
    methods,
    resolveIds: (ids: string | readonly string[], scope?: string) => {
      if (scope !== undefined && !scope.trim()) throw new TypeError("Expected a non-empty scope");

      return [...new Set(typeof ids === "string" ? [ids] : ids)].map((id) => scoped(id, scope));
    },
    ready,
    forget: <T>(ids: readonly string[], remove: (previous: PriorRecords<M>[]) => Promise<T>) =>
      serial(async () => {
        const records = ids.flatMap(previous);
        await begin(ids);
        const result = await remove(records);
        const next = new Map(entries);
        for (const id of ids) next.delete(id);
        await finish(next, ids);
        return result;
      }),
    matchedIndex: (id: string, text?: string) => {
      const matches = entries.get(id)?.chunks.filter((c) => c.text === text);
      return matches?.length === 1 ? matches[0]?.index : undefined;
    },
    neighbors: (id: string, index: number, count: number) => {
      if (!Number.isSafeInteger(count) || count < 0)
        throw new RangeError("neighbors must be a non-negative integer");

      return structuredClone(
        entries.get(id)?.chunks.slice(Math.max(0, index - count), index + count + 1) ?? [],
      );
    },
  };
}

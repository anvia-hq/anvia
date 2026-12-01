import type { SqlDriver, SqlQuery, SqlRow } from "./sql/driver.js";
import { SqlRsiStore, type SqlRsiStoreOptions } from "./sql/store.js";

export { prismaRsiModelNames, prismaRsiSchema } from "./prisma-schema.js";

/** Raw SQL surface of a PrismaClient (or its interactive transaction client). */
export interface PrismaRawClient {
  $queryRawUnsafe(query: string, ...values: unknown[]): Promise<unknown>;
}

/** Subset of `PrismaClient` used by `PrismaRsiStore`. Any generated PostgreSQL client satisfies it. */
export interface PrismaClientLike extends PrismaRawClient {
  $transaction<T>(
    fn: (tx: never) => Promise<T>,
    options?: { maxWait?: number; timeout?: number; isolationLevel?: never },
  ): Promise<T>;
}

/** Options for `PrismaRsiStore`. */
export type PrismaRsiStoreOptions = Omit<SqlRsiStoreOptions, "schema"> & {
  /** Interactive transaction timeouts. Defaults: `maxWait` 10 seconds, `timeout` 60 seconds. */
  readonly transaction?: { readonly maxWait?: number; readonly timeout?: number } | undefined;
};

/**
 * Multi-host RSI storage over a PostgreSQL `PrismaClient`.
 * Add the models from {@link prismaRsiSchema} to your `schema.prisma` and run `prisma migrate`.
 */
export class PrismaRsiStore extends SqlRsiStore {
  constructor(client: PrismaClientLike, options: PrismaRsiStoreOptions = {}) {
    const { transaction, ...rest } = options;
    super(prismaDriver(client, transaction), { ...rest, schema: "verify" }, "prisma");
  }
}

/** Creates a `PrismaRsiStore` backed by a PostgreSQL `PrismaClient`. */
export function createPrismaRsiStore(
  client: PrismaClientLike,
  options: PrismaRsiStoreOptions = {},
): PrismaRsiStore {
  return new PrismaRsiStore(client, options);
}

/** Adapts a PostgreSQL `PrismaClient` to the `SqlDriver` seam. */
export function prismaDriver(
  client: PrismaClientLike,
  transaction: PrismaRsiStoreOptions["transaction"] = {},
): SqlDriver {
  const run =
    (target: PrismaRawClient): SqlQuery =>
    async (text, params = []) =>
      ((await target.$queryRawUnsafe(text, ...params)) ?? []) as SqlRow[];

  return {
    query: run(client),
    transaction: (fn) =>
      client.$transaction(async (tx) => fn(run(tx as PrismaRawClient)), {
        maxWait: transaction.maxWait ?? 10_000,
        timeout: transaction.timeout ?? 60_000,
      } as never),
  };
}

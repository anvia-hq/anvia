/** Prisma model names backing `@anvia/rsi/prisma`. */
export const prismaRsiModelNames = [
  "AnviaRsiMeta",
  "AnviaRsiRevision",
  "AnviaRsiRollout",
  "AnviaRsiRun",
  "AnviaRsiSignal",
  "AnviaRsiEvalReceipt",
  "AnviaRsiCycle",
  "AnviaRsiLock",
] as const;

/** Prisma schema snippet defining the PostgreSQL tables used by `PrismaRsiStore`. */
export const prismaRsiSchema = `model AnviaRsiMeta {
  singleton Int @id
  version   Int

  @@map("anvia_rsi_meta")
}

model AnviaRsiRevision {
  seq       BigInt @unique @default(autoincrement())
  id        String @id
  agentId   String @map("agent_id")
  scopeKey  String @default("") @map("scope_key")
  status    String
  createdAt String @map("created_at")
  record    String

  @@index([agentId, scopeKey, seq(sort: Desc)], map: "anvia_rsi_revisions_agent")
  @@map("anvia_rsi_revisions")
}

model AnviaRsiRollout {
  agentId  String @map("agent_id")
  scopeKey String @default("") @map("scope_key")
  record   String

  @@id([agentId, scopeKey])
  @@map("anvia_rsi_rollouts")
}

model AnviaRsiRun {
  seq        BigInt  @unique @default(autoincrement())
  runId      String  @id @map("run_id")
  agentId    String  @map("agent_id")
  revisionId String  @map("revision_id")
  role       String
  scopeKey   String? @map("scope_key")
  createdAt  String  @map("created_at")
  record     String

  @@index([agentId, revisionId, seq(sort: Desc)], map: "anvia_rsi_runs_agent_rev")
  @@index([agentId, scopeKey, seq(sort: Desc)], map: "anvia_rsi_runs_agent_scope")
  @@map("anvia_rsi_runs")
}

model AnviaRsiSignal {
  seq        BigInt @unique @default(autoincrement())
  id         String @id
  runId      String @map("run_id")
  agentId    String @map("agent_id")
  revisionId String @map("revision_id")
  createdAt  String @map("created_at")
  record     String

  @@index([agentId, revisionId, seq(sort: Desc)], map: "anvia_rsi_signals_agent")
  @@index([runId], map: "anvia_rsi_signals_run")
  @@map("anvia_rsi_signals")
}

model AnviaRsiEvalReceipt {
  seq        BigInt @unique @default(autoincrement())
  id         String @id
  agentId    String @map("agent_id")
  revisionId String @map("revision_id")
  createdAt  String @map("created_at")
  record     String

  @@index([revisionId, seq(sort: Desc)], map: "anvia_rsi_eval_receipts_rev")
  @@index([agentId, seq(sort: Desc)], map: "anvia_rsi_eval_receipts_agent")
  @@map("anvia_rsi_eval_receipts")
}

model AnviaRsiCycle {
  seq       BigInt @unique @default(autoincrement())
  id        String @id
  agentId   String @map("agent_id")
  scopeKey  String @default("") @map("scope_key")
  createdAt String @map("created_at")
  record    String

  @@index([agentId, scopeKey, seq(sort: Desc)], map: "anvia_rsi_cycles_agent")
  @@map("anvia_rsi_cycles")
}

model AnviaRsiLock {
  lockKey   String @id @map("lock_key")
  owner     String
  expiresAt String @map("expires_at")

  @@map("anvia_rsi_locks")
}
`;

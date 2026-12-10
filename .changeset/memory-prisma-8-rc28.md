---
"@anvia/memory-prisma": minor
---

The Prisma 8 (`@anvia/memory-prisma/v8`) integration now targets `@prisma/orm-postgres` `8.0.0-rc.28`, which requires the `prisma@8.0.0-rc.42` CLI to emit a contract — the previous `8.0.0-rc.27` CLI fails on an rc.28 contract with `CLI.UNEXPECTED: Cannot use 'in' operator to search for 'kind' in typeChoice`.

rc.28 also renames the client's contract-verification option from `verifyMarker` to `verifyContractSignature` (`'onFirstUse' | false`). Existing Prisma 8 callers should rename `verifyMarker: false` to `verifyContractSignature: false`; the behavior is unchanged, so the Prisma 7 migration-ownership flow still works the same way. rc.28 additionally raises its `temporal-polyfill` peer from `^1.0.4` to `^1.0.8`, which `/v8` now declares as an optional peer.

The tested CLI ships Composer `0.42.0`, which pins Alchemy `2.0.0-beta.87` and Effect `4.1.4` together, so the `alchemy@2.0.0-beta.83>@effect/*` overrides that earlier Prisma 8 CLIs needed are no longer required.

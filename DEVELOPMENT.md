# Development

This guide describes the local development workflow for Anvia.

## Requirements

- Bun 1.4.4, as declared by `packageManager` in `package.json`.
- Node.js 20 or newer (24 recommended for Vitest and `node:sqlite` tests).
- Docker, only for cookbook examples that use local services such as ChromaDB.

Install dependencies from the repository root:

```sh
bun install
```

### Windows

Windows Developer Mode enables the file symlink test on machines without symlink privileges.

If your checkout and Bun cache are on different drives, set a same-drive cache in
PowerShell before installing. This lets Bun hardlink packages with long paths.

```powershell
$env:BUN_INSTALL_CACHE_DIR = Join-Path (Get-Location) "node_modules/.bun-cache"
bun install
bun run build
bun run test
```

## Repository Layout

```txt
.
├── cookbook/                         # Runnable learning path
├── packages/
│   ├── core/                     # @anvia/core
│   ├── embedding-*/              # Embedding adapters
│   ├── logger/                   # @anvia/logger
│   ├── observability-*/          # Observability adapters
│   ├── provider-*/               # Provider adapters
│   ├── react/                    # @anvia/react
│   ├── server/                   # @anvia/server
│   ├── tool-*/                   # Tool packages
│   └── vector-*/                 # Vector store adapters
├── tests/
│   ├── compat/peer-core/         # Cross-package type compatibility
│   └── integration/langfuse/     # Manual Langfuse verification
└── bin/                          # Local maintenance scripts
```

The workspace is declared in `package.json` (`workspaces`) and uses `bunfig.toml` (`linker = "isolated"`):

- `packages/*`
- `cookbook`
- `tests/*/*`

## Common Commands

Run these from the repository root:

```sh
bun run typecheck
bun run test
bun run build
bun run check
bun run check:fix
bun run format
```

Use package filters for faster iteration:

```sh
bun --filter @anvia/core typecheck
bun --filter @anvia/core test
bun --filter @anvia/core build

bun --filter @anvia/openai typecheck
bun --filter @anvia/openai test

bun --filter @anvia/studio typecheck
bun --filter @anvia/studio test
bun --filter @anvia/studio build

bun --filter cookbook typecheck
```

## Environment Variables

Create a local `.env` file when running provider-backed examples:

```sh
OPENROUTER_API_KEY=...
OPENAI_API_KEY=...
GEMINI_API_KEY=...
MISTRAL_API_KEY=...
```

Use `.env.example` as the public template. Never commit real secrets.

## Cookbook

The cookbook lives in `cookbook` and is exposed through root scripts.

Run the first basic example:

```sh
bun run cookbook:basics:01
```

Run the default example for each learning path:

```sh
bun run cookbook:basics
bun run cookbook:tools
bun run cookbook:structured-output
bun run cookbook:providers
bun run cookbook:pipelines
bun run cookbook:retrieval
bun run cookbook:multi-agent
bun run cookbook:evals
bun run cookbook:studio
bun run cookbook:integrations
```

Some retrieval examples need local services. Start ChromaDB before running Chroma-backed examples:

```sh
docker compose -f cookbook/compose.cookbook.yml up -d
```

## Package Development

Package manifests follow a consistent shape:

- Source files live under `src/`.
- Tests usually live under `test/`.
- Build output goes to `dist/`.
- Public package entry points are declared in `exports`.
- Build scripts use `tsdown` for package output.
- Typechecking uses `tsrs --noEmit`.
- Tests use `vitest run`.

When adding a public entry point:

1. Add the source file.
2. Add it to the package build command if needed.
3. Add it to `exports`.
4. Add tests or examples.
5. Run package-scoped build, typecheck, and tests.

## Dependency Maintenance

Run the upstream dependency report:

```sh
bin/check-upstream-deps.sh
```

Useful options:

```sh
bin/check-upstream-deps.sh --filter openai
bin/check-upstream-deps.sh --filter hono
bin/check-upstream-deps.sh --json
bin/check-upstream-deps.sh --fail-on-update
```

The script checks external runtime dependencies declared by packages under `packages/` and ignores local workspace dependencies.

When applying updates, use package-scoped Bun commands:

```sh
bun add --cwd packages/provider-openai openai@^x.y.z
bun add --cwd packages/core zod@^x.y.z
```

After dependency updates, run:

```sh
bin/check-upstream-deps.sh
bun run typecheck
bun run test
```

Keep related schema dependencies aligned across examples and packages. Multiple installed Zod minor versions can make TypeScript treat schemas as incompatible.

## Generated And Build Output

Do not edit `dist/` by hand. Generated files should be changed by their generator and reviewed like any other output.

If a command rewrites generated files unexpectedly, inspect the diff before committing it.

## Pre-Commit Checks

Husky is installed through the `prepare` script. Use the repository scripts directly when checking work manually:

```sh
bun run check:staged
bun run check
bun run typecheck
bun run test
```

## Troubleshooting

If workspace types look inconsistent after dependency changes:

```sh
bun install
bun run typecheck
```

If Bun installs multiple copies of a schema or SDK package, align the direct dependency ranges in every workspace that imports it.

If a package build passes but examples fail, check whether examples directly import the same dependency used by `@anvia/core` or a provider wrapper.

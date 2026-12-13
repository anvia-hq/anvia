# @anvia/cli guide

[Package overview](../../packages/cli/README.md)

CLI and interactive wizards for the Anvia ecosystem. Requires Bun 1.3.14+ or Node.js 20.18.1+.

## Commands

```sh
anvia                                  # interactive wizard (TTY) or help
anvia --version

anvia memory list
anvia memory init [sqlite|postgres|drizzle|prisma] [options]
anvia memory check [sqlite|postgres|drizzle|prisma] [--env-var <name>] [--schema <path>] [--contract <path>] [--prisma-version <7|8>]

anvia sandbox init [docker|remote] [options]
anvia sandbox create-image [options]
anvia sandbox check [docker|remote] [--image <ref>] [--docker-path <path>]

anvia ui init [next|vite] [--force]
anvia ui list
anvia ui add [items...] [--force]
anvia ui update [items...]             # preview (interactive prompt in TTY)
anvia ui update [items...] --apply

anvia skills list
anvia skills init [skills...] [--claude] [--codex] [--cursor] [--agents] [--dir <path>] [--force]
anvia skills update [skills...] [--claude] [--codex] [--cursor] [--agents] [--dir <path>] [--apply]
```

Global options supported on all commands:

- `--cwd <path>`: target project directory
- `-y, --yes`: disable interactive prompts (use flag defaults; `update` still requires `--apply`)
- `--json`: emit machine-readable JSON output
- `-h, --help`: show help
- `-v, --version`: show CLI version

## Interactive vs scriptable mode

When invoked in a terminal without required arguments (such as `anvia`, `anvia memory init`,
`anvia ui`, `anvia ui add`, or `anvia skills init`), `@anvia/cli` launches interactive
`@clack/prompts` wizards pre-populated with auto-detected project settings (Next.js vs Vite,
Drizzle/Prisma/PostgreSQL/SQLite memory stack, and existing `.claude/skills`, `.cursor/rules`,
and `AGENTS.md` integrations).

When invoked in CI, piped output, or with `--yes` / `--json`, prompts are bypassed and commands
behave deterministically from CLI flags.

## Session Memory (`anvia memory`)

`memory list` displays all four durable memory backends (`sqlite`, `postgres`, `drizzle`, `prisma`),
their packages, installation status, and recommended default for the current project.

`memory init` runs an interactive wizard in TTY mode (or applies flag defaults non-interactively):

- **SQLite** (`@anvia/memory-sqlite`): writes `memory.ts` / `memory.mjs` using `SqliteMemoryClient`,
  and adds a marker-managed `.gitignore` section for the SQLite file and WAL/SHM sidecars.
- **PostgreSQL** (`@anvia/memory-postgres`): writes `memory.ts` / `memory.mjs` using
  `PostgresMemoryClient`, and adds a marker-managed `.env.example` entry for `DATABASE_URL` (or
  `--env-var`).
- **Drizzle** (`@anvia/memory-drizzle`): writes a `DrizzleMemoryStore` helper and delegates schema
  generation (`anvia-memory.ts` or `--append`) to `@anvia/memory-drizzle` when the schema file exists.
- **Prisma** (`@anvia/memory-prisma`): auto-detects Prisma 7 vs Prisma 8 (`@anvia/memory-prisma/v8`),
  writes a `PrismaMemoryStore` helper, and delegates model/contract generation to
  `@anvia/memory-prisma`.

Pass `--dry-run` to preview the plan without writing or installing packages, `--no-install` to skip
package installation, and `--skip-schema` to skip delegated Drizzle/Prisma schema generation.

`memory check` verifies `@anvia/core`, the installed `@anvia/memory-*` package, runtime requirements
(`node:sqlite` / Bun for SQLite, `DATABASE_URL` for PostgreSQL), and Drizzle/Prisma peer packages
and generated schemas.

## Agent Sandboxes (`anvia sandbox`)

`sandbox init` runs an interactive wizard (or applies CLI flags non-interactively) to install
`@anvia/sandbox` and scaffold a typed `sandbox.ts` / `sandbox.mjs` helper:

- **Local Docker (`docker`)**: wires `DockerSandboxClient` and `sandboxToolkit` with configurable
  `--image`, `--pull`, `--workspace` (`ephemeral` or `docker-volume` with `--volume`), `--network`
  (`none` or `bridge`), and optional `--approve-exec` approval gating.
- **Remote Daemon Hub (`remote`)**: wires `RemoteSandboxHub` (`@anvia/sandbox/remote`),
  `sandboxToolkit`, optional `--desktop` (`desktopToolkit`), and a marker-managed `.env.example`
  section for `ANVIA_SANDBOX_HUB_PORT`, `ANVIA_CONTROL_URL`, and `ANVIA_SANDBOX_TOKEN`.

`sandbox create-image` forwards all options directly to `@anvia/sandbox`'s `create-image` builder
(for example `--name`, `--runtime`, `--feature`, `--apt`, `--npm`, `--uv`, `--from`, `--no-build`,
`--dry-run`, `--force`).

For a Linux desktop image, add `--feature desktop` (a bare desktop with `openbox`) or
`--feature desktop-shell` (a dock, theme, terminal, file manager and Chromium launcher).

`sandbox check` verifies `@anvia/core`, `@anvia/sandbox`, Node.js `>= 20.12.0`, Docker CLI/daemon
and optional local `--image` (in `docker` mode), or `ANVIA_SANDBOX_TOKEN` and `ANVIA_CONTROL_URL`
(in `remote` mode), exiting with code `1` if required checks fail.

## Editable UI components (`anvia ui`)

`ui init` auto-detects Next.js or Vite from `package.json` and configures shadcn. `ui list` lists
all available chat items (`chat`, `thread`, `message`, `composer`, `attachment`, `markdown`,
`tool-fallback`, `generative-ui`) and RSI items (`rsi-feedback`, `rsi-diff`, `rsi-rollout`, `rsi-approvals`,
`rsi-console`), marking installed ones. `ui add` installs one or more items and writes editable
components below the components alias in `components.json` (resolving `tsconfig.json`/`jsconfig.json`
including JSONC comments, trailing commas, and relative `extends` chains).

`ui update` evaluates a read-only update plan first. Pass `--apply` to write updates non-interactively,
or confirm the prompt in an interactive terminal.

## Agent Skills (`anvia skills`)

`skills list` shows bundled Anvia skills (excluding cookbook demo skills such as `release-notes`).
`skills init` copies selected (or all) skills into `./skills` (override with `--dir <path>`),
preserving executable file permissions and skipping locally modified files unless `--force` is
supplied. Target flags configure coding-agent adapters:

- `--claude`: self-contained copies in `.claude/skills/`
- `--cursor`: on-demand `.cursor/rules/<name>.mdc` pointers
- `--agents` / `--codex`: marker-scoped `<!-- anvia-skills:start/end -->` section in `AGENTS.md`

`skills update` automatically detects already-configured adapters (`.claude/skills`, `.cursor/rules`,
and `AGENTS.md` markers) when no target flags are passed, evaluates a read-only preview plan, and
writes changes when `--apply` is passed or confirmed interactively.

## Try the development build

From the Anvia repository root:

```sh
bun install --frozen-lockfile
bun --filter '@anvia/cli...' build
node packages/cli/dist/cli.js --help
node packages/cli/dist/cli.js skills list --json
```

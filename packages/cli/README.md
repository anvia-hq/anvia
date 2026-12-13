# @anvia/cli

CLI and interactive wizards for the Anvia ecosystem.

Requires Bun 1.3.14+ or Node.js 20.18.1+.

## Interactive wizard

Run with no arguments in a terminal to launch the interactive wizard:

```sh
bunx @anvia/cli
```

Every command also supports non-interactive flags (`--cwd <path>`, `--yes`, `--json`, `--help`,
`--version`) for scripts, CI, and coding agents.

## Session Memory (`anvia memory`)

```sh
bunx @anvia/cli memory list
bunx @anvia/cli memory init
bunx @anvia/cli memory init sqlite --db-path data/anvia-memory.sqlite
bunx @anvia/cli memory check
```

`memory init` auto-detects your stack (`drizzle-orm`, Prisma 7/8, `pg`, or SQLite), installs
`@anvia/memory-<backend>`, generates a typed `memory.ts` helper, patches `.gitignore` or
`.env.example`, and delegates Drizzle/Prisma schema generation to the installed package.

## Agent Sandboxes (`anvia sandbox`)

```sh
bunx @anvia/cli sandbox init
bunx @anvia/cli sandbox init docker --image node:22-bookworm --approve-exec
bunx @anvia/cli sandbox init remote --desktop
bunx @anvia/cli sandbox create-image
bunx @anvia/cli sandbox check
```

`sandbox init` installs `@anvia/sandbox`, generates a typed `sandbox.ts` helper for local Docker
(`DockerSandboxClient`) or remote daemons (`RemoteSandboxHub` + optional `desktopToolkit`), and
patches `.env.example` for remote mode. `sandbox create-image` delegates to `@anvia/sandbox`'s
custom Dockerfile/context builder, and `sandbox check` verifies Docker or remote env readiness.

## Agent Skills (`anvia skills`)

```sh
bunx @anvia/cli skills list
bunx @anvia/cli skills init --codex
bunx @anvia/cli skills update
bunx @anvia/cli skills update --apply
```

`skills init` creates local `skills/` trees (or `--dir <path>`) and configures optional adapters
(`--claude`, `--codex`, `--cursor`, `--agents`). You can also pass specific skill names
(`skills init anvia-agent anvia-rag`). `skills update` auto-detects configured adapters and previews
changes before writing.

## Editable UI components (`anvia ui`)

In an existing Next.js or Vite application:

```sh
bunx @anvia/cli ui init
bunx @anvia/cli ui list
bunx @anvia/cli ui add chat
bunx @anvia/cli ui add rsi-feedback rsi-console
bunx @anvia/cli ui update
bunx @anvia/cli ui update --apply
```

`ui init` auto-detects Next.js or Vite and configures shadcn; `ui add` accepts one or more chat items
(`chat`, `thread`, `message`, `composer`, `attachment`, `markdown`, `tool-fallback`, `generative-ui`) or RSI control
items (`rsi-feedback`, `rsi-diff`, `rsi-rollout`, `rsi-approvals`, `rsi-console`) and writes
editable components under your configured components alias.

## Install locally

```sh
bun add -d @anvia/cli
bunx anvia --help
```

## Learn more

- [CLI commands and architecture](https://github.com/anvia-hq/anvia/blob/main/docs/packages/cli.md)
- [React hooks and headless UI](https://github.com/anvia-hq/anvia/tree/main/packages/react#readme)
- [Bundled Agent Skills](https://github.com/anvia-hq/anvia/tree/main/skills)

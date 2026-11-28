# @anvia/cli

CLI and interactive wizards for the Anvia ecosystem.

Requires Node.js 20.18.1 or newer.

## Interactive wizard

Run with no arguments in a terminal to launch the interactive wizard:

```sh
pnpm dlx @anvia/cli
```

Every command also supports non-interactive flags (`--cwd <path>`, `--yes`, `--json`, `--help`,
`--version`) for scripts, CI, and coding agents.

## Session Memory (`anvia memory`)

```sh
pnpm dlx @anvia/cli memory list
pnpm dlx @anvia/cli memory init
pnpm dlx @anvia/cli memory init sqlite --db-path data/anvia-memory.sqlite
pnpm dlx @anvia/cli memory check
```

`memory init` auto-detects your stack (`drizzle-orm`, Prisma 7/8, `pg`, or SQLite), installs
`@anvia/memory-<backend>`, generates a typed `memory.ts` helper, patches `.gitignore` or
`.env.example`, and delegates Drizzle/Prisma schema generation to the installed package.

## Agent Skills (`anvia skills`)

```sh
pnpm dlx @anvia/cli skills list
pnpm dlx @anvia/cli skills init --codex
pnpm dlx @anvia/cli skills update
pnpm dlx @anvia/cli skills update --apply
```

`skills init` creates local `skills/` trees (or `--dir <path>`) and configures optional adapters
(`--claude`, `--codex`, `--cursor`, `--agents`). You can also pass specific skill names
(`skills init anvia-agent anvia-rag`). `skills update` auto-detects configured adapters and previews
changes before writing.

## Editable UI components (`anvia ui`)

In an existing Next.js or Vite application:

```sh
pnpm dlx @anvia/cli ui init
pnpm dlx @anvia/cli ui list
pnpm dlx @anvia/cli ui add chat
pnpm dlx @anvia/cli ui update
pnpm dlx @anvia/cli ui update --apply
```

`ui init` auto-detects Next.js or Vite and configures shadcn; `ui add` accepts one or more items
(`chat`, `thread`, `message`, `composer`, `attachment`, `markdown`, `tool-fallback`) and writes
editable components under your configured components alias.

## Install locally

```sh
pnpm add -D @anvia/cli
pnpm exec anvia --help
```

## Learn more

- [CLI commands and architecture](https://github.com/anvia-hq/anvia/blob/main/docs/packages/cli.md)
- [React hooks and headless UI](https://github.com/anvia-hq/anvia/tree/main/packages/react#readme)
- [Bundled Agent Skills](https://github.com/anvia-hq/anvia/tree/main/skills)

# Contributing to Anvia

Thanks for taking the time to improve Anvia. This project is a TypeScript Bun workspace for provider-agnostic AI runtime primitives, provider adapters, vector stores, observability integrations, Studio, and runnable examples.

## Before You Start

- Read [README.md](README.md) for the product shape, package list, and cookbook path.
- Read [DEVELOPMENT.md](DEVELOPMENT.md) for local setup, workspace commands, and release-adjacent maintenance notes.
- Follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) in all project spaces.

## Contribution Scope

Good contributions usually fall into one of these areas:

- Core runtime fixes or focused feature work in `packages/core`.
- Provider adapter fixes in `packages/provider-*`.
- Vector store or embedding adapter fixes in `packages/vector-*` and `packages/embedding-*`.
- Studio runtime or UI fixes in `packages/tool-studio`.
- Cookbook examples that clarify an existing workflow or introduce a missing one.
- Documentation updates in package READMEs. Website documentation contributions belong in the
  separate [`anvia-hq/documentation`](https://github.com/anvia-hq/documentation) repository.
- Tests that capture bugs, edge cases, or public behavior.

Keep changes scoped. Avoid mixing dependency updates, formatting churn, generated output, and feature work unless they are needed for the same change.

## Workflow

1. Create a branch from the current main development branch.
2. Install dependencies with `bun install`.
3. Make the smallest coherent change.
4. Add or update tests for behavior changes.
5. Run the relevant package checks while developing.
6. Run workspace validation before opening a pull request.

```sh
bun run typecheck
bun run test
bun run check
```

For package-scoped work, prefer filtered commands during iteration:

```sh
bun --filter @anvia/core typecheck
bun --filter @anvia/core test
bun --filter @anvia/studio typecheck
bun --filter @anvia/studio test
bun --filter cookbook typecheck
```

## Pull Requests

Pull requests should include:

- A clear summary of what changed and why.
- The validation commands you ran.
- Any known limitations or follow-up work.
- Screenshots or short recordings for visible Studio UI changes.
- Notes for breaking changes, migration needs, or dependency updates.

Before requesting review, make sure:

- `bun.lock` is updated only when dependencies changed.
- Generated files are either intentionally committed or left untouched.
- Public API changes include docs or cookbook examples when useful.
- New package exports are reflected in the package `exports` map.

## Code Style

- Use TypeScript and existing project patterns.
- Keep public APIs explicit and stable.
- Prefer typed schemas and runtime validation at tool and extraction boundaries.
- Keep provider-specific behavior inside provider packages.
- Keep `@anvia/core` free of optional provider SDK dependencies.
- Use Oxlint and Oxfmt through the existing scripts rather than invoking them ad hoc.
- Avoid unrelated refactors in bug-fix pull requests.

### JSDoc Convention

Public exports in `packages/*` carry JSDoc so that editor hover documentation
stays useful. `packages/core/src/completion/types.ts` is the reference example.

Rules:

- Document every exported symbol with one concise line focused on intent, not
  on restating the name.
- Document a property only when it carries non-obvious information:
  - a non-obvious default (use a `@default` tag rather than prose),
  - conditional behavior ("Present only when...", "Rejected by models without..."),
  - a non-obvious unit, subset relation, or invariant,
  - a deprecation (use `@deprecated` with a concrete migration snippet).
- Discriminated unions get a bullet list on the type explaining each variant.
- Leave obviously named properties undocumented. Never restate the name.
- Never guess semantics in a comment. Verify the behavior in code, or omit the
  comment and leave a question for review.
- Private helpers (`src/internal/**`, non-exported functions) stay undocumented
  unless the implementation trick is genuinely non-obvious.

## Tests

Tests live beside the package they cover, usually under `test/`. Use focused tests for narrow fixes and broader coverage when changing shared runtime behavior.

Run all tests before larger changes:

```sh
bun run test
```

Some cookbook examples require API keys or local services. Do not make ordinary unit tests depend on networked model providers.

## Dependency Updates

Anvia wraps several upstream SDKs and libraries. To check whether wrapped dependencies are current, run:

```sh
bin/check-upstream-deps.sh
```

Use filtered checks when updating a specific wrapper:

```sh
bin/check-upstream-deps.sh --filter openai
bin/check-upstream-deps.sh --filter hono
```

When updating dependencies:

- Prefer explicit package-scoped `bun add --cwd packages/<dir> package@^version` commands.
- Keep related peer dependencies aligned, especially `zod`.
- Run `bun run typecheck`, `bun run test`, and `bin/check-upstream-deps.sh` afterward.
- Call out major upstream updates in the pull request.

## Reporting Bugs

Bug reports should include:

- The package or example affected.
- A minimal reproduction or failing test case.
- Expected behavior and actual behavior.
- Bun and Node.js versions.
- Relevant provider, model, or local service details.

Do not include API keys, secrets, private prompts, customer data, or credentials in issues, pull requests, logs, screenshots, or traces.

## Security

If you find a security issue, do not open a public issue with exploit details. Contact the maintainers privately with the smallest useful reproduction and impact description.

Security-sensitive areas include tool execution, file access, MCP integrations, provider credentials, tracing payloads, Studio approval flows, and any code that handles user-controlled input.

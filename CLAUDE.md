# Claude bot

Telegram bot with per-user credits paid in Telegram Stars. Rules live in separate files:

@docs/PROJECT_RULES.md
@REVIEW.md

## Commands

- Install: `pnpm install --frozen-lockfile` (Node from `.nvmrc`)
- Lint and format: `pnpm check`
- Typecheck: `pnpm typecheck`
- Tests: `pnpm test`; with the 100% gate: `pnpm test:coverage`
- Mutation tests: `pnpm mutate` (full run: `pnpm exec stryker run --force`)

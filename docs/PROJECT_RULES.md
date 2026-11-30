# Project rules

Source of truth: the build prompt (kept by the owner). This file holds the rules agents must follow in this repo. graphify manages only the `## graphify` block in `CLAUDE.md`; do not put project rules there.

## Scope

- Phase 1: Telegram bot MVP. No `/model` command (default model from config, Sonnet 5.5). No refunds. Payments only in Telegram Stars (XTR). Phase 2 (Mini App) starts only after Phase 1 is verified.
- Do not expand scope without asking the owner.

## Documentation discipline

- Read the current official docs before using any API, package or option. Never invent methods, parameters, package names or model names. If it cannot be confirmed in official docs, stop and ask.
- Cite every non-obvious choice in `NOTES.md`.

## Stack

Node.js 26 (see `.nvmrc`), pnpm only (version pinned in `package.json`), TypeScript strict (pinned 6.0.3, see `NOTES.md`), NestJS, grammY, PostgreSQL via TypeORM migrations, Redis, Vitest, Biome (no ESLint, no Prettier), Stryker.

## TDD (non-negotiable)

1. Write a failing test, run it, confirm it fails for the right reason.
2. Write the minimum code to pass. 3. Refactor green. 4. Run Stryker on the new code and kill survivors with tests.

- 100% statements, branches, functions and lines on all non-UI code. The only exclusion is `src/ui/**`, declared in `vitest.config.mjs`. No ignore comments, no assertion-free tests.
- Never disable mutants, exclude files or lower `break` to pass a run. Only documented equivalent mutants may be disabled, with a reason.
- Automated tests never call the real Claude API or live Telegram payments.

## Money

Balances are integers (never floats), changed only inside database transactions. Credits are granted only after `successful_payment`, and idempotently.

## Process

- Feature branch, small commits (tests and code together), PR with What changed / How it was tested / Risks / How to revert. Never push to `main`.
- Wait for the owner's approval before each commit during the setup phase.
- PRs touching payments get label `needs-human-review`; only the owner merges them.
- Update the graphify graph at the end of every stage and before every PR; treat inferred edges as unverified.
- After a non-payment PR is reviewed and merged, do not ask the owner: start the next planned feature in a new session straight away (one feature per session). Payment PRs still stop for the owner.

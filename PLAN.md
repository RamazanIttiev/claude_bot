# Phase 1 Plan: Telegram Claude Bot MVP

Status: DRAFT, waiting for approval. No code written, no docs read yet. Everything marked "(verify)" is a proposal that the docs must confirm before it is used.

Decisions already made: no refunds; TDD in every stage (tests are not a last stage); `graphify-out/` is gitignored; no `/model` command in Phase 1 (default model Sonnet 5.5, set by config only); Vitest as test runner; pricing values are placeholders; non-owners get no free credit.

## 0. Graphify status

- Installed: `graphifyy` v0.7.13 as a uv tool at `~/.local/bin/graphify` (not in pip/pipx).
- Skill already registered: `~/.claude/skills/graphify` exists (global). I will not run `graphify install` unless the README says project scope is needed.
- To verify before use: the README confirms `Graphify-Labs/graphify` and `graphifyy` are official; the Python used by the uv tool is inside the README range (system python3 is 3.14.6, the README range was "3.11.5 to 3.14"); whether 0.7.13 is old against the README. If either looks off I tell you before touching anything.
- Not done yet (needs code to exist): `/graphify .`, `graphify claude install`. After it runs I report exactly which files changed (`CLAUDE.md`, `.claude/settings.json`) and check that none of our content moved.
- `graphify-out/` goes into `.gitignore`. Secrets and `.env*` are excluded from the run as the README describes.
- Our rules live in `docs/PROJECT_RULES.md` and `REVIEW.md`, imported from a short `CLAUDE.md` using the syntax from the Claude Code memory docs (verify; no assumed syntax). The `## graphify` section stays graphify's only.

## 1. Documentation I will read first

| Area        | Pages                                                                                                                                                                                                                                                                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Graphify    | README at github.com/Graphify-Labs/graphify                                                                                                                                                                                                                                                                                              |
| Claude Code | Memory / CLAUDE.md imports; GitHub Actions (`code.claude.com/docs/en/github-actions`); code review; subagents; `anthropics/claude-code-action` README                                                                                                                                                                                    |
| Telegram    | Bot API reference (core.telegram.org/bots/api): sendMessage limits, editMessageText, deleteMessage, sendChatAction, payments/invoices, `successful_payment`, `pre_checkout_query`, parse modes and escaping; Bot Payments (Stars) page; Stars payments page; Bot Platform Developer ToS section 6; test environment docs; webhooks guide |
| grammY      | Getting started, middleware, sessions, error handling, deployment (long polling vs webhooks), runner plugin, auto-retry plugin, rate-limit (throttler) plugin, payments                                                                                                                                                                  |
| Anthropic   | Claude API docs: Messages API, models overview, usage/token fields, errors and rate limits, retries and timeouts, streaming, prompt caching; the `claude-api` skill from anthropics/skills; TypeScript SDK README; Usage Policy and commercial terms on building products / reselling                                                    |
| NestJS      | Modules, providers, DI, Configuration, Lifecycle events and shutdown hooks, Testing, Terminus health checks, TypeORM integration                                                                                                                                                                                                         |
| TypeORM     | Entities, migrations, transactions, DataSource, column types (numeric/bigint)                                                                                                                                                                                                                                                            |
| PostgreSQL  | Numeric types; transaction isolation and row locking (`SELECT ... FOR UPDATE`)                                                                                                                                                                                                                                                           |
| Redis       | Rate limiting patterns; chosen Node client README (verify which client the docs recommend)                                                                                                                                                                                                                                               |
| Node / TS   | Node release schedule (current LTS); tsconfig reference and strict options                                                                                                                                                                                                                                                               |
| pnpm        | Install, `--frozen-lockfile`, `packageManager` field / pinning, workspaces                                                                                                                                                                                                                                                               |
| Biome       | Configuration, linter and formatter, decorators and type-only import rules (NestJS DI risk), CI command                                                                                                                                                                                                                                  |
| Testing     | Chosen runner (Vitest candidate, see questions) and its coverage docs; Stryker docs at stryker-mutator.io (runner plugin, TypeScript checker, thresholds, incremental mode, reporters)                                                                                                                                                   |
| Docker      | Compose file reference; official postgres and redis image docs; Testcontainers only if docs justify it                                                                                                                                                                                                                                   |
| GitHub      | Branch protection / rulesets; PR templates; Actions secrets and permissions                                                                                                                                                                                                                                                              |

Anything not confirmed in those pages: I stop and ask.

## 2. Proposed architecture

Single NestJS app (modular monolith). Bot is a thin transport; all logic is in services that the Phase 2 Mini App API will reuse.

```
src/
  config/        validated env (fail fast), secrets from env only
  bot/           grammY bot, update handlers, middleware (access, rate limit), message splitting, loading message
  chat/          conversation history, /clear, system prompt from config
  claude/        Anthropic SDK wrapper, retries/timeouts, usage extraction
  credits/       balance, pricing rule (tokens -> credits + margin), deduction, usage log
  payments/      Stars invoices, pre_checkout, successful_payment, idempotent crediting
  access/        owner allowlist + positive-balance rule
  rate-limit/    Redis-backed per-user limits
  health/        liveness/readiness
  database/      TypeORM entities + migrations
```

Key choices (each to be confirmed in docs):

- **Delivery: webhooks vs long polling.** Leaning webhooks for production (stateless, fits Nest HTTP server) with long polling in local dev. grammY's deployment guide decides; I will explain the choice.
- **PostgreSQL holds:** users, chats, messages, balances, payments (unique constraint on Telegram payment charge id for idempotency), usage log.
- **Redis holds:** per-user rate-limit counters and short-lived state (e.g. in-flight request lock, loading message id). Nothing that must survive loss.
- **Money:** balances as integers in a smallest credit unit (bigint or numeric), never floats. Every balance change in a TypeORM transaction with a row lock; credit only after `successful_payment`.
- **History:** append-only messages table; cap on messages and tokens sent per request; max input length.
- **Billing:** only the `usage` fields from the Claude response.
- **Model:** one configurable model setting, default Sonnet 5.5. The exact model ID is confirmed in the Anthropic models docs before it is written into config; no model picker in Phase 1 (moved to a later phase).
- **Reply flow:** send loading message, call Claude (stream server-side only if docs recommend for long output), then replace or delete loading message and send the complete answer split to the Telegram limit; on error or timeout the loading message is always resolved.
- **Formatting:** plain text unless a documented parse mode plus escaping is verified.
- **Logging:** structured logger, no keys, no message bodies by default.

## 3. Stages (each is test-first: failing test, minimum code, refactor, then Stryker on the new code)

0. **Foundation and process.** Repo init, pnpm pinned, TS strict, Biome, test runner + coverage 100% thresholds with UI-only exclusion, Stryker config, docker compose (postgres, redis), `.env.example`, config validation, health, graceful shutdown, `CLAUDE.md` / `docs/PROJECT_RULES.md` / `REVIEW.md` / `NOTES.md` / PR template, graphify first run.
1. **Bot skeleton and access control.** grammY wired into Nest, owner allowlist, positive-balance rule, rate limiting skeleton, error boundary.
2. **Claude chat with history.** Claude wrapper, history, `/clear`, system prompt config, default model from config, input and history caps.
3. **Loading message, full-reply delivery, splitting.** Including failure and timeout paths.
4. **Credits and usage log.** Pricing rule with configurable margin, balance check before, deduction after, usage log, Redis rate limit integration tests.
5. **Stars payments.** Invoice, pre-checkout, idempotent `successful_payment` credit, test-environment verification. PRs here get `needs-human-review`; I never merge them.
6. **Docs and hardening.** README (setup, env vars, Stars test environment, deploy), NOTES.md citations, review-process retrospective.

At the end of each stage: summary of what was built, which docs it follows, what I was unsure about; graph updated before every PR.

## 4. One-time process setup (needs your approval)

- Dedicated git repo for this folder (it currently sits inside the unrelated `Projects` repo) and a GitHub remote. Which account/name?
- Branch protection on `main`: PR required, required checks, no direct or force pushes.
- CI on every PR: frozen-lockfile pnpm install, Biome check, typecheck, tests with 100% gate, Stryker (incremental on PRs, full forced run on a schedule and before release), build.
- Claude Code review workflow (official action, version pinned as docs recommend, minimal permissions, `ANTHROPIC_API_KEY` as a GitHub secret that you add).
- `@claude` mention flow for the builder to answer review comments.
- Review loop: max three rounds; payments PRs stop for you.

## 5. Resolved and remaining questions

Resolved:

1. Test runner: Vitest, with `vite-tsconfig-paths` in `vitest.config.mjs`. Note to verify in the docs: that plugin only resolves tsconfig path aliases. NestJS DI normally needs `emitDecoratorMetadata`, which Vitest's default esbuild transform does not emit. I will check what the Vitest and NestJS docs document for this and report before choosing; if the only fix is undocumented, I stop and ask.
2. Repo: https://github.com/RamazanIttiev/claude_bot.git. Branch protection set up via `gh` once the plan is approved. You add the `ANTHROPIC_API_KEY` secret (or tell me to do it via `gh` with a key you provide).
3. Pricing and margin: placeholders in config.
4. No free trial credit; owner allowlist, everyone else needs a paid balance.
5. Anthropic terms: I report anything affecting charging others and stop for your decision before the payments stage if there is a conflict.

Remaining: none.

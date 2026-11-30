# NOTES: documentation-backed decisions

Every non-obvious choice cites an official source. Entries marked OPEN wait for a decision.

## Stage 0

- **Graphify is official.** PyPI `graphifyy` lists `https://github.com/Graphify-Labs/graphify` as its repository; README on that repo names the same package. Upgraded 0.7.13 -> 0.9.123 with `uv tool upgrade graphifyy` (approved). The tool runs on Python 3.12.3 (README: 3.10+). `graphify claude install` is documented in the CLI `--help`, not in the README.
  - The registered skill at `~/.claude/skills/graphify` is still 0.7.13; the CLI prints: run `graphify install --platform claude` to update it. OPEN: not run yet.
- **Vitest with NestJS is documented.** https://docs.nestjs.com/recipes/swc has a Vitest section: build tests with SWC via `unplugin-swc` in `vitest.config`, plus a "Path aliases" subsection. So decorator metadata is handled by SWC, and `vite-tsconfig-paths` covers aliases.
- **Stryker has an official Vitest runner** (`@stryker-mutator/vitest-runner`, https://stryker-mutator.io/docs/stryker-js/vitest-runner/). It forces `perTest` coverage analysis, one worker and no coverage reporting from Vitest; Browser Mode is unsupported (fine, no UI tests).
- **Biome vs NestJS DI.** Biome's `useImportType` docs say NestJS decorators can make it suggest `import type` for classes used at runtime for injection, and recommend disabling the rule. Also `javascript.parser.unsafeParameterDecoratorsEnabled` exists in the Biome config reference (needed for parameter decorators). Limitation to report to the owner.
- **pnpm pinning:** `packageManager` field in `package.json` (https://pnpm.io/package_json).
- **Node LTS (today 2026-11-30, nodejs/Release schedule.json):** v26 is Active LTS since 2026-10-28; v24 is in maintenance LTS; installed locally is v24.11.1. OPEN: which to target.
- **Latest versions seen on npm:** NestJS 12.x, TypeORM 1.1.3, grammy 1.48.0, @anthropic-ai/sdk 1.14.0, vitest 5.1.2, Biome 2.6.9, Stryker 10.1.1, TypeScript 7.0.2. These are newer than my background knowledge, so each package's current docs and peer dependency ranges must be read before pinning. OPEN: TypeScript 7 compatibility with Nest, TypeORM, SWC decorators and the Stryker TypeScript checker.
- **FINDING: Stryker 10.1.1 fails on TypeScript 7.0.2.** `pnpm mutate` crashes with `TypeError: ts.parseConfigFileTextToJson is not a function` in `@stryker-mutator/core` (`ts-config-preprocessor.js`). The Stryker TypeScript checker docs list only `typescript >=3.6` as peer and say nothing about TS 7. Latest 6.x release on npm is 6.0.3. OPEN: pin TypeScript 6.0.3 until Stryker supports 7, or wait; owner decides.
- **Vitest 5.1.2 + `unplugin-swc` + `vite-tsconfig-paths`** (NestJS Vitest recipe) runs; first TDD slice (`src/config/env.ts`) is green with 100% coverage. `tsc --noEmit` on TS 7 works for that code.
- **TypeScript pinned to 6.0.3** (owner decision) because Stryker 10.1.1 crashes on TS 7 (see above). Revisit when Stryker documents TS 7 support.
- **Stryker with pnpm needs an explicit `plugins` list** (`@stryker-mutator/vitest-runner`, `@stryker-mutator/typescript-checker`): by default it loads `@stryker-mutator/*` from beside `core`, and pnpm's isolated layout does not put them there (https://stryker-mutator.io/docs/stryker-js/configuration/, `plugins`).
- **Incremental mode caveat observed:** after adding tests, an incremental run kept two stale "Survived" static mutants (module-level regex); `stryker run --force` showed them killed. Full forced runs are therefore required in CI on a schedule and before release, as the plan says.
- **Mutation baseline:** first full forced run = 100% on `src/config/env.ts` (16 killed, 10 compile errors from the TypeScript checker). `break` set to 100 in `stryker.config.json` (the baseline, as required; never lowered). If Stryker rejects equal high/low/break values or 100 proves unworkable, report to the owner.

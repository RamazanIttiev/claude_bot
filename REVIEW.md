# Review rules

Review against `CLAUDE.md` and `docs/PROJECT_RULES.md`. Every comment carries a severity: **blocking**, **should fix** or **nit**. Blocking comments must explain the concrete problem.

Check:

1. Correctness and edge cases; tests were written for the change and assert real outcomes.
2. Security: secrets in code or logs, input validation, authentication checks, Telegram `initData` validation, injection, unsafe markdown rendering.
3. Payments and credits: idempotent handling, credits only after `successful_payment`, balance changes in database transactions, no floating point, Telegram Stars is the only payment method.
4. Documentation compliance: no invented APIs, parameters or package names; non-obvious choices cited in `NOTES.md`.
5. Scope: nothing outside the MVP; no `/model` command or refunds in Phase 1.
6. Coverage and mutation: a lower coverage or mutation score, a lowered `break` threshold, a new coverage exclusion, a new mutate exclusion, or a disabled mutant without a reason is **blocking**.

# Request quotas and Premium pass

Replaces the token-credit balance as the user-facing limit. Decisions come from the owner (this conversation); anything unconfirmed is under Open questions.

## Behaviour

- One user message = one request, whatever its token size.
- **Free**: 50 requests per week. The week resets Monday 00:00 UTC.
- **Premium**: 50 requests per day. The day resets 00:00 UTC. It is a one-time 30-day pass bought with 250 Stars (XTR). It does not auto-renew; the user buys again.
- The user sees `Weekly Requests: 1/50` (Free) or `Daily Requests: 1/50` (Premium) via a command. The command name is an open question.
- At the limit the bot refuses the message and points to `/buy` (Free) or says when the counter resets (Premium).
- Tokens and credits stay internal for our own cost tracking in `usage_log`. Users never see them.
- The credit packs, `/buy` credit invoices and balance gate are replaced. Owners stay unlimited.

## Slices (one PR each, TDD, 100% coverage, Stryker on new code)

1. **Quota core (non-payment)** (done, PR 15): pure functions for window start and remaining requests, plus a `request_usage` store. A request counts atomically in a transaction, and a refused request does not count. The gate replaces `BalanceCheck`.
2. **Display (non-payment)** (done, PR 16): command and `/start` list show the counter and reset time.
3. **Premium pass (payment, `needs-human-review`)**: `/buy` sends one 250-Star invoice. `pre_checkout_query` validates it. `successful_payment` grants 30 days idempotently on the charge id. A repeat purchase extends from the current expiry. Premium expires by date, so no job is needed.
4. **Cleanup**: remove credit packs, balance gate and the PRICE_*/pack env where no longer used. Update `NOTES.md` and `/terms`.

## Open questions

- Command name for the counter: `/usage` (decided, shipped in PR 16).
- Do Free requests refused for the quota count a Claude call? No, the check runs before the call.
- Does a Premium request also count toward the weekly Free counter? Proposal: no, Premium has its own daily counter.
- Official Telegram docs must be re-read before slice 3 (XTR invoices, `pre_checkout_query`, `successful_payment`).

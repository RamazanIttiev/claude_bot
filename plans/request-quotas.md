# Free allowance on Haiku, then pay per usage on Sonnet

Status: DRAFT v2, waiting for the owner's approval. Replaces the earlier "Free weekly / Premium pass" plan. The Premium pass (PR 17) is dropped. Mini App work stays in Phase 2: the balance is shown in the bot only.

## Behaviour

1. **Free allowance.** Every user gets `FREE_WEEKLY_REQUESTS` (default 30) requests per week on `FREE_MODEL` (Claude Haiku). The week resets Monday 00:00 UTC. A free request costs the user nothing. It is still logged with its real token cost for our own tracking.
2. **Pay per usage.** When the free allowance is used up, a request runs on `PAID_MODEL` (Claude Sonnet) and deducts credits from the user's balance. The deduction is the real token cost (input, output, cache write, cache read at the model's price) plus `MARGIN_PERCENT`. It is not a flat price per message.
3. **Zero balance.** A request never starts if the balance is 0. The bot stops answering and tells the user to top up.
4. **Top-up.** When the free allowance and the balance are both used up, the bot sends a message asking the user to top up, followed by one Telegram Stars (XTR) invoice per top-up amount. Defaults: 230 Stars (about $3), 770 Stars (about $10), 1,900 Stars (about $25). `/buy` sends the same invoices at any time. Stars only, no external links. After `successful_payment` the credits are added immediately and the user can continue.
5. **Balance in Stars.** The user sees what they bought and what is left in Telegram Stars (for example `Balance: 212.35 Stars`). Every paid request deducts its real cost converted to Stars at `CREDITS_PER_STAR`. `/balance` shows the balance. `/usage` shows free requests used this week and the balance. Bot only. Internally the ledger stays in integer credits.
6. **History cap.** The conversation history sent with each request is capped: `FREE_HISTORY_MAX_MESSAGES` = 3 on free (Haiku) requests, `HISTORY_MAX_MESSAGES` = 20 on paid requests and owners. Switching from Haiku to Sonnet inside one conversation is allowed (history is plain text); the longer cap applies from the first paid request.
7. **Owners** (`OWNER_TELEGRAM_IDS`) are unlimited by default, run on `PAID_MODEL`, are never charged and are logged with `charged_credits = 0`. New flag `OWNERS_UNLIMITED` (default `true`): set it to `false` and owners are treated like any other user (free allowance, then balance, charged, can buy), so the owner can test purchases. Owner ids still work for any other owner-only feature.
8. **Logging.** Every request logs model, input tokens, output tokens, cache tokens, credits the request cost and credits deducted. New `tier` column: `free`, `paid` or `owner`.

## Configuration (all environment variables, validated at start)

| Variable                                                                                           | Default             | Meaning                                                                                            |
| -------------------------------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------- |
| `FREE_WEEKLY_REQUESTS`                                                                             | 30                  | free requests per week                                                                             |
| `FREE_MODEL`                                                                                       | `claude-haiku-5-5`  | model for free requests                                                                            |
| `PAID_MODEL`                                                                                       | `claude-sonnet-5-5` | model for paid requests and owners (replaces `CLAUDE_MODEL`)                                       |
| `FREE_PRICE_INPUT_CREDITS_PER_MTOK`, `..._OUTPUT_...`, `..._CACHE_WRITE_...`, `..._CACHE_READ_...` | Haiku list prices   | upstream price of the free model                                                                   |
| `PAID_PRICE_*` (same four)                                                                         | Sonnet list prices  | upstream price of the paid model (replaces `PRICE_*`)                                              |
| `MARGIN_PERCENT`                                                                                   | 50                  | markup on the paid model's upstream cost                                                           |
| `OWNERS_UNLIMITED`                                                                                 | `true`              | `false` makes owners behave like normal users (for testing purchases)                              |
| `CREDITS_PER_STAR`                                                                                 | 13000               | value of one Star in credits; sets what a purchase adds and how the balance is shown               |
| `STARS_PACKS`                                                                                      | `230,770,1900`      | top-up amounts in Stars; a pack adds `stars x CREDITS_PER_STAR` credits (replaces `stars:credits`) |
| `HISTORY_MAX_MESSAGES`                                                                             | 20                  | history cap for paid requests and owners                                                           |
| `FREE_HISTORY_MAX_MESSAGES`                                                                        | 3                   | history cap for free requests                                                                      |

Credit unit stays 1 credit = 1 micro-USD of the price charged to the user (upstream cost plus markup). One Star is about $0.013 to the buyer, so `CREDITS_PER_STAR` = 13,000 and 230 Stars adds 2,990,000 credits (about $3 of usage), 770 Stars adds 10,010,000, 1,900 Stars adds 24,700,000. Stars are shown with two decimals using integer arithmetic only (`credits * 100 / CREDITS_PER_STAR`, rounded down so the user is never shown more than they have). Model IDs and list prices must be re-read from the official Anthropic models and pricing pages before slice 1; nothing is written from memory.

## Slices (one PR each, TDD, 100% coverage, Stryker on new code)

1. **Config and per-model pricing (non-payment).** New variables above. `Billing` and `priceUsage` take the model's own rates. `PRICE_*` renamed to `PAID_PRICE_*`. Docs read first.
2. **Routing and charging (touches money, `needs-human-review`).** Gate in `chat-service`: owner, else free allowance (Haiku, counted atomically), else balance greater than 0 (Sonnet, charged), else refuse. `usage_log.tier` column with a reversible migration. A request over the balance deducts only the balance (existing `LEAST` rule). The weekly counter and the ledger stay as they are.
3. **Top-up message and invoices (payment, `needs-human-review`).** The refusal message plus one invoice per pack. `/buy` sends the same invoices. The existing idempotent grant on the charge id is reused unchanged. Packs become Star amounts (`STARS_PACKS`, `CREDITS_PER_STAR`).
4. **Balance in Stars (non-payment).** `/balance`, the new `/usage` text, `/start` command list, `/terms` text; `OWNERS_UNLIMITED` is part of slice 2.

The old slice 4 (removing credit packs) is cancelled: packs are now the product.

## Decisions (owner, 2026-11-30)

- Add `OWNERS_UNLIMITED` so the owner can test purchases.
- The user sees bought and remaining Stars; requests deduct them. Chosen reading: balance shown in Stars via `CREDITS_PER_STAR`; ledger stays in integer credits.
- `FREE_HISTORY_MAX_MESSAGES` = 3, `HISTORY_MAX_MESSAGES` = 20.
- Switching model mid-conversation is allowed.

## Open questions

1. **Overdraft.** The real cost is known only after the call, so one request can cost more than the balance. Proposal: require balance greater than 0, then deduct `min(cost, balance)` (the existing rule). The loss is at most one request per top-up. The alternative is to reserve the worst case (max output tokens) before the call and refund the difference; it is safer and more code. Which?
2. **Stars value.** `CREDITS_PER_STAR` = 13,000 assumes a Star costs the buyer about $0.013, so a pack gives the dollar value the buyer paid. Stars pay out below face value, so the real margin is lower than `MARGIN_PERCENT`. Confirm the number.
3. **Resale terms.** The standing note in `NOTES.md` (Anthropic Commercial Terms D.4) still applies: this plan sells credits that are spent on Claude usage. Live payments stay off until the owner has resolved it.

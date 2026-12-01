# Free allowance on Haiku, then pay per usage on Sonnet

Status: DRAFT v2, waiting for the owner's approval. Replaces the earlier "Free weekly / Premium pass" plan. The Premium pass (PR 17) is dropped. Mini App work stays in Phase 2: the balance is shown in the bot only.

> **Update 2026-12-01:** the price, margin and pack variables below (`*_PRICE_*`, `MARGIN_PERCENT`, `STAR_VALUE_MICRO_USD`, `STARS_PACKS`) and the "Balance in Stars" display are superseded: token prices are fixed in code, 1 credit = $0.0001, the margin lives in `CREDITS_PER_STAR`, packs are `CREDITS_PACKS` and the balance is shown in credits. See `NOTES.md`, "Credits unit switch".

## Behaviour

1. **Free allowance.** Every user gets `FREE_WEEKLY_REQUESTS` (default 30) requests per week on `FREE_MODEL` (Claude Haiku). The week resets Monday 00:00 UTC. A free request costs the user nothing. It is still logged with its real token cost for our own tracking.
2. **Pay per usage.** When the free allowance is used up, a request runs on `PAID_MODEL` (Claude Sonnet) and deducts credits from the user's balance. The deduction is exactly the real token cost (input, output, cache write, cache read at the model's price). **No markup is added to a request.** The owner's margin is in the top-up price (see Margin below). It is not a flat price per message.
3. **Zero balance.** A request never starts if the balance is 0. The bot stops answering and tells the user to top up.
4. **Top-up.** When the free allowance and the balance are both used up, the bot sends a message asking the user to top up, followed by one Telegram Stars (XTR) invoice per top-up amount. Defaults: 230 Stars (about $3), 770 Stars (about $10), 1,900 Stars (about $25). `/buy` sends the same invoices at any time. Stars only, no external links. After `successful_payment` the credits are added immediately and the user can continue.
5. **Balance in Stars.** The user sees what they bought and what is left in Telegram Stars (for example `Balance: 212.35 Stars`). Every paid request deducts its real cost converted to Stars at the derived credits-per-Star rate (see Margin). `/balance` shows the balance. `/usage` shows free requests used this week and the balance. Bot only. Internally the ledger stays in integer credits.
6. **History cap.** The conversation history sent with each request is capped: `FREE_HISTORY_MAX_MESSAGES` = 3 on free (Haiku) requests, `HISTORY_MAX_MESSAGES` = 20 on paid requests and owners. Switching from Haiku to Sonnet inside one conversation is allowed (history is plain text); the longer cap applies from the first paid request.
7. **Owners** (`OWNER_TELEGRAM_IDS`) are unlimited by default, run on `PAID_MODEL`, are never charged and are logged with `charged_credits = 0`. New flag `OWNERS_UNLIMITED` (default `true`): set it to `false` and owners are treated like any other user (free allowance, then balance, charged, can buy), so the owner can test purchases. Owner ids still work for any other owner-only feature.
8. **Logging.** Every request logs model, input tokens, output tokens, cache tokens, credits the request cost and credits deducted. New `tier` column: `free`, `paid` or `owner`.

## Configuration (all environment variables, validated at start)

| Variable                                                                                           | Default             | Meaning                                                                                                  |
| -------------------------------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------- |
| `FREE_WEEKLY_REQUESTS`                                                                             | 30                  | free requests per week                                                                                   |
| `FREE_MODEL`                                                                                       | `claude-haiku-5-5`  | model for free requests                                                                                  |
| `PAID_MODEL`                                                                                       | `claude-sonnet-5-5` | model for paid requests and owners (replaces `CLAUDE_MODEL`)                                             |
| `FREE_PRICE_INPUT_CREDITS_PER_MTOK`, `..._OUTPUT_...`, `..._CACHE_WRITE_...`, `..._CACHE_READ_...` | Haiku list prices   | upstream price of the free model                                                                         |
| `PAID_PRICE_*` (same four)                                                                         | Sonnet list prices  | upstream price of the paid model (replaces `PRICE_*`)                                                    |
| `MARGIN_PERCENT`                                                                                   | 200                 | your margin on top-ups: the user pays this many percent more than the usage they receive (200 = pays 3x) |
| `OWNERS_UNLIMITED`                                                                                 | `true`              | `false` makes owners behave like normal users (for testing purchases)                                    |
| `STAR_VALUE_MICRO_USD`                                                                             | 13000               | what one Star is worth to the buyer in micro-USD (about $0.013); slice 3                                 |
| `STARS_PACKS`                                                                                      | `230,770,1900`      | top-up amounts in Stars (replaces `stars:credits`); slice 3                                              |
| `HISTORY_MAX_MESSAGES`                                                                             | 20                  | history cap for paid requests and owners                                                                 |
| `FREE_HISTORY_MAX_MESSAGES`                                                                        | 3                   | history cap for free requests                                                                            |

## Margin

Credit unit: 1 credit = 1 micro-USD ($0.000001) of real upstream cost. The margin is applied when the user buys, not when they spend. A pack's credits are `stars x creditsPerStar`, with `creditsPerStar = floor(STAR_VALUE_MICRO_USD x 100 / (100 + MARGIN_PERCENT))`, integer arithmetic only. At the defaults (13,000 micro-USD per Star, margin 200%) one Star gives 4,333 credits, so 230 Stars (about $3) gives 996,590 credits (about $1 of usage), 770 Stars gives 3,336,410 and 1,900 Stars gives 8,232,700. You keep the difference. Stars are shown with two decimals (`credits * 100 / creditsPerStar`, rounded down so the user is never shown more than they have). Stars pay out below face value, so your real margin is a little lower than `MARGIN_PERCENT`.

Model IDs and list prices were read from the official Anthropic pages on 2026-11-30 (see `NOTES.md`).

## Slices (one PR each, TDD, 100% coverage, Stryker on new code)

1. **Config and per-model pricing (non-payment).** New variables above. `Billing` and `priceUsage` take the model's own rates. `PRICE_*` renamed to `PAID_PRICE_*`. Docs read first.
2. **Routing and charging (touches money, `needs-human-review`).** Gate in `chat-service`: owner, else free allowance (Haiku, counted atomically), else balance greater than 0 (Sonnet, charged), else refuse. `usage_log.tier` column with a reversible migration. A request over the balance deducts only the balance (existing `LEAST` rule). The weekly counter and the ledger stay as they are.
3. **Top-up message and invoices (payment, `needs-human-review`; done).** The refusal message plus one invoice per pack. `/buy` sends the same invoices. The existing idempotent grant on the charge id is reused unchanged. Packs become Star amounts (`STARS_PACKS`); pack credits come from `STAR_VALUE_MICRO_USD` and `MARGIN_PERCENT`.
4. **Balance in Stars (non-payment).** `/balance`, the new `/usage` text, `/start` command list, `/terms` text; `OWNERS_UNLIMITED` is part of slice 2.

The old slice 4 (removing credit packs) is cancelled: packs are now the product.

## Decisions (owner, 2026-11-30)

- Add `OWNERS_UNLIMITED` so the owner can test purchases.
- The user sees bought and remaining Stars; requests deduct them. Balance shown in Stars; ledger stays in integer credits.
- Margin is on the top-up, not on requests: a $3 pack gives credits worth $1 of real usage; requests deduct real upstream cost only (`MARGIN_PERCENT` default 200).
- `FREE_HISTORY_MAX_MESSAGES` = 3, `HISTORY_MAX_MESSAGES` = 20.
- Switching model mid-conversation is allowed.

- `STAR_VALUE_MICRO_USD` = 13,000 confirmed.
- Overdraft: deduct at most the balance (existing `LEAST` rule). A request needs a balance greater than 0 to start; if its real cost is higher, only the balance is taken and the difference is our loss. Concurrent requests can each start on a small balance; the per-user rate limit bounds this.

## Open questions

1. **Resale terms.** The standing note in `NOTES.md` (Anthropic Commercial Terms D.4) still applies: this plan sells credits that are spent on Claude usage. Live payments stay off until the owner has resolved it.

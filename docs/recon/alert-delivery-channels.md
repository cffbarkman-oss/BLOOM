# Alert delivery: Telegram, Discord and webhooks, without a credential in sight

**Confidence:** VERIFIED (platform payload rules) / OBSERVED (unit tests with an injected transport).

## What was missing

The alerts package already decided whether an event deserved attention (rules, seen-set, engine) and
had two channels: stdout and a file. Its own header said network channels were absent. That was the
largest hole in the alert pipeline and the one every competitor fills - Bloom's bot answers /copy,
/orders and /positions; Maestro pushes signals to Telegram - so the formats matter as much as the
transport.

## What shipped

`packages/alerts/src/network-channels.ts`:

| Piece | Behaviour |
| --- | --- |
| `escapeTelegramMarkdownV2` | escapes the sixteen reserved characters, so a token name like BONK_v2 does not break the message |
| `telegramRequest` | sendMessage payload with chat id, MarkdownV2 text, link previews off; refuses a blank chat id |
| `discordRequest` | webhook body with `allowed_mentions: {parse: []}` so a token name cannot ping a role; refuses a non-Discord URL |
| `webhookRequest` | generic `{ruleId, mint, message, at, channels}` body; refuses http |
| `clampMessage` | trims to 4096 (Telegram) or 2000 (Discord) with an ellipsis instead of failing the send |
| `httpChannel` | POSTs JSON through an injected fetch; 2xx is success, anything else reports status **and the platform's own text**, trimmed |

Two decisions worth keeping: **a trimmed alert beats a silent one**, so length is clamped; and a
failure carries the platform's sentence, because "failed with 403" alone is a support ticket, not a
report.

## What is not tested, on purpose

- **No message was sent.** There are no bot tokens in this repository and none were requested; the
  transport is injected, and the tests prove both the success and failure branches against a fake.
- **No retry or backoff.** A failed send is reported, not repeated. Retrying a notification without a
  dedupe key risks duplicates, and the seen-set covers events rather than deliveries.
- **No rate-limit handling.** Telegram and Discord both throttle; the channel reports the 429 text
  but does not schedule around it.

## Tests

Seven: escaping coverage, Telegram payload, clamping, Discord mention suppression and URL refusal,
webhook body and https refusal, and the HTTP channel's three outcomes (204, 403 with text, transport
error) plus a payload that cannot be built.

## Next steps

1. Retry with exponential backoff and an idempotency key derived from ruleId + mint + event time.
2. A 429-aware scheduler that reads `retry_after` when the platform provides it.
3. A CLI `alerts --deliver` that wires the engine's decisions to these channels behind an explicit
   credentials check, so the dry-run default survives.

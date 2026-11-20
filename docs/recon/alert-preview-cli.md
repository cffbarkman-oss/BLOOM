# Alert previews: see the payload before wiring a token

**Confidence:** OBSERVED (cli-check asserts the payload).

## What it does

`bark-recon alerts --rules rules.json --store events.jsonl --channel telegram --chat 123 --json` runs the
same dry run as before - the engine evaluates the stored events through the counting channel - and now
shows the payload each delivery would have carried:

| Channel | Payload source |
| --- | --- |
| telegram | telegramRequest, MarkdownV2-escaped, link previews off; the bot token is left as a placeholder |
| discord | discordRequest, mentions suppressed |
| webhook | webhookRequest, rule/mint/message/time/channels |

Nothing is sent: the counting channel collects Delivery objects and the network builders format them. That
is the whole point of having built the builders as pure functions.

## Why this matters

The alert pipeline has had rules, an engine, channels and adapters for several rounds, and the one thing a
user could not see was what a phone would buzz with. A preview is the cheapest way to catch a rule that
fires with an unreadable message, without issuing credentials to find out.

## What it is not

- **Not a send.** No HTTP request is made; a token or webhook URL is only validated for shape.
- **Not a schedule.** The preview is one pass over the store, not a watcher.
- **Not coverage of delivery failures.** Those are counted by the channel when a real send is attempted,
  which needs credentials and is deliberately absent.

## Tests

Four cli-check cases, 38 in total: the Telegram chat id built from the flag, the Discord body with
allowed_mentions present, the webhook body carrying ruleId, and a **non-Discord URL exiting 2 with the
builder's sentence**. That last one found a real gap - the builder throws, and the command was letting the
exception escape as a crash; the preview block now catches it and fails as a usage error.

# Per-chat rate limiting for bot commands

**Confidence:** BUILT (limiter and tests). No bot and no transport exist.

## What it does

`ChatRateLimiter` is a sliding one-minute window per chat: `allow(chatId, now)` returns either the remaining
budget or a **retryAfterSeconds** computed from the oldest hit still inside the window. Default 20 per minute,
configurable, independent per chat.

Three tests cover the limit and the retry delay, the window sliding (a hit exactly 60 seconds old no longer
counts), and independent chats plus refused inputs.

## Why the delay and not just a refusal

A bot that answers "slow down" makes the user guess. The limiter knows the oldest hit and can say 58 seconds,
which is the difference between a rate limit and a puzzle.

## What it is not

- **In memory**: a restart forgets every window, and two bot processes do not share budgets.
- **Per chat only**: there is no global or per-wallet limit here; a thousand chats with one wallet each would pass.
- **Not authentication**: a rate limit does not substitute for the binding or the confirmation step.

A deployment would put this behind a shared store and add a global ceiling, then measure whether the per-chat
number is right instead of assuming it.
# Alerts: the delivery half

The rules decide whether an event is worth telling someone about. This decides whether telling them
**worked** — two different questions, and conflating them is how an alerting system reports success
it never had.

~~~ts
evaluateAlert(rule, event, state) → { fire, reason, state }
deliver(decision, rule, event, channels) → { attempted, results, sent, failed }
~~~

---

## The split

| Half | Question | State today |
| --- | --- | --- |
| rules (`evaluateAlert`) | should this event buzz someone? | built, tested, throttle + first-touch |
| **delivery** (`deliver`) | did the buzz arrive? | **built, tested, no live channels** |

### Channels are injectable, and there are only two

| Channel | What it is |
| --- | --- |
| `stdoutChannel(channel, write)` | a caller-provided writer: console, buffer, test |
| `fileChannel(channel, path, append)` | one JSON object per delivery, durable |

No Telegram, Discord or webhook implementation. A network channel would need a token, a retry
policy and a rate limit, and shipping one untested is exactly what the rest of this repository
refuses to do.

---

## Failure is counted, not swallowed

~~~ts
{ attempted: true, results: [{ channel: "app", ok: false, error: "socket closed" }], sent: 0, failed: 1 }
~~~

A throwing channel becomes a failed result rather than an exception that loses the other channels'
outcomes. `sent` counts what succeeded; `failed` counts what did not; nothing reports "ok" by
default.

---

## A limitation, stated

`evaluateAlert` mutates state **when it fires**, before any delivery is attempted. So a delivery
that fails still consumes the first-touch marker for that token: the next event will not retry it.

That is the rules' behaviour, and this module does not paper over it. Fixing it means either a
two-phase commit between decision and delivery or a retry queue — both real designs, neither built.

---

## Tests

Five, all offline: a non-firing decision sends nothing, a firing one writes one line per channel,
only named channels are used, a throwing channel is counted, and the file channel appends valid
JSON.

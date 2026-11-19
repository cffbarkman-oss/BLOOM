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

---

## The engine: many rules, one event

    createEngine({ rules, channels }).handle(event, eventKey) → EngineOutcome

The single-rule API answers a narrow question well. An alerting service has two problems it cannot
express, and both fail quietly:

| Failure | Silent cost | What the engine does |
| --- | --- | --- |
| one rule's first-touch marker silencing another's | a token nobody was told about | state keyed by rule id, advanced only for the rule that fired |
| a retried event firing twice | two notifications for one trade | duplicate keys dropped before any rule sees them |

    { fired: ["a","b"], suppressed: [{ ruleId: "c", reason: "throttled" }], duplicate: false, sent: 2, failed: 0 }

Suppression reasons are reported, not discarded: "throttled", "below the value threshold",
"already alerted on this token" are the difference between a quiet system and a broken one.

| Test | What it pins |
| --- | --- |
| two rules both fire | fan-out delivers once per rule |
| duplicate key | retried event notifies zero times |
| per-rule first touch | rule A cannot silence rule B |
| throttled reason | suppression is named |
| failing channel | per-rule failure counted, engine continues |

Still absent, deliberately: live channels, persistence of the seen-key set (it is in memory), and a
retry queue for failed deliveries.

---

## Dedupe memory is bounded, and the bound is counted

The engine remembers event keys so a retried batch does not notify twice. Remembering them forever
is a memory leak with a friendly name; dropping them silently is a correctness bug with the same
name. BoundedSeenSet does neither:

    const seen = new BoundedSeenSet(100_000);   // the default
    engine.seen() → { size, capacity, evictions }

| Behaviour | Why |
| --- | --- |
| LRU, oldest evicted first | keys that are still arriving are the ones still worth deduping |
| has() refreshes a key | a re-seen key is a recent key |
| every eviction counted | the caller finds out when the window was too small |
| capacity of zero refused | an empty dedupe set is a silent double-notify |

The consequence is stated: once a key is evicted, a very late duplicate can fire again. That is the
honest trade - the alternative is unbounded memory - and the eviction counter is how you learn it
happened.

# Alerts

An alert is not a price condition with a notification attached. In the two products that document
them (F56), an alert is a **filter over transactions**: the feed shows everything a wallet does, and
a rule decides which of those events also reaches a phone.

That feed/push split is the load-bearing decision. Without it, a wallet that trades forty times a
minute becomes a denial of service aimed at its own follower.

---

## One rule, one event

~~~ts
evaluateAlert(rule, event, state) -> { fire, reason, state }
~~~

Checks run in cost order - **source, value threshold, throttle, first-touch** - and state is only
mutated when a fire happens. That ordering has a consequence worth stating: a throttled event does
not consume the first-touch marker for a token nobody was told about.

First-touch is a count-bounded, in-memory history rather than an exact lifetime guarantee.
`evaluateAlert(rule, event, state, firstTouchCapacity)` retains at most that many markers on fire
(default 100,000); the oldest fires expire. The engine keeps the equivalent window independently
per rule and exposes its own retention statistics. A mint whose marker went out of the window can
fire again if the other conditions match.

| Predicate | Evidence |
| --- | --- |
| wallet or token match | Cielo per-wallet alert settings, Axiom wallet tracking |
| minimum value | Cielo custom alerts take a minimum swap value |
| first touch per token | Cielo "New Trade Alerts" fire when a wallet trades a token the first time |
| throttle | not documented by either; Bark adds it because the failure mode is obvious |

---

## What it refuses

**Trending filters** (mindshare, market cap, sniper share) are specified by Cielo and refused here
with a reason, because they need an index of criteria that does not exist yet. A rule that silently
ignored them would look implemented and deliver nothing.

A rule with no channel also never fires - an alert with nowhere to go is a configuration error, not
a silent success.

---

## What it does not do

- **No delivery.** No Telegram or Discord client; this decides, a sender sends.
- **No storage.** State is passed in and returned, so the caller owns persistence.
- **No N-wallet aggregation.** Cielo's "new token trades by a specified number of wallets" needs a
  windowed set across wallets; that is a stream operator, not a single-event predicate.

---

## Tests

Eight tests cover a matching fire, wallet and token mismatch, the value threshold, first-touch
firing once per token while still firing for a different token, throttling that does not consume the
marker, a rule with no channel, refusal of trending filters, and immutability of state when nothing
fires.

## Observed market-data watchlists (S118)

The legacy trade-feed predicates above remain unchanged. The separate synthetic
[market watchlists and threshold alerts](watchlists-price-alerts.md) backend
evaluates observed closed buckets, supports private user-scoped lists and
has no execution or order action. The new rules are not legacy transaction
volume predicates, executable quotes, or trading triggers.

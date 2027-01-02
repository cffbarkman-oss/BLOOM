# The server

@bark/api defined ten routes as a table. packages/server answers the ones the file store can
actually answer, and returns **501 with a reason** for the ones it cannot.

That distinction is the whole point. A route that returns an empty object looks implemented, and to
every client an empty object is indistinguishable from "no data".

---

## What is served

| Route | Answer |
| --- | --- |
| GET /health | local component health, event count, append-order and newest event times |
| GET /trades?mint&limit&cursor | paginated trade events, newest first |
| GET /tokens/:mint/candles?interval | candles built from stored trades |
| GET /tokens/:mint | **501** - needs cost, risk and launch inputs the store does not hold |
| POST /orders, GET /wallets/:address | **401** - specified and gated, not missing |
| anything else defined in the table | **501** - specified, not implemented |

The 401 versus 501 split matters: an auth route that returns "not implemented" teaches a client the
wrong thing about the product.

---

## Two implementation details worth stating

**Bigints serialize as strings.** JSON has no integer wide enough for lamports, and a candle volume
rounded by the serializer would be a silent data corruption. The replacer is one line and the reason
is in a comment.

**Rate limits are real, not decorative.** Every response carries RateLimit-Limit, Remaining and
Reset; an exhausted window returns 429 with the standard error envelope. The counters are per
process here, which is honest for a single-process server and wrong for a fleet - that is a
deployment note, not a bug.

---

## What it deliberately is not

- **Not authenticated.** There is no key check yet; auth routes refuse rather than pretend.
- **Not the token page.** That route needs cost, risk, launch and flow inputs, which come from
  providers and intelligence, not from stored events.
- **Not clustered.** In-memory counters and a file store mean one process. That is the correct scope
  for proving the interface.

---

## Tests

Six tests run against a real socket on an ephemeral port: health with a rate-limit header, cursor
pagination across two pages with no overlap, candles from stored trades, the token page route
returning 501 with its reason, an auth route returning 401 for POST, and an unknown path returning
404 with an error envelope carrying a request id.

---

## The token page route, now answered

The route returns a composed page **only for a mint whose inputs a caller registered**, and it
returns a second field that is the point of the whole design:

~~~json
{ "page": { "phase": "curve", "candles": [...] }, "missing": ["risk", "authenticity"] }
~~~

**missing exists because an empty risk list means two different things** - "checked, nothing found"
and "never checked" - and conflating them turns an unrun check into an implicit all-clear. That is
the most dangerous default a trading product can have, so the route declares it instead of implying
it.

An unregistered mint is a **404 with a reason**, not an empty page: cost, launch and risk come from
callers, not from stored events, and a page made of zeroes would look like a token with no activity.

Registrations are passed to createServer rather than held in module state, so two servers in one
process cannot see each other's pages.

The legacy token page is Solana-only. Both page routes check the registration's
identity against the exact requested mint and the store's trade subject. An
explicit identity chain must be Solana; legacy identity registrations without
a chain are scoped to Solana by this contract. A supplied venue snapshot must
carry its own matching mint and chain. Neither page is assembled on a
mismatch: both return HTTP 409 with code `identity-mismatch`. A snapshot alone
is still not a registration.

The HTML page includes the supplied authenticity verdict and escaped cautions,
or an explicit `cautions unavailable` line when the evidence is absent.


---

## Observability

A server that works and a server that can be measured are different things. Without a record per
request, the latency instrumentation has nothing to instrument: it can describe an order lifecycle
but not the product's own responsiveness.

Every response now produces one immutable record:

~~~text
req=req-1 method=GET route=/tokens/:mint status=200 ms=5 at=1700000000000
~~~

Three details that matter:

1. **The route is the template, not the raw path.** Grouping by /tokens/:mint makes a dashboard
   readable; grouping by /tokens/DezXAZ... makes a thousand one-request routes.
2. **The record is emitted on finish, not on dispatch.** A handler that throws mid-write still gets
   counted, and the duration covers the response rather than the decision.
3. **Metrics are bounded.** Each route keeps the last 2,000 durations and summarizes them with
   @bark/telemetry, so p50 and p99 come from the same code as the order timing rather than from a
   second, subtly different implementation.

The record is the durable artifact; the in-memory metrics are a convenience that a deployment would
replace with a real metrics backend.


## Read history, replay and pagination

See [the replay contract](replay-contract.md). The event store's legacy
display IDs may be shared by different venue occurrences. New `/trades`
cursors encode the canonical occurrence key (`signature:source:kind:index`)
without changing an existing event's display ID on the wire. A previously
issued raw legacy cursor is a stale position and restarts at the first
page. Cursor traversal is over the current ordered view, not a snapshot
across concurrent appends or metadata enrichment.

`GET /health` separates recent polling liveness from history evidence.
Running readers refresh a changed event file within a bounded read or report
a stale-unknown store observation. See the [health contract](health.md) for
the refresh policy, recency semantics and configured indexer freshness window.
Its `history` object reports:

| Field | Meaning |
| --- | --- |
| `status: "unknown"` | a recent-window read store does not attest complete chain coverage |
| `finality: "unverified"` | an envelope alone cannot prove finalized observation provenance, including old imports/custom providers |
| `unknownIntervals` | inclusive affected slot ranges, each explicitly `status: "unknown"` |
| `unknownExtent` | at least one recorded problem whose slot extent is unavailable |
| `malformedRows` | rows or diagnostic evidence that could not be read/validated |
| `conflicts` | distinct canonical occurrences with contradictory observations |
| `quarantined` | distinct source/signature decoder quarantines |
| `orderingUncertain` | one or more observed events lack transaction position |

Health is degraded on known outstanding coverage problems (including a
pending write), even after the next successful poll. `indexer.pendingTransactions`
reports outstanding RAM work when the scheduler supplies it; absent custom
indexer diagnostics are `null`, not a measured zero. The aggregate public
status includes neither raw signatures nor arbitrary diagnostic text and
is not a statement of economic reconciliation. `/tokens/:mint/candles`
also reports whether observed ordering for that mint is uncertain;
deterministic fallback ordering does not prove actual chronology, and
no ordering uncertainty among observed rows does not imply complete
history.

The append-only sidecars `<events>.decode-failures.jsonl` and
`<events>.history-gaps.jsonl` retain gap diagnostics across restart;
`<events>.pending.json` records outstanding batch evidence until both
event writes and relevant gap writes succeed, and the slots of
transactions that the RPC fetcher listed and still has to read
(with `BARK_RPC_CATCH_UP=1`, found after a stalled read, or listed by a poll that a stop cut off). A pending marker from a prior process
becomes conservative unknown evidence, not presumed complete; no
automatic clearance of permanent gap evidence is implied.
Preserve old/imported data and rebuild from verified finalized history
when resolving conflicts or missing coverage. This is an ordinary-I/O,
single-writer reference implementation, not a qualified database or
power-loss durability guarantee. The reference status reader scans the
sidecars; production retention, compaction and query scaling remain
unqualified.

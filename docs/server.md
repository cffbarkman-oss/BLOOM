# The server

@bark/api defined ten routes as a table. packages/server answers the ones the file store can
actually answer, and returns **501 with a reason** for the ones it cannot.

That distinction is the whole point. A route that returns an empty object looks implemented, and to
every client an empty object is indistinguishable from "no data".

---

## What is served

| Route | Answer |
| --- | --- |
| GET /health | ok, event count, last event time |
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


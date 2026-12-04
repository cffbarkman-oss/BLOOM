# Rate limits

Caller/route quotas sit below a separate process-wide safety ceiling.

| Caller | Window |
| --- | --- |
| all requests | one process-wide safety ceiling, 6,000 per minute |
| anonymous | one shared counter per route, sized by the route's `rateLimit` |
| authenticated | **its own** counter per key and route, sized by the route's `rateLimit`; social routes use the stable bound principal |

---

## Why the separate quotas exist

With a single global counter, one busy client exhausts the budget for everyone - the API becomes a
denial-of-service tool against itself, and the victim is whoever happens to call next.

The route table defines each window: for example, `/health` allows 600 per minute, independently of
the shared public trade-history quota. For gated routes, quotas are per verified key ID; missing
or rejected credentials use the anonymous route budget. Unmatched requests share a fallback window
of 120 per minute. Route parameters do not create new quotas.

The optional social and messaging adapter uses the same route table;
every social POST is charged to the validated bound stable principal
before body input or idempotency reservation, including retries. A verified
credential without a valid binding uses a separate credential-scoped
fallback, not a principal quota. Rotation of credentials preserves
a bound principal's budget. No new quota sizes or production abuse
policy are inferred.

The higher safety ceiling counts all requests, including refused ones, and can limit any caller
when reached.

---

## What it deliberately is not

- **Not persistent.** Windows live in memory, so a restart resets them and two instances do not share
  a budget. For one process this is correct; for a fleet it is a placeholder, and the doc says so
  rather than implying distributed limiting.
- **Not a billing quota.** There are no plans, tiers or overage rules - just a rate.
- **Not per-IP.** Anonymous callers share each route's quota.

---

## The failure it produces

A response carries the caller/route quota's `ratelimit-*` headers. A refused request is `429`
with `rate_limited` and headers describing **the window that refused it**, so a client can
distinguish "the server is busy" from "I am over my own budget" - which are different fixes for
the caller.

---

## Test

Server tests cover independent route and verified-key quotas, quota headers on error and document
responses, and window rollover with a fake clock.

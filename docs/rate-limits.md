# Rate limits

Two windows, because one is a shared fate.

| Caller | Window |
| --- | --- |
| anonymous | one global counter for the process, 120 per minute |
| authenticated | **its own** counter, sized by the route's `rateLimit.max` |

---

## Why the second one exists

With a single global counter, one busy client exhausts the budget for everyone - the API becomes a
denial-of-service tool against itself, and the victim is whoever happens to call next.

Per-key windows also make the route table meaningful: `/orders` allows 20 per window, and now that
number applies per key rather than being burned by the first client to find it.

---

## What it deliberately is not

- **Not persistent.** Windows live in memory, so a restart resets them and two instances do not share
  a budget. For one process this is correct; for a fleet it is a placeholder, and the doc says so
  rather than implying distributed limiting.
- **Not a billing quota.** There are no plans, tiers or overage rules - just a rate.
- **Not per-route for anonymous callers.** The shared window is one number; only authenticated keys
  get route-sized budgets.

---

## The failure it produces

A refused request is `429` with `rate_limited` and `ratelimit-*` headers describing **the window that
refused it**, so a client can distinguish "the server is busy" from "I am over my own budget" - which
are different fixes for the caller.

---

## Test

One server test: spend a key's 20-request budget, assert the 21st is 429, then assert a different
key still receives a non-429 response on the route it is scoped for. That is the property that
matters - exhaustion is isolated, not shared.

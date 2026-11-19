# Server metrics

The collector existed since round 41 and wrote to a sink nobody could read. `GET /metrics` puts it on
the wire.

~~~json
{ "total": 812, "errors": 4,
  "byRoute": { "/health": { "count": 40, "errors": 0, "p50Ms": 0.4, "p99Ms": 1.1 } } }
~~~

---

## Three choices

1. **Key-gated.** Operational numbers describe internals: route names, error ratios, latency under
   load. They are for the operator, not the public, so the route requires a key with read scope.
2. **Bounded rings.** Durations are kept per route up to 2,000 samples. An unbounded array in a
   long-running server is a memory leak with a nice name, and p99 over the last few thousand requests
   is the useful number anyway.
3. **Counts and errors both.** A route with a high count and zero errors is healthy; a route with a
   low count and a 50% error rate is broken and quiet. Reporting only latency would hide the second.

---

## The auth change this required

Authenticated routes used to short-circuit to `501` as soon as the key verified, because every gated
route was unbuilt. With `/metrics` there is now a gated route that works, so verification **falls
through to dispatch** and the generic fallback answers `501 not_implemented` only when no handler
exists.

That keeps the earlier property and makes it stronger: a `401` means the key failed, a `501` means the
key passed and the route is missing. The status code distinguishes the two failures.

---

## What it is not

- **Not Prometheus text format.** JSON is what a small dashboard needs; a scrape endpoint would be a
  second serialisation over the same snapshot.
- **Not persistent.** Counts live in memory, so they reset on restart and are per-instance.
- **Not a trace.** No request ids, no spans - the telemetry package covers latency measurement, this
  covers aggregate health.

---

## Tests

Two server tests: a read-scoped key receives counts and per-route errors, and an unauthenticated call
is refused with 401.

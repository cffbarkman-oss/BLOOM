# Source checks

Appendix B lists every URL the report cites, with the status it returned. Nothing re-verified those
rows, so a link could rot while the appendix kept claiming 200 - **the bibliography's version of a
dangling citation.**

~~~text
$ node scripts/sources-check.mjs
sources: 27 checked, 26 ok, 1 gated, 0 dead
~~~

---

## Three outcomes, deliberately distinct

| Outcome | Meaning | Treated as |
| --- | --- | --- |
| **ok** | 2xx or 3xx | resolved |
| **gated** | 401, 403, 429 | reachable, not to a bot - documented as gated, not broken |
| **dead** | 404, 410, 5xx, network error, timeout | a real citation failure |

Collapsing gated into dead would double the apparent rot; collapsing dead into gated would hide it.

---

## The first run found drift, not rot

Two sources recorded as **403** now return **200**: dynamic.xyz and TradingView's datafeed docs.
Nothing was broken - the earlier statuses were accurate for the vantage point that produced them,
which is exactly why a re-check is worth running and why the appendix says when it was checked.

Zero dead links, so the citation trail holds.

---

## Why it is not in CI

It is the only check that needs the network. The pipeline is deliberately offline and deterministic;
a source that 403s from a CI runner's IP would fail a build over something the repository cannot
control.

So it is a tool you run, and **--update** rewrites the table rather than leaving a human to retype
statuses. When it does run, the numbers it writes are the numbers the check just observed.

---

## Bounded, polite

Six requests at a time, one request per source, an 8-second timeout and a user-agent that says what it
is. Twenty-seven sources finish in seconds without treating anyone's server as a load test.

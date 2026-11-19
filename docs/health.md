# Health

`GET /health` answers one question in two parts: **is the store there** and **is anything filling it**.

~~~json
{ "status": "ok", "events": 8123, "lastEventAt": 1763200042,
  "indexer": { "running": true, "runs": 940, "consecutiveFailures": 0,
               "lastSuccessAt": 1763200042000, "lagSeconds": 4, "lastError": null } }
~~~

---

## Three states, deliberately distinguishable

| Response | Meaning |
| --- | --- |
| `indexer: null` | this server reads a store it does not fill - a separate writer, or no writer |
| `status: "ok"` with `consecutiveFailures: 0` | the loop is running and recently succeeded |
| `status: "degraded"` | the loop is running and failing, with the error and the lag attached |

The first is the one worth arguing for. A health endpoint that reports "ok" because it can read a
file is worse than one that reports nothing: it turns a dead pipeline into a green check, which is
the same failure as an unrun risk check reported as "no risks found".

---

## Lag, not just liveness

`lagSeconds` is how long since the last successful run. A running loop that has not succeeded in ten
minutes is down in every way that matters, and `running: true` would hide it.

---

## What it does not do

- **No readiness versus liveness split.** One endpoint, one verdict; a Kubernetes probe would want
  two.
- **No dependency checks.** The store is a file here; a database check belongs to the deployment that
  has one.
- **No history.** Current status only - the per-route request history lives at `/metrics`.

---

## Tests

Two server tests: no indexer reports `null` rather than a healthy-looking object, and a failing
indexer reports `degraded` with its failure count, error and a five-second lag.

---

## The last batch

`/health` now carries the pipeline's own counters where an operator looks first:

~~~json
"indexer": { "running": true, "lagSeconds": 4,
  "lastBatch": { "seen": 12, "indexed": 11, "failed": 1, "unverifiedMint": 9,
                 "versions": { "0": 10, "1": 2 } } }
~~~

The loop computed these every batch and **discarded them**, which made the diagnostics invisible
exactly where someone would check first. Two counters matter most:

| Counter | High means |
| --- | --- |
| `unverifiedMint` | a decoder is producing mints from nowhere |
| `versions` (v1 share) | the account-parsing path, if added, needs a v1 reader |

Neither is an error. Both are **facts about the stream** that a liveness probe cannot express and a
latency percentile cannot imply.


---

## The payload is a contract

A field disappearing from `/health` does not fail any behaviour test: the server keeps answering, the
pipeline keeps running, and **the dashboard that read `unverifiedMint` silently shows nothing.**

So the shape is asserted exactly, in `packages/server/test/health-contract.test.ts`:

| Assertion | Protects |
| --- | --- |
| top-level keys are exactly `events, indexer, lastEventAt, status` | the envelope |
| indexer keys are exactly seven, including `lastBatch` | the operational detail |
| lastBatch keys are exactly nine, including `unverifiedMint` | **the counter this contract exists for** |
| no indexer means `null`, never an object of zeros | the absent-versus-unhealthy distinction |
| a failing indexer keeps the shape and flips only `status` | dashboards do not break when the pipeline does |
| no successful batch means `lastBatch: null` and `lagSeconds: null` | **no fabricated lag** |

The last row is the one worth arguing for. A lag of `0` would read as "healthy and current" when the
truth is "never succeeded", which is the worst possible inversion for a liveness signal.


# Hosted health contract

**Scope:** the health behaviour the hosted entry point must provide, under [ADR 0016](../adr/0016-hosted-topology.md).
This is a proposal.
Only `/health` and `/metrics` exist today; `/livez` and `/readyz` are not written yet.

## Endpoints

| Endpoint | Port | Question it answers | Status codes | Used by |
| --- | --- | --- | --- | --- |
| `/livez` | 9080, loopback only | Can the process answer at all? | 200 | Alerting only |
| `/readyz` | 9080, loopback only | Should the proxy send traffic here? | 200 or 503 | Proxy, start check |
| `/health` | 8080 | What is the state of each component? | 200 in every component state; 429 once a request limit is used up | Operators, cutover check |
| `/metrics` | 8080 | What are the numbers over time? | 401 or 403 without an admin key; with one, 404 unless enabled | Monitoring |

- `/livez` and `/readyz` accept GET and HEAD, return an empty body and send `cache-control: no-store`.
- Other paths on port 9080 return 404, and other methods return 405.
- The proxy must never publish any of these four paths.
- Neither probe needs a credential, so port 9080 must refuse any address outside loopback.

The API server resolves a path before it picks a route, so `/health` has other spellings.
`/health/`, `/x/../health`, `//x/health` and `/x\..\health` all reach it today.
A proxy rule can miss some of these, so test every one of them through the proxy.
A miss exposes only the aggregate counts and states in `/health`, because `/metrics` also needs an admin key.

## Readiness

`/readyz` returns 200 only when all of these are true:

1. Startup is complete, so the journal is fully replayed and both ports are open.
2. The process is not draining.
3. The last store sample worked and was not `stale-unknown`.
4. If an indexer is configured, its loop has not failed for good (`loopFailed` is not true).

`/readyz` must **not** depend on:

- **`status: ok` in `/health`.** Any recorded gap makes that value degraded, and gaps are permanent, so one old gap would keep the service down for ever.
- **Unknown ranges or gap counts.** They describe history, not whether the instance can serve.
- **The provider.** An outage there would take both instances out together.
- **Indexer states `starting`, `stale` or a retrying `failed`.** These are alerts, not reasons to drop traffic.

`/health` shows both a retrying loop and a dead one as `failed`, so the entry point must read `loopFailed` from the scheduler itself.

Condition 4 has a cost in stage 1: a dead loop takes the only instance out of service.
That is intended, because the loop needs a restart and the API would otherwise serve ageing data without saying so.

## States

| Situation | `/livez` | `/readyz` | `/health` status |
| --- | --- | --- | --- |
| Replaying the journal | Refused | Refused | Refused |
| Running normally, no recorded gaps | 200 | 200 | `ok` |
| Running with an old recorded gap | 200 | 200 | `degraded` |
| Provider outage | 200 | 200 | `degraded` |
| Indexer loop failed for good | 200 | 503 | `degraded` |
| Journal changed from outside | 200 | 503 | `unknown` or `degraded` |
| Draining, before the listener closes | 200 | 503 | Unchanged |

Replay blocks the process before any port opens, so a refused connection during startup is normal.
Liveness alerts must allow for the 600 s start limit.

## Sampling

- Sample the store and indexer every 10 s, and answer probes from the last sample.
- Take the first sample before the first 200.
- A sample that throws counts as not ready.
- Do not poll `/health` from the proxy, because its body lists every unknown range and can grow large.

## No automatic restart on a failed probe

A failed `/livez` or `/readyz` alerts a person.
It does not restart the process, because a restart replays the whole journal and can miss trades.
systemd still restarts a process that has exited with an error.

## The proposed cap on unknown ranges

A separate change may limit `/health` to 200 unknown ranges by folding the lowest slots into one wider range.
It needs its own owner decision.

- **Readiness is unaffected,** because it ignores ranges.
- **The overall status is unaffected,** because one range or many both count as a coverage problem.
- **Cutover checks are affected.** The number of ranges stops rising at the cap, so compare the sizes of the append-only gap files instead.

## Tests the entry point needs

- [ ] `/readyz` is refused or 503 until replay completes, then 200.
- [ ] A recorded gap leaves `/readyz` at 200.
- [ ] A failing provider leaves `/readyz` at 200.
- [ ] A permanently failed indexer loop gives 503.
- [ ] A metadata change on the journal, with no append after it, gives 503 within one sample period.
- [ ] SIGTERM gives 503 before the API listener closes when a drain delay is set.
- [ ] An address outside loopback is refused at startup.

See [health](../health.md), [graceful shutdown](../shutdown.md) and the [deploy runbook](deploy-and-rollback.md).

# Source checks

Appendix B of the research map lists cited sources, their recorded status and the date each was
last checked. The status is an observation from that date, not a promise that the source resolves now.

## Offline gate and manual network job

- CI and `npm run check` run `node scripts/sources-check.mjs --offline`. This never probes a source.
  It checks the citation inventory, row dates, duplicate URLs and generated summary counts. A recorded
  dead link does not by itself fail this bookkeeping gate.
- `npm run check:sources` (`node scripts/sources-check.mjs --check`) is a **manual network job**,
  outside CI and the local aggregate. It probes the links and exits nonzero if any are dead. The
  default invocation without `--check` reports results without failing on a dead source.
- `node scripts/sources-check.mjs --update` is also manual and reaches the network. It records every
  new observation and last-checked date, including failures, without dropping any cited source.
  `scripts/counts.mjs` generates the summary from those observations.

An external service or a CI runner's network location can alter liveness results. That is why the
network check is manual rather than a prerequisite for builds, tests or CI.

## Three outcomes, deliberately distinct

| Outcome | Meaning | Treated as |
| --- | --- | --- |
| **ok** | 2xx or 3xx | resolved |
| **gated** | 401, 403, 429 | reachable, not to a bot - documented as gated, not broken |
| **dead** | 404, 410, 5xx, network error, timeout | unavailable at the time of the observation |

Collapsing gated into dead would overstate rot; collapsing dead into gated would hide it. The
recorded status `5xx` denotes a server error whose exact HTTP code is unavailable. A network failure
without an HTTP status is recorded as `0`, not as a successful response.

## Last-checked observations

The 2026-12-04 update preserves both crt.sh and dynamic.xyz after reported transient 5xx failures.
It records their last-checked dates and does not invent the exact HTTP status or claim permanent
unavailability. Other observations were carried forward from 2026-11-20. The current table and
its generated counts are the authority; run the manual network job for a fresh observation.

## Bounded, polite

The manual runner handles six sources at a time, with a 15-second timeout per request, one retry
on a network failure, and an identifying user-agent. No requests are made by the offline job.

## Host inventory

`node scripts/urls-check.mjs` checks exact documentation hosts against Appendix B and explicit,
reasoned exceptions in `docs/url-allowlist.json`, including RFC 2606 test-only placeholders. The
frontier source register records citations already present in the separate frontier design branch
so they can be accounted for when those documents land. Neither register permits a network request
or qualifies a provider.

# ADR 0016 — Hosted topology and deployment

## Status

Proposed (24 Dec 2026).
No owner decision on hosting is recorded yet, so nothing here is approved.
This record does not authorise a server, spend, domain, public listener or mainnet use.
It becomes accepted only through a dated owner entry in the [decisions log](../bark/context/DECISIONS.md).

## Context

- The only launcher is `scripts/serve.mjs`, a local tool that listens on loopback and creates a throwaway key at each start.
- The event journal supports one writer per path but does not enforce that.
- A start replays the whole journal before the port opens.
- `/health` answers with status 200 whatever state the components are in, so it cannot tell a proxy when to stop sending traffic.
- The shutdown library closes the listener at once and leaves signals and the proxy warning to the entry point.
- The repository is public, so deployment text here must stay generic.
- Public and mainnet deployments are not allowed, and buying a server is on hold.

## Decision criteria

1. One writer per journal is never broken, even after a crash.
2. A planned release does not drop requests that are already running.
3. Secrets stay out of the repository, command lines, CI and logs.
4. Rollback is one short, rehearsed step.
5. The first stage needs neither a new runtime dependency nor a paid platform.
6. One person can operate it, and a second person can follow the runbook.

## Options

| Option | For | Against | Result |
| --- | --- | --- | --- |
| Caddy and systemd on one Linux host | Credentials, restart rules, limits and logs without another layer | Host setup is manual at first | **Proposed** |
| The same service in a container | Repeatable image | Adds an image pipeline and registry; the journal still needs a host volume and a lock | Later, if needed |
| nginx or HAProxy instead of Caddy | Mature, with request limiting built in | More certificate setup | Fallback, and reconsider before public access |
| Managed serverless platform | Little host work | Poor fit for a long-running process with a local journal; approved for evaluation only | Rejected for this service |
| Kubernetes | Rolling releases built in | Too much to operate for one service | Rejected |
| systemd socket activation | No refused connections | Clients still wait for the full replay | Rejected |
| One writer with several readers | Spreads reads | A reader stops refreshing once the journal passes 16 MiB | Rejected until that limit changes |

## Decision (proposed)

1. Run the API under systemd, behind Caddy, on a private network.
2. Add a separate hosted entry point and keep `scripts/serve.mjs` as the local tool.
3. **Stage 1:** run one instance, with a drain and a short wait at the proxy during restarts.
4. **Stage 2:** run two instances, blue and green, each with its own journal and indexer, and send all traffic to one at a time.
5. Start stage 2 only after a restart records any range of trades it missed.
6. Use separate liveness and readiness checks, as set out in the [health contract](../runbooks/hosted-health-contract.md).
7. Deliver secrets as systemd credentials, as set out in the [secrets runbook](../runbooks/hosted-secrets.md).
8. Do not share the host with build jobs or coding agents.

## Consequences

- Stage 1 is simple, but a long replay or slow drain can still cause failed requests.
- Stage 2 removes that wait and doubles memory use and provider reads.
- The two journals can differ, so compare them before a cutover.
- The hosted entry point, release build and live backup must all exist before the first deployment.

## Open owner decisions

These can be asked together:

1. Is the first host a private devnet test on a private network only?
2. Is a brief wait during restarts acceptable for stage 1?
3. Are Caddy and systemd accepted as infrastructure?
4. Which private name is used, and who controls it?
5. Who is on call, and which named person is the backup?

These involve spending and are asked one at a time:

1. The server itself.
2. Provider capacity for two instances.
3. Backup storage away from the host.
4. An outside monitor or pager, if the chosen one costs money.

See the [deploy runbook](../runbooks/deploy-and-rollback.md), [graceful shutdown](../shutdown.md), [health](../health.md) and [ADR 0003](0003-append-only-stores.md).

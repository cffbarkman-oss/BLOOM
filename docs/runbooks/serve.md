# Serve: local read service

**Scope:** a private, loopback-only synthetic exercise of the standalone
launcher. It is not a deployment recipe. No public listener, production
credentials, provider calls, transaction submission or money-moving paths
are needed. See [serve flags](../serve-flags.md), [health](../health.md) and
[shutdown](../shutdown.md).

## Start and verify

From the repository root with Node meeting the workspace engine requirement
and the locked development dependencies installed:

```sh
npm run build
serve_data="$(mktemp -d)"
node scripts/serve.mjs --self-test --data "$serve_data"
```

Expect exit 0, with the health probe answering and `indexer: null`. The
self-test starts an ephemeral loopback listener and closes it. Do not reuse
an operator or live data directory for this test.

For an interactive, isolated local reader, choose a new directory:

```sh
serve_data="$(mktemp -d)"
node scripts/serve.mjs --data "$serve_data" --port 0
```

Use the loopback port printed on the terminal. The launcher prints an
ephemeral dev credential; keep the terminal private and do not capture or
forward startup output. No key persists across a restart. In a separate
terminal, substitute the actual port in this **public health** request:

```sh
curl --noproxy '*' --fail --silent --show-error http://127.0.0.1:8080/health
```

For a fresh reader, expect HTTP 200, no observed events, and
`indexer: null`. A missing optional pipeline observation remains unknown.
An HTTP 200 response alone is not a healthy component or completeness
attestation. Examine the `status` and `components` fields.

The server listens on `127.0.0.1` only. It offers neither TLS nor
authentication for all public reads. Do not expose it to public interfaces,
proxies or shared synthetic/real workloads. Without `--fetcher` no
scheduler is constructed. For a local synthetic scheduler exercise follow
the [indexer runbook](indexer.md). The standalone launcher does not register
token page inputs and rejects the legacy venue-snapshot flags; a 404 for
an unregistered page is expected. Metrics are independently disabled by
default; see [metrics](metrics.md).

## Triage

| Symptom | Check and action |
| --- | --- |
| Startup exits 2 | Verify exact documented flags and values; port 0 is valid. Unknown, duplicate and malformed flags are refused. Do not substitute a different data path to hide an error. |
| Startup fails to open the data path or bind the loopback port | Check the local path, permissions, disk health and whether another listener/writer is active. Use a fresh synthetic directory for a clean reproduction. |
| Health answers but reports degraded | Read individual store/indexer/pipeline states and aggregate history. A stopped/stale indexer or a known history gap can degrade an otherwise responsive service. |
| Store is `stale-unknown` | A bounded refresh may have failed (changed, missing, oversized or incomplete journal). Data routes may retain the last verified view; do not treat it as current. Stop the affected writer and preserve original evidence for review. |
| Timestamp seems older after backfill | Distinguish `newestEventTime` (max accepted block time) from `lastAppendedAt` (block time of last persisted row). Neither is append wall-clock time nor chain tip freshness. |

Do not repair journal rows by hand, launch a second writer on the same
path or advance an uncertain checkpoint. See [replay](replay.md).

## Shutdown and restart

Stop local requests, then use Ctrl-C (SIGINT) or SIGTERM. The launcher
stops the indexer and closes the HTTP server with a bounded drain. Expect
exit 0 only on a drained result with indexer absent or stopped. A timed-out
drain or failed indexer stop exits nonzero. A clean HTTP drain does not
prove that delivered indexer work was durably acknowledged.

Do not restart a writer before the previous writer has stopped. For a
failed shutdown, preserve the journal together with its gap, decoder
failure and pending sidecars; follow [indexer recovery](indexer.md) and
[replay](replay.md) in a separate diagnostic directory. Any cleanup of
synthetic scratch data must be restricted to known operator-owned files
under the applicable retention procedure. Q05/Q08/Q09 and independent F13
review remain open. Use the [incident template](incident-template.md)
for unresolved faults; no production handoff or owner assignment is implied.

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

Use the loopback port printed on the terminal. The launcher writes an
ephemeral dev credential to `dev-key` in the data directory (mode 0600) and
prints only the path and a fingerprint. Do not copy or forward that file.
No key persists across a restart. In a separate terminal, substitute the
actual port in this **public health** request:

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
| Startup exits 2 with `dev-key already exists` or `another serve may be replacing` | Read the reason in the message and follow [Leftover dev key](#leftover-dev-key). |
| Startup exits 2 with `cannot write the dev key file` | The reason ends the line. `EPERM` or `ENOTSUP` can mean that the file system has no hard links; use a data directory on a local disk. |
| Startup prints `replaced the dev key file that process N left behind` | No action for the key. Process N was killed instead of stopped, so check why, and check the journal as after any failed shutdown. |
| Startup fails to open the data path or bind the loopback port | Check the local path, permissions, disk health and whether another listener/writer is active. Use a fresh synthetic directory for a clean reproduction. |
| Health answers but reports degraded | Read individual store/indexer/pipeline states and aggregate history. A stopped/stale indexer or a known history gap can degrade an otherwise responsive service. |
| Store is `stale-unknown` | A bounded refresh may have failed (changed, missing, oversized or incomplete journal). Data routes may retain the last verified view; do not treat it as current. Stop the affected writer and preserve original evidence for review. |
| Timestamp seems older after backfill | Distinguish `newestEventTime` (max accepted block time) from `lastAppendedAt` (block time of last persisted row). Neither is append wall-clock time nor chain tip freshness. |

Do not repair journal rows by hand, launch a second writer on the same
path or advance an uncertain checkpoint. See [replay](replay.md).

## Leftover dev key

A serve that is killed can leave `dev-key` and some `dev-key.*` files in its
data directory. The next start clears them by itself when it can prove that
every recorded process is gone. Otherwise it exits 2 and leaves those files as
they are. See [the dev key file](../serve.md#the-dev-key-file) for the rules.

| Reason in the message | Action |
| --- | --- |
| `Process N may still be a running serve` | Look at process N (`ps -p N`). If it is a serve, stop it with SIGTERM and start again. If it is another program that got the same number, clear the files. |
| `... cannot be tied to this boot and container` | The file is from before a reboot, from another container or host, or from a system without Linux `/proc`. Check every container and host that mounts this directory, then clear the files. |
| `No owner record matches it` | An older serve wrote the key, or it was changed. Clear the files. |
| `More than one owner record matches it` | Someone copied or renamed a record. Clear the files. |
| `"..." is not readable` | Another version may have written that file. Clear the files. |
| `This system cannot tell which serve wrote it` | Linux `/proc` is not available. Clear the files. |
| `dev-key came back during its replacement` | A program that is not a current serve wrote it. Find that program first. |

To clear the files, first make sure that no serve uses the directory. Then
delete every `dev-key*` file in it. Deleting only `dev-key` is not always
enough. A leftover `dev-key.replace-*` mark still blocks the next start, and a
leftover `dev-key.owner-*` record blocks a later automatic replacement.

If the message says `another serve may be replacing` and process N is a serve,
two starts have met. Wait for the other one, then start again if you
still need to.

Never delete these files under a running serve. Do not print `dev-key` or
attach it to a report; the fingerprint is enough to name a key.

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

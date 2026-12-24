# Deploy and rollback: hosted read API

**Scope:** a proposed procedure for a private devnet host, under [ADR 0016](../adr/0016-hosted-topology.md).
**It cannot be used yet.**
The configuration below is an untested example, and nothing here approves a public or mainnet deployment.

## What must exist first

| Part | State |
| --- | --- |
| Hosted entry point, `serve-hosted.mjs` | Not written |
| `/livez` and `/readyz` | Not written; see the [health contract](hosted-health-contract.md) |
| Fetcher that takes its endpoint from a credential | Not written; `scripts/fetcher-rpc.mjs` reads `BARK_RPC_URL` from the environment |
| Release archive with a checksum | Not built |
| Live backup and restore | Not written; the [current drill](backup-restore.md) covers stopped synthetic data only |
| Recording trades missed during a restart | Not written; required for stage 2 |
| Owner approval of the host and a named on-call person | Not given |

Use the [serve runbook](serve.md) for local work until then.

## Rules that always apply

- Never run two writers on one journal.
- Never run `chmod`, `chown`, `touch`, `mv` or `ln` on a live journal file. After a metadata change, the next read or health sample marks the store stale. Ingest then stops until a restart.
- Backups may only read the live files.
- Never edit or delete journal rows by hand.
- Do not run old code on a journal whose format a newer release changed.

## Layout

| Path | Content |
| --- | --- |
| `/opt/bark/releases/RELEASE_SHA` | One unpacked release, owned by root and read-only |
| `/opt/bark/slots/blue`, `/opt/bark/slots/green` | Links to the release each instance runs |
| `/opt/bark/node` | The pinned Node runtime |
| `/var/lib/bark/blue`, `/var/lib/bark/green` | One journal folder per instance, mode 0700 |
| `/etc/bark/api-blue.env`, `/etc/bark/api-green.env` | Settings that are not secret |
| `/etc/bark/credentials` | Secret source files; see the [secrets runbook](hosted-secrets.md) |

| Instance | API address | Health address |
| --- | --- | --- |
| blue | `127.0.0.2:8080` | `127.0.0.2:9080` |
| green, stage 2 only | `127.0.0.3:8080` | `127.0.0.3:9080` |

## Example unit

```ini
# EXAMPLE, NOT APPLIED: /etc/systemd/system/bark-api@.service
[Unit]
Description=Bark read API (%i)
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=600
StartLimitBurst=5

[Service]
Type=exec
User=bark-api
Group=bark-api
WorkingDirectory=/opt/bark/slots/%i
StateDirectory=bark/%i
StateDirectoryMode=0700
UMask=0077
# Non-secret values only: BARK_HOST, BARK_DRAIN_MS, BARK_ADDRESS.
EnvironmentFile=/etc/bark/api-%i.env
LoadCredential=api-keys.json:/etc/bark/credentials/api-keys.json
LoadCredential=rpc-url:/etc/bark/credentials/rpc-url
LoadCredential=log-wallet-salt:/etc/bark/credentials/log-wallet-salt
# The kernel releases this lock when the process ends, so it cannot go stale.
ExecStart=/usr/bin/flock --no-fork --nonblock --conflict-exit-code 75 %S/bark/%i/writer.lock \
  /opt/bark/node/bin/node --max-old-space-size=6144 scripts/serve-hosted.mjs \
  --data %S/bark/%i --credentials %d --host ${BARK_HOST} --port 8080 --ops-port 9080 \
  --drain-delay-ms ${BARK_DRAIN_MS} --fetcher ./scripts/fetcher-rpc.mjs
# The URL scheme is left out on purpose, so curl assumes plain HTTP here.
ExecStartPost=/usr/bin/curl --silent --fail --output /dev/null --retry 540 --retry-delay 1 \
  --retry-max-time 540 --retry-all-errors --max-time 2 ${BARK_HOST}:9080/readyz
TimeoutStartSec=600
TimeoutStopSec=60
KillSignal=SIGTERM
Restart=on-failure
RestartSec=2
# 2 is a configuration error, 75 is a second writer, 243 is a missing credential file.
# Retrying helps none of them.
RestartPreventExitStatus=2 75 243
# Example sizes for one instance on a 16 GB host.
MemoryHigh=7G
MemoryMax=8G
TasksMax=128
LogNamespace=bark
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=
SystemCallArchitectures=native
# Do not add MemoryDenyWriteExecute: V8 needs executable memory.

[Install]
WantedBy=multi-user.target
```

Example settings file for blue:

```ini
# EXAMPLE, NOT APPLIED: /etc/bark/api-blue.env
BARK_HOST=127.0.0.2
BARK_DRAIN_MS=0
BARK_ADDRESS=PUBLIC_DEVNET_ADDRESS
```

Use `BARK_DRAIN_MS=6000` for both instances in stage 2.
The current fetcher does not check the mainnet-read opt-in, so install only a devnet endpoint here.

## Example Caddyfile

```caddyfile
# EXAMPLE, NOT APPLIED: /etc/caddy/Caddyfile
{$BARK_SITE} {
  # The trailing star matters: the API also answers /health/ as /health.
  @private path /health* /metrics* /livez* /readyz*
  respond @private 404

  reverse_proxy {
    import /etc/caddy/bark-upstreams.caddy
    lb_policy first
    lb_try_duration 20s
    lb_try_interval 250ms
    health_uri /readyz
    health_port 9080
    health_interval 2s
    health_timeout 1s
    health_fails 2
    transport http {
      keepalive 4s
      dial_timeout 1s
      response_header_timeout 32s
    }
  }
}
```

The upstream file holds one line, with the active instance first:

```caddyfile
# Stage 1
to 127.0.0.2:8080
# Stage 2, blue active (replaces the line above)
# to 127.0.0.2:8080 127.0.0.3:8080
```

Leave access logs off, because they would record client addresses.
Add request limiting per client address before any public access.
The API counts all callers without a key together, so one busy client can use up the limit for everyone.

## Log retention

```ini
# EXAMPLE, NOT APPLIED: /etc/systemd/journald@bark.conf
[Journal]
Storage=persistent
SystemMaxUse=2G
SystemKeepFree=5G
# Placeholder until the retention question, Q05, is answered.
MaxRetentionSec=14day
```

## Drain and timeouts

| Step | Value | Reason |
| --- | --- | --- |
| Proxy notices `/readyz` failing | About 5 s at worst | Two checks 2 s apart, plus a 1 s timeout |
| Drain delay | 0 in stage 1, 6 s in stage 2 | Stage 2 lets the proxy switch before the listener closes |
| Server response deadline | 30 s | Set in the server |
| Drain limit | 35 s | Longer than the response deadline; the shutdown library defaults to 5 s, so the entry point must set it |
| systemd stop limit | 60 s | Longer than 6 s plus 35 s |
| Proxy keep-alive | 4 s | Shorter than the server's 5 s, so the proxy does not reuse a closing connection |

On SIGTERM the entry point must do this, in order:

1. Make `/readyz` answer 503 while requests still work.
2. Wait for the drain delay.
3. Stop the indexer, close the listener and wait for running requests.
4. Exit 0 only if requests drained and the indexer stopped or was absent; otherwise exit 1.

## Stage 1: one instance

**Limits**

- New requests wait at the proxy for up to 20 s while the instance restarts, then fail.
- The wait is the drain (0 to 35 s) plus Node start plus replay.
- One recorded synthetic run replayed 700,000 events in 16.39 s, so a large journal alone can use most of the 20 s.
- A restart can miss trades, and nothing records the missed range today, so assume a gap.

**Deploy** (as root on the host)

1. Compare the archive with its published checksum; if they differ, stop.
2. Unpack it to a new release folder, owned by root and not writable by the service user.
3. Run the release self-test against an empty scratch folder, never the live data folder.
4. Read the release note and confirm whether the journal format changed.
5. Take a backup and confirm that it verifies.
6. Record the current release and file sizes:

   ```sh
   readlink -f /opt/bark/slots/blue
   stat --format '%n %s' /var/lib/bark/blue/events.jsonl*
   ```

7. Check the unit file:

   ```sh
   systemd-analyze verify /etc/systemd/system/bark-api@.service
   ```

8. Point the slot at the new release and restart:

   ```sh
   ln -s /opt/bark/releases/RELEASE_SHA /opt/bark/slots/blue.next
   mv -T /opt/bark/slots/blue.next /opt/bark/slots/blue
   systemctl restart bark-api@blue
   ```

9. The restart command returns only after `/readyz` passes or the start fails.
   If the process exits early, the start check may keep retrying for up to 540 s.
   Watch `systemctl status bark-api@blue` in a second terminal, and stop the unit if its main process has exited.
10. Check the result:

    ```sh
    curl --silent --output /dev/null --write-out '%{http_code}\n' 127.0.0.2:9080/readyz
    curl --silent 127.0.0.2:8080/health
    systemctl show bark-api@blue --property=ActiveState,NRestarts,ExecMainStatus
    ```

11. Expect status 200, an indexer state of `ok` after a few polls, and a newest event time that moves forward when there are trades.
12. Watch for 15 minutes, then record the release, time, operator and result.

**Rollback**

1. If the new release changed the journal format, stop the service and restore the backup instead of reusing the journal.
2. Otherwise point the slot at the recorded previous release, using the same commands.
3. If systemd refuses to start after repeated failures, run `systemctl reset-failed bark-api@blue` first.
4. Repeat the checks above.

## Stage 2: blue and green

Do not start stage 2 until a restart records any range it missed.
These steps assume blue is active; swap the names when green is active.

**Deploy to the standby**

1. Do steps 1 to 5 of the stage 1 deploy.
2. Point green at the new release and restart green only.
3. Wait until green answers 200 on `/readyz`.
4. Record the gap-file sizes, then wait at least 10 minutes:

   ```sh
   stat --format '%n %s' /var/lib/bark/green/events.jsonl.history-gaps.jsonl \
     /var/lib/bark/green/events.jsonl.decode-failures.jsonl
   ```

   A missing file counts as size 0.

**Cutover check: every line must pass**

- Green answers 200 on `/readyz`.
- Green's `/health` shows the indexer as `ok` and the store as neither `stale-unknown` nor `unknown`.
- Both gap files have the same size as at the start of the wait.
- `malformedRows` and `conflicts` did not rise.
- Green's newest event time is equal to or later than blue's.

Do not count the ranges in `/health` for this check, because a cap on that list could hide a new gap.

**Cutover**

1. Put green first in the upstream file.
2. Run `systemctl reload caddy`, and stop if it reports an error.
3. Confirm that new requests reach green.
4. Watch for 15 minutes, and keep blue running on the old release for 24 hours.

**Rollback**

1. Confirm that blue answers 200 on `/readyz`; if it is stopped, start it and wait.
2. Put blue first in the upstream file and reload Caddy.
3. Leave green running for investigation unless it is causing harm.

**After an unplanned failover**

The proxy returns to the first instance as soon as it is ready again.
Put the healthy instance first straight away, before the failed one comes back.
Run the cutover check before you return traffic.

## Triage

| Symptom | Action |
| --- | --- |
| Start exits 2 | A flag, setting or credential is wrong. Read the log; do not retry in a loop. |
| Start exits 75 | Another process holds the journal. Find it; never delete the lock file to get past it. |
| Start exits 243 | systemd could not load a credential file. Check that all three files in the [secrets runbook](hosted-secrets.md) exist. |
| Start takes over 600 s | The replay is too long. Keep the journal and escalate. |
| `/readyz` is 503 and the store is `stale-unknown` | Something changed the journal file. Preserve the evidence first, then restart that instance. |
| `/readyz` is 200 but `/health` is degraded | Read the components. A known history gap degrades health without making the instance unready. |
| Memory nears its limit | Plan a move to a larger host. A restart reloads the same data and frees little. |

Use the [incident template](incident-template.md) for anything unresolved.

## Rehearsal before first use

- [ ] A kill with SIGKILL recovers without manual steps.
- [ ] A second writer on the same journal is refused with exit 75.
- [ ] A start that exits early is noticed and its unit stopped in under one minute.
- [ ] Twenty restarts under load are measured, and each failed request has an explanation.
- [ ] Someone who did not write this runbook completes a rollback.
- [ ] The proxy hides the private paths in every spelling listed in the [health contract](hosted-health-contract.md).
- [ ] No secret appears in the logs, using the check in the [secrets runbook](hosted-secrets.md).
- [ ] A restore drill passes.
- [ ] Stage 2 only: a cutover and rollback under load lose no requests and leave no unrecorded gap.

Every systemd, Caddy, flock and curl detail here must be confirmed in that rehearsal.

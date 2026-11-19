# Live serve

Round 130 proved the RPC client could decode mainnet transactions. This round ran the **whole read
path** - store, scheduler, server - against that node for about forty seconds.

~~~text
node scripts/serve.mjs --port 8102 --data /tmp/bark-live2 \
  --interval 6000 --fetcher ./scripts/fetcher-rpc.mjs
~~~

Evidence: `docs/evidence/live-serve-2026-11-19.json`.

---

## What it did

| Observation | Value |
| --- | --- |
| indexer ran and stored | 7 events by the time of the snapshot |
| last batch | 10 seen, **4 indexed**, **4 reverted**, 2 unclassified |
| `unverifiedMint` | **0** - real trades put the mint in the account keys, so the diagnostic stayed quiet |
| `/trades` | returned stored events with real signatures |
| `/tokens/search` | listed real pump.fun mints with trade counts |
| shutdown | `SIGTERM` drained cleanly |

The 4 reverted and 2 unclassified entries are the pipeline **counting** rather than hiding: half the
window was failed or non-trade transactions, and the batch report says so.

---

## First real latency numbers

Forty requests from localhost, then `/metrics`:

| Route | n | errors | p50 | p99 |
| --- | --- | --- | --- | --- |
| `/health` | 13 | 0 | 0.1 ms | 19.5 ms |
| `/trades` | 12 | 0 | 0.1 ms | 0.4 ms |
| `/tokens/search` | 12 | 0 | 0.1 ms | 24.1 ms |

**These are not production numbers.** Three limits are stated in the evidence file: localhost client,
no concurrency, and a single-digit event store. What they establish is that the instrumentation works
end to end and produces plausible values - which is exactly what the latency claim said was missing.

---

## What moves, and what does not

| Claim | Before | Now |
| --- | --- | --- |
| latency | *"needs a deployment"* | **measured on a real deployment of one process**, under no load, for forty seconds |
| live indexing | observed last round | observed **through the server**, not just the client |

The claim is narrowed rather than removed: **performance under load and over days** is still unmeasured,
and a 0.1 ms p50 on seven events says nothing about a hundred thousand.

---

## Why this was worth a round

The difference between "the pieces are tested" and "the pieces run together against the network" is the
difference this repository has been closing one seam at a time. This time the seam was the whole
process.

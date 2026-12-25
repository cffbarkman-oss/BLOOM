# Replay contract (read-only history)

## Occurrences

The canonical occurrence key is `signature:source:kind:index`, where the
ordinal is a nonnegative safe integer within that transaction, source and
kind. Slot and transaction position describe observation/order, not identity.
The legacy `signature:index` key aliases the qualified key only when the
source, kind, signature and ordinal are all known and consistent. Two full
legacy records with the same raw ID but different source/kind are separate
occurrences. Lightweight/partial legacy inputs without that evidence retain
their opaque raw identity; they cannot be assumed to identify qualified rows.
Persisted full envelopes must validate before indexing or deduplication.

## Merge and order

First accepted observation wins on contradiction. Compatible observations
may enrich absent/undefined fields, including known transaction position
and payload fields; no known field may be removed or changed. Equal values
are idempotent. Arrays and non-record values are atomic; explicit null is
not silently replaced. A contradictory incoming observation is rejected
as a whole (including any proposed additions), recorded as a conflict with
the canonical key and differing field paths, and must not establish
coverage. For compatible inputs the merged content is independent of input
order. A fresh event may use the qualified ID; existing legacy display IDs
may remain unchanged. Cursor positions use the qualified occurrence key,
not the legacy display ID; ambiguous old raw cursors require restarting
pagination. Cursors are positions in the current ordered view, not immutable
snapshots across concurrent backfill/enrichment.

Order uses slot, actual transaction position when known, then deterministic
signature/ordinal/identity fallback. Missing positions sort after known
positions; this is not proof of chain chronology. Readers must distinguish
ordering uncertainty from measured history. `transactionPosition` reports
`unknown-position` for absent or invalid position evidence (represented by
the omitted `transactionIndex` field on the existing wire); the local
occurrence ordinal never supplies the missing position.

## Finality and coverage

Bundled RPC history reads request finalized records only. Custom fetchers,
backfill providers and imports must satisfy the same contract; the event
schema itself does not attest finality. A successful fetch or append is not
proof of complete history. Unavailable fetches, decode quarantine, conflicting
observations, malformed rows and unpersisted work leave coverage unknown,
not empty, safe or zero. Unknown intervals with known slots identify
affected inclusive ranges; unknown extent must remain explicit. Pending
work is not acknowledged until its events and gap evidence have been
persisted; an orderly stop must report failure or retain recoverable work
when it cannot persist pending data. Bounds on recent-window retries do not
turn expired unresolved signatures into completed history.

## Migration and recovery

Existing provisional or unknown-provenance history is not automatically
finalized by a later replay. A conflicting slot is evidence of incomplete
history, not permission to rewrite the prior record. Rebuild into a new
store from finalized provider history, verify coverage and decoder/ordinal
version, and only then adopt the rebuilt history. Replay omitted venues;
do not infer a missing venue from a legacy raw ID. Changed decoder ordinal
semantics require rebuild and new pagination positions, not identity
guessing. Preserve the source store and diagnostics for review. Legacy
range-only checkpoints without verified persisted events must be replayed.

Gap diagnostics are conservative: later good records do not clear unrelated
unknown intervals, and no automatic reconciliation/clearing is implied by
a replay. Operators must verify the missing interval and rebuild/review the
evidence before claiming completeness. One writer per event-store path and
its sidecars/checkpoints is required. Append/rename tests establish ordinary
I/O recovery, not power-loss durability or production provider qualification.
This contract is a read-path policy, not economic reconciliation, authority
to act, or a change to the F17 keeper-facing market adapter.

## Synthetic scale and restart soak (S108)

The local `FileEventStore` ingest boundary accepts normalized event
envelopes; the soak exercises that boundary and the real persisted journal
and history indexes, not an RPC fetcher or venue decoder. Every generated
envelope is synthetic. Workload generation is seeded, indexed by delivery
offset and lazy, so the generator holds only the current batch and retries
the same observations after a process restart. A replacement at a different
slot with the same occurrence identity is a contradiction, not a canonical
chain reorganization: the first observation survives and the affected slots
remain unknown.

Run from the repository root after building:

```sh
# Also included in default npm test (10,000 deliveries).
node --test packages/runner/dist/test/ingest-soak.synthetic.test.js

# Explicit offline long run (1,000,000 deliveries).
BARK_SOAK=1 node --test packages/runner/dist/test/ingest-soak.synthetic.test.js

# Optional budget enforcement on this machine.
BARK_SOAK=1 BARK_SOAK_ENFORCE=1 node --test packages/runner/dist/test/ingest-soak.synthetic.test.js
```

The test uses private temporary synthetic journals and a test-only offset
checkpoint; there is no production checkpoint or storage-policy change.
Only one process writes each journal at a time. It deliberately stops one
writer before append and another after append but before checkpoint
publication, using actual abrupt process termination. Restarts open the
journal and resume at the last acknowledged offset. The independent clean
run and fresh replay must agree on accepted history and diagnostic state;
an old checkpoint is never proof that chain history is complete. Physical
gap sidecar rows may repeat when reattempting a batch; their distinct
conflict and unknown-interval evidence must not disappear.

Resource measurements are synthetic engineering diagnostics, not an SLO.
Budget breaches are reported by default; exact `BARK_SOAK_ENFORCE=1`
makes them test failures. Correctness failures are always failures.
The file reference store still retains accepted events, read indexes and
coverage diagnostics in memory. Its retained state grows with cardinality;
the soak checks a finite workload's processing and resource bounds, not
constant-memory storage of an indefinitely growing history. A bounded
retention or disk-backed design would need a separately qualified storage
contract (Q08), not silent eviction or weakened coverage.

### Workload and measured state

The fixed seed is `1082026`. Batches contain 1,000 deliveries; each ten
deliveries include seven distinct trade occurrences, one exact repeat,
one compatible enrichment and one conflicting slot replacement. Delivery
order is shuffled within small slot ranges; one of the seven accepted
occurrences retains unknown transaction position. The 1,024 simulated
projects span five venues and up to 50,000 slots. Display prices are
independently seeded fixture values; base amounts are exact bigints above
JavaScript's safe integer range. No amounts or prices are derived from
real fills. The fixture journal includes `synthetic: true` in each
envelope and payload; generated diagnostic rows are attributable by the
synthetic journal pathname, occurrence and signature.

Each clean, resumed and rebuilt view checks distinct occurrence counts,
enrichment and contradiction handling, ordering, exact bigint identity,
and unknown position evidence. It hashes the complete descending event
index, mint summaries, every candle in all six existing intervals,
aggregate history status and accepted journal bytes. It also hashes
the conflict sidecar, excluding only the known retransmitted batch's
byte-identical repeated diagnostic rows. Event and candle hashing use
pages of at most 500 copied rows, not a detached full event-store snapshot.

Startup and writer recovery now read the journal incrementally in 1 MiB
chunks, framing records at byte-level newline boundaries and hashing the
exact bytes, so scanner storage is bounded by the fixed chunk and longest
individual record rather than journal length. A stable descriptor and
path stamp must agree before and after scanning; a changed image cannot
be acknowledged or healed. Writer recovery still rereads and hashes the
whole journal, but parses it again only if the size or SHA-256 differs from
the last completed replay, or if rows were indexed since then. The existing 16 MiB running-reader refresh
limit is unchanged. A recovery may stage a second retained index before
publication, and keeps it between attempts while the newline that isolates a
torn tail cannot be written; sidecar aggregation and retained views remain
dependent on cardinality.

Initial advisory resource budgets (per worker and measurement):

| Metric | Budget |
| --- | ---: |
| Peak RSS (process high-water) | 5,120 MiB |
| Heap used (boundary sample) | 3,072 MiB |
| 100k-delivery interval wall time (10k in smoke) | 90 s |
| Each open/replay and each final state hash | 120 s |

Workers run serially in separate processes. The parent measures wall
time between delivery checkpoints, including spawn, kill and journal
reopen costs at restart boundaries. Process high-water RSS includes
unsampled peaks; heap usage is sampled, not a heap peak measurement.
The full report includes each open/pause/hash phase and both lanes'
100k measurements. Budgets are engineering guardrails, not calibrated
service thresholds. The 10k run completed in 4.24 s with peak worker
RSS 128.05 MiB and no breaches; its two seeded crash offsets were 2,000
and 6,000. All three states contained 7,000 accepted events, 1,000
distinct conflicts and 10,520 candles with history still unknown and
finality unverified.

### Million-delivery evidence (synthetic, 2026-12-06)

The complete advisory opt-in run exited 0 in **774.41 seconds** (three
registered tests, three passes). Node v22.23.5, Linux x64, QEMU Virtual CPU
version 2.5+, 16 logical CPUs, 33,659,371,520 bytes RAM and a V8 heap limit
of 4,345,298,944 bytes. One serial worker at a time; no provider or chain
traffic. These are measured values from one run, not a latency calibration.

- 1,000,000 deliveries, 700,000 distinct accepted events, 300,000 duplicate
  attempts (100,000 exact repeats, 100,000 enrichments, 100,000 rejected
  contradictions). 100,000 accepted events retain unknown position.
- First SIGKILL before append at offset 11,000: checkpoint 11,000 and
  7,700 accepted. Second SIGKILL after append at offset 390,000:
  checkpoint still 390,000 and 273,700 accepted (the next 1,000 input
  deliveries persisted but not checkpointed). Resumption retried those
  deliveries without adding or changing accepted rows.
- All three states matched exactly: 342,159,590 accepted-journal bytes,
  1,024 projects, 373,008 candles, 100,000 distinct conflicts, 3,532
  unknown intervals, no malformed rows or quarantines. Coverage remained
  `unknown`, finality `unverified`, ordering uncertain. The clean lane
  had 200,000 gap rows (42,807,476 bytes); the resumed lane had the
  same rows plus 200 byte-identical retries (42,850,438 bytes). Fresh
  read-only reconstruction preserved those bytes and diagnostics.

All six SHA-256 comparisons used the full hashes in the synthetic TAP
report; their common display prefixes are recorded here for readability.

| State component | SHA-256 prefix |
| --- | --- |
| Ordered events | `1ab127d3468be255` |
| History and health | `a1b10b987f1b2b4e` |
| Mint summaries | `5bf66dbcdcd4bdb0` |
| Candles | `1cc1d15981f66d14` |
| Normalized gap rows | `99ac0df929dfd722` |
| Accepted journal bytes | `04da2f9da1fde55d` |

Per-100k measurements (RSS is high-water for the current worker, not
cumulative across killed workers; all times in seconds, all memory in MiB):

| Deliveries | Clean interval s | Clean peak RSS MiB | Clean heap MiB | Resumed interval s | Resumed peak RSS MiB | Resumed heap MiB |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 8.05 | 247.7 | 133.0 | 11.30 | 258.8 | 125.6 |
| 200,000 | 16.36 | 369.0 | 231.3 | 21.40 | 378.3 | 230.4 |
| 300,000 | 27.97 | 548.2 | 218.6 | 36.06 | 562.4 | 228.3 |
| 400,000 | 37.76 | 565.9 | 477.5 | 52.90 | 355.2 | 250.7 |
| 500,000 | 9.85 | 788.4 | 688.3 | 9.51 | 562.2 | 476.2 |
| 600,000 | 20.52 | 876.4 | 499.6 | 18.24 | 803.8 | 705.8 |
| 700,000 | 29.82 | 876.4 | 713.4 | 27.86 | 974.7 | 453.3 |
| 800,000 | 48.95 | 1059.5 | 948.0 | 42.64 | 996.5 | 688.0 |
| 900,000 | 61.01 | 1321.8 | 1205.6 | 56.31 | 1051.0 | 944.7 |
| 1,000,000 | 79.79 | 1488.0 | 674.1 | 73.80 | 1243.3 | 635.7 |

| Lane and phase | Checkpoint offset | Open/hash s | Peak RSS MiB | Heap MiB |
| --- | ---: | ---: | ---: | ---: |
| Clean open | 0 | 0.00 | 61.8 | 8.6 |
| Clean hash | 1,000,000 | 22.81 | 1548.9 | 794.5 |
| Resumed open | 0 | 0.00 | 61.8 | 8.6 |
| Resumed pause | 11,000 | n/a | 125.2 | 39.4 |
| Resumed open | 11,000 | 0.25 | 109.7 | 26.5 |
| Resumed pause | 390,000 | n/a | 591.8 | 494.9 |
| Resumed open | 390,000 | 6.43 | 355.2 | 244.4 |
| Resumed hash | 1,000,000 | 22.60 | 1306.1 | 758.8 |
| Rebuilt open | 1,000,000 | 16.39 | 785.8 | 691.8 |
| Rebuilt hash | 1,000,000 | 21.64 | 946.1 | 805.2 |

Zero advisory breaches: peak RSS 1,548.9 MiB, maximum sampled heap
1,205.6 MiB, maximum 100k interval 79.79 s. The increasing interval
cost and retained memory are visible; no claim of constant throughput
or flat memory with increasing history. The replay scanner removes the
whole-journal materialization overhead. The retained read indexes,
including repeatedly recomputed active candle buckets, still have
cardinality-dependent processing costs.

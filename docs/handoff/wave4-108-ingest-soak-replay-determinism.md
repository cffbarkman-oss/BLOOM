# Wave 4 — 108: Ingest soak and replay determinism

Date: 2026-12-06 (Stockholm). Base `856c71d`; clean at entry.
All parallel file ownership was coordinated within this prompt. The runner
owns the single commit and push; no Git writes.

Disposition: pass — seeded offline ingest/restart/rebuild workload, measured resource reporting and bounded journal-scanning regressions implemented.

## Steps and regression evidence

| Step | Implementation and test evidence |
| --- | --- |
| 1. Synthetic generation | `packages/runner/test/ingest-soak-generator.synthetic.ts` and `ingest-soak-generator.synthetic.test.ts`: `synthetic soak offsets reproduce the same deliveries at any batch boundary`; `synthetic soak delivers valid distinct venues, projects, slots and replay cases`; `synthetic soak has exact scale counts and restart-compatible prefixes`. Counter-based seed and random-access offset, bounded batch, 1,024 synthetic projects, five venues, varied seeded display values, local slot disorder, exact bigint amounts, duplicates, compatible enrichments and contradictory replacements. Failing first: missing generator module (TS2307 and runtime import error). A further diversity assertion failed with a constant display price and passed with seeded values. |
| 2. Soak and restart | `packages/runner/test/ingest-soak-harness.synthetic.ts`, `ingest-soak-worker.synthetic.ts`, `ingest-soak.synthetic.test.ts`: `synthetic soak checkpoint and crash schedule refuse invalid progress`; `synthetic ingest soak survives seeded crashes and matches clean replay`. Real `FileEventStore` append batches and actual child SIGKILL before append and after append/before checkpoint; checkpoint reread and persisted-state checks at each reopen; complete clean/continued/rebuilt event, candle, summary, history, normalized conflict and journal digests. Failing first: test compilation rejected missing harness module (TS2307). Tests enforce known accepted/conflict/enrichment/unknown-position counts and exact base amounts, not merely agreement between empty or truncated views. |
| 3. Resource budgets | Same harness and `synthetic soak budgets retain every breach and allow equality` in `ingest-soak.synthetic.test.ts`. Every 100k input deliveries (10k smoke) record wall time, sampled heap and RSS; open, pause and hash measurements also retained. Test-only initial engineering budgets: 5,120 MiB RSS high-water, 3,072 MiB sampled heap, 90 s per interval, 120 s per open/hash. Boundary/every-breach test failed to compile before new module existed; the budget calculation is deterministic. Timing and memory alone report by default; explicit `BARK_SOAK_ENFORCE=1` enforces. |
| 4. Default 10k | `synthetic ingest soak survives seeded crashes and matches clean replay` is in the existing runner `dist/test/*.test.js` npm test glob. With no opt-in the exact same test runs 10k deliveries; focused smoke measured 4.24 s (3 registrations 3 pass in 4.42 s). Actual two-process interruptions and full hash checks, not a timed mock. |
| 5. Findings and replay contract | `packages/runner/src/store.ts` and `packages/runner/test/replay-scale.synthetic.test.ts`: `replay loads and recovers in chunks across UTF-8 and record boundaries`; `replay rejects a changing image before healing an uncertain tail`. Both observed red on the old loader (whole-journal-read assertion and missing expected exception on changed recovery image), then green. `docs/replay-contract.md` documents method, opt-ins, resource measures, evidence and remaining boundaries; `docs/env.md` lists flag semantics. Prose itself has no failing-first executable behavior. |

## Findings and fixes

Full-file startup/recovery allocation previously held the journal buffer,
string and split lines in addition to the retained view. The new streaming
scanner uses a 1 MiB read buffer and carry for the longest individual row,
updates the verified digest over exact bytes and preserves malformed rows,
UTF-8 boundaries, exact amount encoding, conflicts and newline/torn-tail
semantics. The recovery race regression also prevents healing an unstable
image before stamp verification. Full snapshot publication remains atomic
in the local observed view, not durable filesystem transaction semantics.
The existing bounded live refresh behavior is unchanged. The privacy
inventory candidate fingerprint for the same `runner-events` group was
reviewed and refreshed; no data/retention group or policy changed.

No earlier test was changed, weakened, deleted or skipped. The focused
runner regression run (before adding six soak-specific registrations) was
83 registered / 82 pass / 1 existing TODO / 0 fail, including the two
loader regressions. Generator tests pass 3/3. The default soak and two
harness contract tests pass 3/3 with no advisory budget breaches.

## Boundaries and dispositions

This is offline synthetic engineering evidence at the normalized event
append boundary, not RPC/decoder qualification, mainnet or devnet evidence,
finalized chain history, or a permission to act. Only a single writer per
journal is exercised; kill points occur before or after append, not within
an OS write, and do not prove power-loss durability. All fixture event
and payload rows bear synthetic markers; test checkpoints/reports are
synthetic and the sidecar evidence has synthetic paths/occurrence identities.
Temporary fixture journals are removed by the harness. No baseline is
proposed for production. Retained event history, read indexes and gap
aggregation still grow with distinct cardinality. Constant-memory storage
of unlimited history requires a separately qualified storage contract
(Q08); this finite-volume evidence is not that claim.

No audit or frontier ID is newly closed, promoted, or weakened. In
particular the existing AUD-016/F17 KEEP boundary remains untouched,
and prior AUD-017/AUD-018/AUD-063/AUD-129/AUD-150 dispositions remain
as recorded. No owner decision assumed, no money path, protected
region, app, program, dependencies, real funds, key or signing changed.

## Files

The six test-only files and `packages/runner/src/store.ts` above;
`docs/replay-contract.md`, `docs/env.md`, `docs/privacy-data-map.md`;
this handoff and generated package, count, TODO, review-surface, handoff
and frontier registers.

## Verification

Baseline: final S107 workspace run at `856c71d`.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4077 / 3941 / 136 / 0 | 4085 / 3949 / 136 / 0 |
| System (included in workspace) | 80 / 80 / 0 / 0 | 80 / 80 / 0 / 0 |

Exact runner verification command (fetch omitted per override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Opt-in workload:

```sh
BARK_SOAK=1 node --test --test-reporter=tap packages/runner/dist/test/ingest-soak.synthetic.test.js
```

See [replay contract](../replay-contract.md#synthetic-scale-and-restart-soak-s108)
for the measurement scope and state equality criteria.

**Million-delivery opt-in: exit 0.** Three tests passed (no failed, skipped,
cancelled or TODO tests), total 774.41 s. Actual process kills before append
at 11,000 and after append/before checkpoint at 390,000; reopened accepted
counts 7,700 and 273,700 respectively. The clean, resumed and rebuilt
states matched full digests and exact expected counts (700,000 accepted,
100,000 enrichments, 100,000 conflicts). The complete per-100k and
open/pause/hash measurements and six digest prefixes are in the replay
contract. Peak worker RSS 1,548.9 MiB; max sampled heap 1,205.6 MiB; max
100k interval 79.79 s; fresh rebuild open 16.39 s. No advisory breach.
All observations are synthetic, not production evidence.

**Final full verification: exit 0.** Locked install, build and typecheck
passed. Workspace: 4,085 registrations, 3,949 pass, 136 TODO, 0 fail,
0 skipped/cancelled; the default 10k soak took 7.37 s in the full
workspace run (under 20 s). System: 80/80; offline E2E: 19/19; all 71
aggregate gates passed, including the repeated workspace/system tests,
commit-scope, protected-regions, frontier boundary, privacy, secret scan,
OpenAPI/client drift and generated documents. The runner independently
re-verifies and owns the single commit and push.

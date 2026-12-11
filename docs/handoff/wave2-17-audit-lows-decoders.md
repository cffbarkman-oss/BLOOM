# Wave 2 — prompt 17: low-severity audit, decoders/parsers

Base: `0f27ee0`, `build/wave2-2026-12`. Worktree was clean at start.
The runner owns the single commit and push; no git writes were attempted.
The requested scope covers 27 IDs. **22 are implemented and tested; 5 remain
open at F16 boundaries.** This is not independent review or production readiness.

## Steps and per-ID disposition

1. Read the audit findings, cited implementations and `FIX-STATUS.md`; checked
   `git log --oneline --grep AUD-xxx` for each requested ID (no prior exact ID
   fix commits) and symbol/predicate `git log --oneline -S` history. The generated
   fix-status table covers medium+ only. None of the requested lows had already
   been fully fixed by harden. Relevant partial harden fixes (especially
   AUD-003/004/020/058/130/134) remain intact.
2. Added normal offline correctness regressions, ran them before changing
   production source, then repaired the contract and reran the affected suites.
   For multi-case tests, positive/boundary controls may already pass in the red
   run. Deferred findings have TODO tests, not faked successful regressions.
3. Preserved existing signatures and fields; added the three-argument overload
   of `parseSeries(text, fields, optionalFields)` alongside the original
   two-argument signature. Expanded the `DecodeResult.reason` literals with
   `missing-metadata` (an explicit unavailable outcome); no callable signature
   changed. No existing test was deleted, skipped, weakened or changed in
   expectation.
4. Missing observations stay unavailable: typed errors, null, counted malformed
   rows or an explicit reason. Lag's historical numeric `-1` event-count
   sentinel remains the documented unavailable value to preserve its public
   type and legacy files; a measured zero remains zero.
5. No in-repo audit fix-status generator was found. Added
   [WAVE2-STATUS.md](../audit/WAVE2-STATUS.md) with an ID/commit/test table rather
   than editing the generated `FIX-STATUS.md`. Regenerated the package index,
   counts and frontier registry via `node scripts/index.mjs` and
   `node scripts/frontier-todos.mjs --write`.

The tests below are identified by their `AUD-xxx:` name prefixes in the
listed test files. History entries are the relevant symbol histories (not
claims that earlier commits closed the lows). See the status table for
the runner's pending commit reference.

| ID | Local result | Regression and history |
| --- | --- | --- |
| AUD-067 | Closed | `pumpfun/test/parse.test.ts`, `pumpswap/test/parse.test.ts`: partial normal log trace supplemented once from CPI and repeated payload occurrences retained (four tests red → green). Fallback history `3008542`, `2b8ae5c`; `375d099` AUD-020 preserved. |
| AUD-068 | **Open/STOP F16** | `pumpfun/test/watch.test.ts` TODO: verified event provenance throughout parser and watcher. History `87951d0`, `9a2680c`, `03e1217`, `7357088`. Protected `pumpfun/src/watch.ts`; provenance verification not asserted. |
| AUD-069 | **Open/STOP F16** | `cli/test/holders.test.ts` TODO: checked live account program/type boundaries. `07fc6c2` token-account decoder history; protected `cli/src/main.ts` and price/account boundary review required. |
| AUD-070 | **Open/document only F16** | `pumpfun/test/v3.test.ts` TODO: checked unsigned fee-config/V3 lengths. History `530b604`. Audit explicitly recommends document only; fee and instruction contract unchanged. |
| AUD-071 | **Open/STOP F16** | `solana/test/ws.test.ts` TODO: unsubscribe acknowledgement leaves subscriber unsubscribed. History `87951d0`. `solana/src/ws.ts` is protected under another finding. |
| AUD-072 | Closed | `pumpfun/test/reasons.test.ts`, `indexer/test/indexer.test.ts`: absent metadata reason and separate unclassified-vs-reverted count (two red → green). `baab948`, `71c6396`. No event emitted on missing metadata. |
| AUD-073 | **Open/document only F16** | `solana/test/units.test.ts`: passing exact string conversion/excess precision control; numeric semantics TODO. History `9a2680c`. Shared conversion may affect transaction paths; use exact decimal strings (e.g. one lamport is `"0.000000001"` SOL); scientific-notation numeric input remains unsupported, not silently rounded. |
| AUD-074 | Closed | `solana/test/units.test.ts`: zero-decimal display/parse round trip for both trim modes (red → green); `9a2680c`. |
| AUD-075 | Closed | `stream/test/backfill{,-progress,-run}.test.ts`: overlap/adjacency/order, nonredundant pending progress, one fetch per pending slot (three red → green); `ebafdd6`. |
| AUD-076 | Closed | `rpc/test/fetcher.test.ts` and `integration/test/finalized-history.test.ts`: lookup account ordering, already-expanded lists, invalid/absent metadata, mint diagnostic (three red → green plus an already-passing expanded-list control); `f4fa308`. |
| AUD-077 | Closed | `cli/test/lag.test.ts`: event count preserved round trip, old absence/invalid unknown (red → green); `9b6b40a`. |
| AUD-078 | Closed | `series/test/sampler.test.ts`: independent read/sink failures, unavailable read and successful acknowledgement (red → green); `761121c`. Points added only after synchronous sink acknowledgement. |
| AUD-079 | Closed | `series/test/series.test.ts`: valid explicit-zone ISO timestamps, impossible/ambiguous dates rejected and offset-equivalent timing (red → green); `6bfa53f`. |
| AUD-080 | Closed | `labels/test/store.test.ts`: handles see committed state and only unique records on replay (red → green); `3c7a64e`, recovery harden `f428ee2`, `ab87cfb`, schema harden `8298537`. |
| AUD-081 | Closed | `labels/test/store.test.ts`: ingestion and all/resolution snapshots independent of caller edits (red → green); `3c7a64e`. |
| AUD-082 | Closed | `eval/test/labelling.test.ts`: explicit UTC/offset time accepted, ambiguous and impossible dates rejected (red → green); `42b3e56`. |
| AUD-135 | Closed | `venues/test/decoder-validation.synthetic.test.ts`: Pyth requires complete representable price and confidence, typed unavailable errors (red → green); `d51a23d`. |
| AUD-136 | Closed | `venues/test/decoder-validation.synthetic.test.ts`: agreeing prices measure ratio one; CLI `venues-cmd.test.ts`: unavailable spread is not falsely labelled insufficient coverage (both red → green); `3019e5d`, `ba7e58f`. Positive/finite and identity guards (AUD-058/130) preserved. |
| AUD-137 | Closed | `venues/test/decoder-validation.synthetic.test.ts`: read-only inventory consistency and endpoints (red → green); `b6780b6`. Guard only; no curve maths changed. |
| AUD-138 | Closed | `solana/test/bytes.test.ts`: copied bytes/tails independent for Buffer and Uint8Array (red → green); `9a2680c`. Existing buffer subtype and decoder drift checks preserved. |
| AUD-139 | Closed | `solana/test/bytes.test.ts`: whole hex byte grammar and valid control (red → green); `9a2680c`. |
| AUD-140 | Closed | `stream/test/backfill{,-progress}.test.ts`: exact safe integer counts/progression, invalid range restore and bounded planning (two red → green); `1d95545`. |
| AUD-142 | Closed | `venues/test/decoder-validation.synthetic.test.ts`: ticker and both basis legs match requested identity (red → green); `99c2b7c`. |
| AUD-143 | Closed | `venues/test/decoder-validation.synthetic.test.ts`: blank contracts rejected/diagnosed and not candidates for resolution (red → green); `793ae80`. |
| AUD-144 | Closed | `venues/test/decoder-validation.synthetic.test.ts`: known zero vs absent/invalid and safe integral holder count (red → green); `d51a23d`. |
| AUD-145 | Closed | `series/test/series.test.ts`: extreme finite singleton/pair summaries, exact safe integer, ordinary rounding (red → green); `6bfa53f`. |
| AUD-148 | Closed | `eval/test/dataset.test.ts`: unclear review not part of fresh unlabelled backlog (red → green); `7c9675b`. |

## Contract notes / remaining limitations

- AUD-067 reconciles counts of byte-identical decoded log/CPI copies, retaining
  log order and appending unmatched occurrences in CPI order. Relative
  chronology between partial sources and program authenticity are **not**
  established by this reconciliation. The detailed transaction decoder remains
  log-based; the finding targets the two fallback parsers. No transaction
  authorization or migration logic was modified.
- The label store supports synchronous same-process handles with fresh disk
  reads; concurrent cross-process writers are not supported. A handle after an
  uncertain write keeps its last acknowledged view until recovery, preserving
  the earlier partial-write guarantees. This is not a multi-process lock.
- Zone-free/non-ISO series rows and labels are rejected, not assumed UTC.
  Legacy data must be corrected by someone with actual timezone evidence.
  Series summaries of invalid direct-call timestamps return null; gap detection
  rejects invalid direct-call timestamps with a range error.
- Backfill planning is eager and bounded to 100,000 batches; callers must page
  larger jobs. Existing progress deliberately replays partially covered
  batches rather than claiming full coverage.
- Distinct priced venues may agree exactly. A null spread with otherwise
  plausible coverage remains unknown (including incompatible or
  unrepresentable comparisons); the CLI has only pair-level coverage metadata
  and does not invent a precise reason.
- No runtime dependency, fixture capture, network test, signing, order/keeper
  operation, UI, or financial computation was added. New provider observations
  are ordinary offline synthetic inputs to injected fetch functions.

## Changed files

All paths below are relative to the repository root; source and test paths are
grouped by package.

- `README.md`
- `docs/architecture.md`
- `docs/audit/WAVE2-STATUS.md`
- `docs/claims.md`
- `docs/frontier-todos.md`
- `docs/handoff/wave2-17-audit-lows-decoders.md`
- `docs/package-index.md`
- `docs/research/bark-map.md`
- `docs/state-of-the-project.md`
- `packages/cli/src/lag.ts`
- `packages/cli/src/venues-cmd.ts`
- `packages/cli/test/holders.test.ts`
- `packages/cli/test/lag.test.ts`
- `packages/cli/test/venues-cmd.test.ts`
- `packages/eval/src/dataset.ts`
- `packages/eval/src/labelling.ts`
- `packages/eval/test/dataset.test.ts`
- `packages/eval/test/labelling.test.ts`
- `packages/indexer/src/indexer.ts`
- `packages/indexer/test/indexer.test.ts`
- `packages/integration/test/finalized-history.test.ts`
- `packages/labels/src/store.ts`
- `packages/labels/test/store.test.ts`
- `packages/pumpfun/src/decode-transaction.ts`
- `packages/pumpfun/src/parse.ts`
- `packages/pumpfun/test/parse.test.ts`
- `packages/pumpfun/test/reasons.test.ts`
- `packages/pumpfun/test/v3.test.ts`
- `packages/pumpfun/test/watch.test.ts`
- `packages/pumpswap/src/parse.ts`
- `packages/pumpswap/test/parse.test.ts`
- `packages/rpc/src/fetcher.ts`
- `packages/rpc/test/fetcher.test.ts`
- `packages/series/src/index.ts`
- `packages/series/test/sampler.test.ts`
- `packages/series/test/series.test.ts`
- `packages/solana/src/bytes.ts`
- `packages/solana/src/units.ts`
- `packages/solana/test/bytes.test.ts`
- `packages/solana/test/units.test.ts`
- `packages/solana/test/ws.test.ts`
- `packages/stream/src/backfill-progress.ts`
- `packages/stream/src/backfill.ts`
- `packages/stream/src/slot-ranges.ts`
- `packages/stream/test/backfill-progress.test.ts`
- `packages/stream/test/backfill-run.test.ts`
- `packages/stream/test/backfill.test.ts`
- `packages/venues/src/backpack.ts`
- `packages/venues/src/dexscreener-pairs.ts`
- `packages/venues/src/goplus.ts`
- `packages/venues/src/moonshot.ts`
- `packages/venues/src/pyth.ts`
- `packages/venues/test/decoder-validation.synthetic.test.ts`

## STOP notes and frontier links

STOP at the individual IDs **AUD-068, AUD-069, AUD-071** because their fixes
need files listed as money-moving in the full audit inventory, even though
these individual findings are labelled non-money. **AUD-070, AUD-073** are
also deferred to F16 under the audit's explicit document-only instruction and
the fee/instruction/amount boundary. The existing implementations are left
unchanged at these boundaries; no source stub is inserted where source edits
are prohibited. The TODO tests identify the required contract, not proof of
runtime safety. No unresolved failure after three retries and no unrelated
uncommitted work were observed; targeted builds were serialized between
our cooperating workers.

New F16 TODO markers (see [generated registry](../frontier-todos.md) and
[low audit status](../audit/WAVE2-STATUS.md)):

- [AUD-068](../../packages/pumpfun/test/watch.test.ts#L51)
- [AUD-069](../../packages/cli/test/holders.test.ts#L73)
- [AUD-070](../../packages/pumpfun/test/v3.test.ts#L100)
- [AUD-071](../../packages/solana/test/ws.test.ts#L126)
- [AUD-073](../../packages/solana/test/units.test.ts#L47)

F17 KEEP (prompt 14) remains unchanged; no edits to
`packages/runner/src/market.ts`. The audit inventory and runner's protected
path list were checked against all changed paths; no forbidden path changed.

## Verification

Prior baseline from the clean prompt 16 recorded run at this checkout:
1,975 registered / 1,927 passing / 48 TODO / 0 failed, 23 system tests,
18 E2E steps, 26 aggregate gates. The source declaration count at HEAD agrees
with this baseline (48 packages). The five deferrals are additive TODOs,
not skips or deletions of existing tests.

Targeted evidence:

- Series/labels/eval: 157 registered, 150 passed/7 failed before fixes,
  then all 157 passed. The timestamp regressions also passed independently
  with TZ=UTC and TZ=America/New_York.
- Pumpfun/PumpSwap/indexer/CLI: 298 registered / 294 pass / 4 TODO / 0 fail;
  all seven functional regressions red before fixing. CLI venue renderer
  regression separately failed before the adjustment, then passed.
- Solana: three new functional regressions red; then 42 registered / 40 pass /
  2 TODO / 0 fail. Stream: five red, then all 45 passed. RPC and one
  integration suite: 23 registered / 20 pass / 3 fail before patch,
  then all 23 passed. The already-expanded lookup-account control passed both
  times. Combined solana/stream/Pump decoder-drift run: 104 registered /
  102 pass / 2 TODO / 0 fail.
- Venues: six red, then 145 registered / 145 pass / 0 TODO / 0 fail.

Full final verification is recorded below.

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0** (Node v22.23.5, npm 10.9.9). All 26 aggregate gates passed,
including the regenerated counts and frontier TODO registry (133 markers,
up from 128). All tests ran offline; the E2E harness explicitly reported
dry run/offline. The runner can independently repeat the command.

| Suite | Before (prompt 16 recorded run) | After (executed) |
| --- | --- | --- |
| Workspace tests | 1,975 registered / 1,927 pass / 48 TODO / 0 fail | 2,014 registered / 1,961 pass / 53 TODO / 0 fail |
| System tests (included in workspace) | 23 registered / 23 pass / 0 TODO / 0 fail | 24 registered / 24 pass / 0 TODO / 0 fail |
| Offline E2E | 18/18 | 18/18 |
| Aggregate gates | 26/26 | 26/26 |

No cancelled or skipped tests. In total: 39 new declarations, comprising
34 passing tests (32 with failing assertions before the fix, one already
passing lookup list control and one safe amount control) and five required
F16 TODOs. `git diff --check` passed. No hosted CI, independent review or
production readiness is claimed. The prescribed per-ID STOP conditions
remain despite the green verification; the final runner status is STOP
for the F16 deferrals.

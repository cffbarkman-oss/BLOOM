# Wave 2 — prompt 25: indexer projection pipeline

Branch `build/wave2-2026-12`, starting at `d26cca0` with a clean worktree.
The runner owns the single commit and push; no Git writes performed.
This handoff records local implementation and verification, not independent
security review, provider qualification, or production readiness.

## Scope and frontier decisions

- The Q08 frontier constraint confines this work to the single-writer local
  synthetic reference store, not a production datastore or concurrent-writer
  contract. Q09 provider admission,
  completeness, identity, freshness and trust policy remain open.
- F4 is authoritative reconciliation, not projection. Observed synthetic
  migration links and finalized observation tracks do not finalize an
  operational lifecycle, settle balances or authorize an effect.
- The RPC adapter from prompt 24 intentionally supplies raw provider-shaped
  observations, not admitted project/mint bindings or complete history.
  `project-index --source rpc` is an explicit fail-closed frontier stub with
  a TODO test; it does not issue network requests, write checkpoints or
  relabel provider observations as synthetic data.
- `packages/cli/src/main.ts` is protected by the audit money-moving inventory.
  The separate read-only entrypoint routes the new commands, delegates all
  legacy commands unchanged and retains their existing harness coverage.
  No money-moving file, including F17 KEEP `packages/runner/src/market.ts`,
  was edited. No new external runtime dependencies, SDKs, real keys, secrets,
  transaction construction/signing, or network calls in tests.

## Steps completed

1. Added the source → decode → normalize → fold → discovery pipeline and
   an injected `PipelineStore`. `fixtureTradeFromIndexer` binds the existing
   indexer's trade envelopes to explicit synthetic project metadata, retaining
   decoder-reported amounts, price, side and optional quote mint/trader without
   computing economics. Raw account and trade-log observations use the
   existing Pump, PumpSwap, Meteora and Raydium decoder registry. The stream
   helpers supply canonical deduplication, ordering and slot gaps.
2. Added durable per-source/chain/program checkpoints and examined windows.
   Event and quarantine records are persisted before checkpoint advancement;
   the local file store uses checksummed V8 snapshots (lossless bigint), a
   synchronized temporary file, atomic replacement and directory sync.
   Restart reuses durable records, including the pre-checkpoint suffix, and
   admits late identities below a checkpoint. Checkpoints do not jump over
   disjoint unexamined source windows. They report synthetic finalized-track
   progress, not a proof of complete chain history. Conflicting finalized
   duplicates, invalid outer identity or corrupt persisted state fail closed.
3. Each identified project, even one with only rejected observations, has
   typed `@bark/evidence` coverage: requested scan ranges, observed ranges,
   unknown gaps, failure counts by reason, truncated holder snapshot count,
   and unknown/disabled program counts. No total history or confidence is
   fabricated. Discovery and coverage remain separate read-only views.
4. Quarantine retains the raw synthetic event, slot and a bounded reason code;
   deterministic payload, account, trade and holder decoding failures do not
   block later events. Quarantine writes are subject to the same durability
   invariant as decoded inputs.
5. Added `project-index --source fixtures|rpc --from <slot> --to <slot>
   --data-dir <dir>` and `project-status <projectId>` via the isolated CLI
   entry. Status does not write or create an absent store; quantities are
   serialized as decimal strings. Updated command catalog, usage/flag/JSON
   shape gates and CLI harness. The RPC branch is fail-closed as described
   above; `lifecycleFinality` remains null.
6. Added `config/programs.json` (known program id, venue, decoder, enabled).
   Unknown programs are recorded and counted without decoding. Durable state
   is bound to the validated registry; a changed registry requires a separate
   data directory instead of silently reinterpreting history.
7. Added offline synthetic tests for Pump curve → PumpSwap and DBC → DAMM v2
   linkage, both commitment tracks, per-source checkpoints, duplicate and
   out-of-order delivery, late observations, unexamined windows, decode
   quarantine, unknown/disabled programs, invalid replacements/registry,
   corruption, crash before event save and crash between event save and
   checkpoint save (including a real file-store reopen). Existing tests were
   not deleted, skipped, weakened or given changed expectations.
8. Added a system test using the actual Pump decoder and `indexTransactions`
   output via the new adapter, reopening the durable store and checking
   project history, discovery and coverage after replay. Added an offline
   E2E step invoking both CLI commands in fresh processes, for both routes,
   checking replay equality and coverage; extended the golden step list.

## Audit dispositions

Read `docs/audit/FIX-STATUS.md`, the money-moving inventory and the relevant
audit commit history before implementation. No audit ID is newly closed.

| ID | Disposition | Reason |
| --- | --- | --- |
| AUD-002 | Previously fixed (`6dcc2fe`) | New pipeline pins event/quarantine durability before checkpoint publication, with simulated interruption and actual file-store reopen. Existing backfill implementation untouched. |
| AUD-150 | Previously fixed (`772e090`) | New pipeline quarantines deterministic decode failures without preventing later observations. Existing scheduler unchanged. |
| AUD-003 / AUD-004 | Previously fixed (`f428ee2` / `ab87cfb`) | New store acknowledges only synchronized atomic replacement; rejects corrupt snapshots and leaves the prior snapshot intact on invalid replacement. Legacy append stores unchanged. |
| AUD-017 / AUD-020 / AUD-063 | Previously fixed (`fa5cf66` / `375d099` / `0f4b216`) | Reuse stream occurrence identity/ordering and pin pipeline duplicate/reopen behavior. |
| AUD-016 | Previously fixed; F17 KEEP remains for frontier review (`571d010`) | Protected keeper-facing market adapter not edited. |

Open limits: [F4 reconciliation](../frontier/reconciliation.md),
[F15 pause decoder](../frontier/README.md#f15-small-boundary-items),
[Q08/Q09 frontier decisions](../frontier/README.md), and the
[generated frontier TODO registry](../frontier-todos.md).
New F4 sites: [pipeline finality field](../../packages/projection/src/pipeline.ts#L292)
and [TODO test](../../packages/projection/test/pipeline.synthetic.test.ts#L253);
[RPC CLI admission stub](../../packages/cli/src/project-cmd.ts#L97) and
[TODO test](../../packages/cli/test/project-cmd.synthetic.test.ts#L131).

## Files changed

- `packages/projection/src/pipeline.ts`, `pipeline-store.ts`,
  `indexer-adapter.ts` (new); `src/source.ts`, `src/index.ts`, package manifest
  and TypeScript references.
- `packages/projection/test/pipeline.synthetic.test.ts`,
  `pipeline-store.test.ts`, `fixtures/pipeline-replay.synthetic.json` (new).
- `config/programs.json` (new).
- `packages/cli/src/entry.ts`, `src/project-cmd.ts`,
  `test/project-cmd.synthetic.test.ts` (new); CLI manifest and TypeScript
  references, root `package.json` recon entry, `package-lock.json`.
- `packages/integration/test/project-index.synthetic.test.ts` (new).
- `docs/commands.json`, `docs/commands.md`, `scripts/commands-doc.mjs`,
  `scripts/cli-check.mjs`, `docs/projection.md`.
- `scripts/e2e.mjs`, `docs/e2e-golden.json`.
- Generated counts and indexes: `README.md`, `docs/architecture.md`,
  `docs/package-index.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md`, `docs/frontier-todos.md`; this handoff.

## Verification and counts

Baseline: [prompt 24's verified handoff](wave2-24-rpc-event-source-adapter.md).

| Suite | Before | After |
| --- | --- | --- |
| Workspace | 2,239 registered / 2,166 pass / 73 TODO / 0 fail | 2,263 registered / 2,188 pass / 75 TODO / 0 fail |
| System (included in workspace) | 37 registered / 37 pass / 0 TODO / 0 fail | 38 registered / 38 pass / 0 TODO / 0 fail |
| E2E offline | 18/18 | 19/19 |
| Aggregate offline gates | 27/27 | 27/27 |

Added 24 test declarations (22 passing, two frontier TODOs); no skipped
or cancelled tests. Regenerated counts, the package index and the frontier
registry (161 markers) with the repository generators. Regenerated the lock
file using offline package-lock-only install; only workspace edges and the
CLI binary path changed. Two intermediate coordinated builds identified
test union narrowing and indexer decoder version type errors; corrected
both, with no repeated third failure. The affected emitted projection suite
passed (92 registered, 91 pass, one TODO, zero fail), including the durable
file-store interruption test. The final exact runner verification command
exited **0**:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

## STOP notes

None. Initial worktree was clean; all concurrent edits were coordinated
within this prompt. No unrelated uncommitted work or protected-file change.
Verified the changed-path set against the money-moving inventory and ran
`git diff --check`. No Git writes performed. The runner owns the commit/push.

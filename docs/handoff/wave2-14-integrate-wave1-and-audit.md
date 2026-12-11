# Wave 2 prompt 14 — integrate wave 1 and audit

## Branch and scope

- Runner prepared `build/wave2-2026-12` from harden head `af78eb5` (wave 1 head
  `cedb560`), and began the no-commit merge of audit head `8629a27`.
  No Git writes were made by this session; the runner will stage and make the
  merge commit. The frontier-design branch was **not merged**.
- The runner deliberately stopped the harden loop after prompt 05 and waived
  the prompt 13 completion prerequisite. Finished hardening: [00 hygiene and
  fixes](00-hygiene-and-fixes.md) (`08830e9`), [01 project/persistence](01-project-domain-and-persistence.md)
  (`1eda02c`), [02 curve contracts/config/test harness](02-curve-types-config-and-test-harness.md)
  (`bf2700c`), [03 quote/disclosure](03-quote-and-disclosure-types.md)
  (`31ad970`), [04 lifecycle](04-lifecycle-types-and-transition-table.md)
  (`04e1b29`), [05 projection/discovery](05-projection-and-discovery.md)
  (`af78eb5`). Wave 1 scaffolds 06–13 exist but their separate harden passes
  did not run: ledger/claims, API, community, support, intelligence evidence,
  marketplace, paper account, and harness/seed. Wave 2 takes over deepening.
- Read the frontier index by Git show; its unknown/unavailable, fail-closed,
  review and no-money-moving constraints remain in force. No Q closures,
  production approval, UI, transaction creation/signing/submission, keys or
  live provider qualifications were added.

## Steps completed and changes

1. Runner performed the branch and merge steps. Session resolved the prepared
   conflicts by editing the worktree only.
2. `package.json`: union of both package lists (audit list is a subset);
   retained the 47-workspace build/clean/test scripts and root
   `tsc -b --pretty false` typecheck. `packages/integration/package.json`:
   union of dev dependencies, including audit's `@bark/rpc`.
   `package-lock.json`: restored our side then ran
   `npm install --package-lock-only --ignore-scripts` successfully, preserving
   the workspace links and adding no external dependency.
3. `packages/server/src/server.ts`: merged AUD-026 route/caller quotas and
   process ceiling, AUD-028 registered-template/unmatched metrics with wave 1
   market and launchpad adapters. The shared window implementation lives in
   `packages/server/src/rate-limit.ts` and is passed to both
   `packages/server/src/routes/{launchpad,market}/http.ts`; existing adapter
   auth/response modes and fail-closed effects remain. One synthetic fake-clock
   test in `packages/server/test/server.test.ts` checks the common response
   quota and reset contract across all three route families. The single
   changed expectation in `packages/server/test/launchpad-mode.test.ts` is
   health remaining **119 → 599** (AUD-026's declared health quota is 600
   rather than the old shared 120; exact quota isolation assertion retained).
4. `packages/pumpfun/src/events.ts`: AUD-128/pinned published IDL commit
   `e2b66e4fce2fc130955912315167dc41e56956ad` ends at `creator_fee`; its
   Borsh field table sums to 217 body bytes excluding the discriminator, not
   161. The later fixture-backed extension adds 154 bytes minimum with empty
   strings/vector; extended minimum 371, 374 for buy and 375 for sell without
   shareholders. Both byte tables are in code; the older pin cannot itself
   establish the later extension. Retain the audit fee-field offsets and
   wave-1 optional quote_transfer_fee/block0_fee handling and independent
   trailing bytes. No existing pumpfun fixture or expectation was changed.
   Targeted compiled pumpfun suite passed: 100 registered / 99 pass / 1 TODO /
   0 fail. Exact historical length cannot by itself disambiguate a truncation
   of a newer layout; no new inference of settlement or safety.
   Initial merged build also exposed two additive audit type contracts:
   `packages/evidence/test/fixtures/market-intel.synthetic.ts` explicitly
   declares zero malformed rows for its intentionally well-formed four-row
   synthetic observation (AUD-065), and `packages/paper/src/performance.ts`
   passes through the PnL reader's `orderUnknown` flag (AUD-053) without
   altering its calculation or inventing chain position metadata.
   `packages/paper/test/performance.test.ts` adds `orderUnknown: true` to
   the exact expected equal-time position object because the audit's reader
   flags missing chain-order evidence; all other assertions remain intact.
   Targeted evidence (36/36), paper (25 pass / 4 TODO of 29), and server
   (95 pass / 3 TODO of 98) compiled suites all passed.
   Projection's pre-audit fixtures used legacy event IDs and one incorrect
   v1 length constant. In `packages/projection/test/accounts.synthetic.test.ts`,
   retain the exact original invalid 161-byte body and assert the corrected
   decoder's explicit unknown-layout error instead of buffer underflow.
   `packages/projection/test/fixtures/replay.synthetic.ts` now builds qualified
   IDs after overrides (AUD-017/AUD-129); `projection.test.ts` and
   `source.test.ts` use those exact fixture IDs, retaining all payload and
   provenance assertions. Mixed legacy/canonical ID replay still normalizes
   and deduplicates to the same qualified identity. The replay-order
   expectation in `source.test.ts` now uses signature before per-transaction
   event ordinal when transaction positions are unknown (AUD-016):
   deterministic fallback, not chain chronology. Payload-kind mismatch
   fixtures keep their ID consistent so they still reach the payload guard.
   No projection implementation code changed. Compiled projection suite
   passed all 59 tests.
5. Documentation conflicts resolved: README, architecture, package index,
   research bark-map and project state retained wave-1 content and refreshed
   generated package/dependency/test counts. Regenerated claims and routes
   docs; recorded explicit no-CLI counterparts for the 17 scaffold routes in
   `docs/surfaces.json`. Restricted URL exceptions for actual cited hosts
   and reserved offline placeholder; replaced the vague community example
   host with the reserved placeholder. No gate was weakened.
6. Final gate results below; frontier branch deliberately left separate.

## F17: kept, for frontier review

Per runner KEEP decision, audit commit `571d010` (AUD-016) is retained:
`packages/runner/src/market.ts` sorts with `compareEvents`. The file is
byte-for-byte the audit side and was not edited during this session. Its
keeper-facing ordering semantics are a scope exception from the prior audit,
not new authority for trading; required frontier review is flagged in
[FIX-STATUS](../audit/FIX-STATUS.md). AUD-047 remains document-only. No change
to the keeper, execution, txbuilder or wallet code.

## Audit disposition

The complete finding inventory is [findings.json](../audit/findings.json);
the inherited runner per-ID fix commit mapping is [FIX-STATUS](../audit/FIX-STATUS.md).
See [review r3](../audit/2026-12-FIX-REVIEW.md#review-r3) for per-ID residual
reasons and [round 4](../audit/2026-12-AUDIT.md#addendum-round-4) for newly
documented findings. No additional broad remediation is attempted in this
integration prompt. "Fixed" denotes the named local behavior and existing
regression, not end-to-end approval. The grouped inventory below accounts for
all 187 findings, without changing the original audit evidence/status data.

- **Named finding fixed; review OK (limited to the reviewed behavior) (25):** AUD-002, AUD-003, AUD-004, AUD-011, AUD-012, AUD-014, AUD-017, AUD-018, AUD-019, AUD-025, AUD-027, AUD-028, AUD-032, AUD-033, AUD-036, AUD-037, AUD-039, AUD-056, AUD-057, AUD-058, AUD-060, AUD-061, AUD-062, AUD-128, AUD-133.
- **Local fix retained; review concerns remain open (see r3 per-ID follow-up) (32):** AUD-001, AUD-005, AUD-010, AUD-013, AUD-015, AUD-020, AUD-022, AUD-023, AUD-024, AUD-026, AUD-030, AUD-031, AUD-034, AUD-035, AUD-038, AUD-051, AUD-053, AUD-054, AUD-055, AUD-059, AUD-063, AUD-064, AUD-065, AUD-066, AUD-129, AUD-130, AUD-131, AUD-132, AUD-134, AUD-150, AUD-153, AUD-154.
- **Pending F17 review (retained audit fix) (1):** AUD-016.
- **Open — audit fix retained locally, system-level review verdict wrong (1):** AUD-021.
- **Open — medium, document-only money-moving boundary (19):** AUD-006, AUD-007, AUD-008, AUD-009, AUD-029, AUD-040, AUD-041, AUD-042, AUD-043, AUD-044, AUD-045, AUD-046, AUD-047, AUD-048, AUD-049, AUD-050, AUD-052, AUD-151, AUD-152.
- **Open — medium findings from round 4, no fix in merged branch (6):** AUD-169, AUD-170, AUD-171, AUD-172, AUD-173, AUD-174.
- **Open — low, not addressed by runner priority or merge scope (79):** AUD-067, AUD-068, AUD-069, AUD-070, AUD-071, AUD-072, AUD-073, AUD-074, AUD-075, AUD-076, AUD-077, AUD-078, AUD-079, AUD-080, AUD-081, AUD-082, AUD-083, AUD-084, AUD-085, AUD-088, AUD-089, AUD-090, AUD-091, AUD-092, AUD-093, AUD-094, AUD-095, AUD-096, AUD-097, AUD-098, AUD-107, AUD-108, AUD-109, AUD-112, AUD-113, AUD-115, AUD-116, AUD-117, AUD-118, AUD-119, AUD-120, AUD-121, AUD-122, AUD-123, AUD-124, AUD-125, AUD-135, AUD-136, AUD-137, AUD-138, AUD-139, AUD-140, AUD-141, AUD-142, AUD-143, AUD-144, AUD-145, AUD-146, AUD-147, AUD-148, AUD-155, AUD-156, AUD-161, AUD-162, AUD-163, AUD-164, AUD-165, AUD-166, AUD-167, AUD-175, AUD-176, AUD-177, AUD-178, AUD-179, AUD-180, AUD-181, AUD-182, AUD-185, AUD-186.
- **Open — low, money-moving document-only boundary (21):** AUD-086, AUD-087, AUD-099, AUD-100, AUD-101, AUD-102, AUD-103, AUD-104, AUD-105, AUD-106, AUD-110, AUD-111, AUD-114, AUD-149, AUD-157, AUD-158, AUD-159, AUD-160, AUD-168, AUD-183, AUD-184.
- **Open — info, not addressed by runner priority or merge scope (2):** AUD-127, AUD-187.
- **Open — info, money-moving document-only boundary (1):** AUD-126.

Review r3 specifically retains cross-consumer denomination/evidence coverage,
durable history and validated identity/recoverable gaps, reproducible historical
calibration, and operational lock lifetime as follow-ups. No new financial
computation or keeper change is authorized by those follow-ups.

## Open frontier TODOs

Existing fail-closed contracts and their pending tests remain. See also the
[wave-1 frontier summary in the harness handoff](13-harness-and-seed.md).
Relevant existing source stubs and test links:

- F1/F2 (curve/provider fill): [engine](../../packages/curve/src/engine.ts),
  [tests](../../packages/curve/test/types.test.ts).
- F3 (waterfall/consent): [stubs](../../packages/quote/src/stubs.ts),
  [tests](../../packages/quote/test/stubs.test.ts).
- F4/F6–F10 (lifecycle guards, reconciliation, provider): [guards](../../packages/lifecycle/src/guards.ts),
  [reconciliation](../../packages/lifecycle/src/reconciliation.ts),
  [provider](../../packages/lifecycle/src/provider.ts),
  [table tests](../../packages/lifecycle/test/table.test.ts),
  [provider tests](../../packages/lifecycle/test/provider.test.ts).
- F5/F10 (claims, amounts, ledger): [stubs](../../packages/ledger/src/stubs.ts),
  [tests](../../packages/ledger/test/stubs.test.ts).
- F3/F4/F9/F10 (financial HTTP effects): [frontier handler](../../packages/server/src/routes/launchpad/frontier.ts),
  [API handoff](07-api-scaffolding.md).
- F11 (Block 0 fee quote): [existing TODO](../../packages/pumpfun/src/curve.ts),
  [tests](../../packages/pumpfun/test/curve.test.ts).
- F15 (pause-state decode, paper fills/calibration, support payment role separation):
  [projection](../../packages/projection/src/accounts.ts), [Bags decoder](../../packages/bags/src/index.ts),
  [layout tests](../../packages/bags/test/idl-offsets.test.ts),
  [paper simulator](../../packages/paper/src/simulator.ts),
  [paper analytics](../../packages/paper/src/performance.ts),
  [simulator tests](../../packages/paper/test/simulator.test.ts),
  [performance tests](../../packages/paper/test/performance.test.ts),
  [support payments](../../packages/support/src/payments.ts),
  [payment tests](../../packages/support/test/payments.test.ts).
- Remaining F2–F10/F12/F13/F15 scenario expectations:
  [harness tests](../../packages/harness/test/scenarios.test.ts) and
  [scenarios](../../packages/harness/scenarios/).

## Verification

Before merge (recorded by the branch handoffs/review, not rerun in this
worktree): harden base 1,689 registered / 1,643 pass / 46 TODO / 0 failures,
21 system tests; audit review r3 1,348 registered / 1,348 pass / 0 TODO /
0 failures, 22 system tests. The audit head after r3 adds round 4 findings,
not code fixes. Both branch aggregate checks had known stale-document issues.
System tests are already included in the all-packages test totals.

| Suite | Before: harden (recorded) | Before: audit (recorded) | After: merged (executed) |
| --- | --- | --- | --- |
| All workspace tests | 1,689 registered / 1,643 pass / 46 TODO / 0 fail | 1,348 registered / 1,348 pass / 0 TODO / 0 fail | 1,967 registered / 1,921 pass / 46 TODO / 0 fail |
| System tests | 21 registered / 21 pass / 0 TODO / 0 fail | 22 registered / 22 pass / 0 TODO / 0 fail | 23 registered / 23 pass / 0 TODO / 0 fail |
| Offline E2E | 18/18 wave-1 steps | not separately reported in review r3 | 18/18 |

One registration added by this session (server shared quota regression); the
other increases come from incorporating the audit branch. No test removed,
skipped, or weakened; the contract expectation changes are recorded above.
No cancelled or skipped tests in the merged run.

The first combined build stopped on the two additive audit type contracts
described above; the next combined run reached tests and identified 26
projection compatibility failures, corrected without implementation changes to
projection. Targeted suites and the system/E2E runs were then green.

Final required command, executed in full on the merged tree with Node v22.23.5
and npm 10.9.9:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0. All 24 aggregate gates passed**, including the selftest, map,
offline calibration, both test suites, E2E dry run/golden, CLI and serve
checks, docs and offline source checks, URL inventory, validator gate
(no on-chain send) and verification indices. All conflicts are resolved
in the worktree, with zero conflict markers. Git still reports unmerged
index entries because staging is intentionally reserved for the runner.

## Session file inventory

These are the files edited or added by the session beyond the runner's
prepared audit merge (which imported the audit branch's complete tracked
diff and review records):

- `README.md`
- `docs/architecture.md`
- `docs/audit/FIX-STATUS.md`
- `docs/claims.md`
- `docs/community.md`
- `docs/handoff/wave2-14-integrate-wave1-and-audit.md`
- `docs/package-index.md`
- `docs/research/bark-map.md`
- `docs/routes.md`
- `docs/state-of-the-project.md`
- `docs/surfaces.json`
- `docs/url-allowlist.json`
- `package-lock.json`
- `package.json`
- `packages/evidence/test/fixtures/market-intel.synthetic.ts`
- `packages/integration/package.json`
- `packages/paper/src/performance.ts`
- `packages/paper/test/performance.test.ts`
- `packages/projection/test/accounts.synthetic.test.ts`
- `packages/projection/test/fixtures/replay.synthetic.ts`
- `packages/projection/test/projection.test.ts`
- `packages/projection/test/source.test.ts`
- `packages/pumpfun/src/events.ts`
- `packages/server/src/rate-limit.ts`
- `packages/server/src/routes/launchpad/http.ts`
- `packages/server/src/routes/market/http.ts`
- `packages/server/src/server.ts`
- `packages/server/test/launchpad-mode.test.ts`
- `packages/server/test/server.test.ts`

Read-only Git comparisons confirmed no session edit to any path marked
moneyMoving in findings.json or any explicitly prohibited package/file,
and byte equality of runner market.ts to audit head. The external
development dependency set is identical to the harden base.

## STOP and readiness

No STOP condition remains. The initial compile and test compatibility
failures were corrected and the final full command passed. This reaches
**code written / tests passing**, not independent implementation review
or production readiness. Preserve all frontier TODOs, the F17 flag and
the open audit follow-ups for subsequent prompts and qualified review.


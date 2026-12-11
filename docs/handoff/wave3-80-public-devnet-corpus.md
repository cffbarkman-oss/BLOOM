# Wave 3 — 80: Public devnet transaction corpus

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`; starting
commit `612c1bd` (prompt 79), clean at entry. Runner commit reference:
`Prompt: wave3-80`. The runner owns the commit and push. No Git writes
were attempted.

## Steps completed

1. **Discover and capture:** [discover-tx.mjs](../../scripts/discover-tx.mjs)
   implements the opt-in devnet-only public program-address scan. Bounded
   finalized `getSignaturesForAddress` pages, exclusive `--before`
   pagination, sequential 500 ms delays across both listing and capture
   RPCs, explicit limits, validated cursors, no automatic retries, and
   resume via existing validated observations or the last processed
   public-signature cursor. Uses the prompt-58
   [capture](../../scripts/capture-tx.mjs) dual-view observation pathway.
   Only unauthenticated HTTPS host roots, with the existing opt-in and
   no redirects, credentials, keys, sends or fallback endpoint. Capture
   retains target-program eight-byte discriminator witnesses and explicit
   succeeded/failed/unknown transaction status separately from the unchanged v2 fixture/API.
2. **Pins and provenance:** [candidate catalog](../../scripts/devnet-programs.mjs)
   covers DBC, DAMM v2, LaunchLab and CPMM. Source IDs, full IDL digests,
   exact releases and MIT notices are in the [corpus guide](../recorded-corpus.md).
   The prompt's F6-METEORA-IDL-DIFF file is not on this branch; the same
   candidate identities are in F6 §§3.1–3.2. Checked the pinned Meteora
   archives and independently recovered Raydium release JSONs offline
   from available artifacts; no full SDK/IDL or excluded program source
   was added. These are interface facts, not deployment qualification.
3. **Classification:** program-specific exact eight-byte discriminator
   matches, including top-level and inner instruction coordinates, with
   failure status checked independently of the action. Unknown direction
   (DBC/DAMM v2/CPMM swaps), missing status/prefixes, conflicting action
   witnesses and address-only appearances are not invented as fills.
   LaunchLab has explicit buy/sell instructions. Candidate migration
   labels distinguish DBC/DAMM v2 and LaunchLab/CPMM paths from legacy
   migrations; pool creation is not migration proof. No semantic/economic
   decoding or calculations.
4. **Corpus and gate:** per-candidate directories at
   `fixtures/recorded/devnet/<program-id>/`, validated v2 records inside
   [closed v1 wrappers](../fixtures/recorded-corpus-record.v1.schema.json),
   deterministic signature-hash filenames, exclusive record publication,
   and [closed v1 manifest](../fixtures/recorded-corpus-manifest.v1.schema.json)
   with counts, slot range, latest capture time and member digests.
   [Offline gate](../../scripts/check-recorded-fixtures.mjs) checks
   nested corpus and legacy v2 paths, schemas, typed public identities,
   secret-like observations, exact witnesses, class recomputation,
   canonical digests and exact manifest consistency. Resume can rebuild
   a missing manifest or add validated records to its intact prior
   subset; it refuses altered/deleted retained members. It is not an
   authenticity or secret-absence certificate. Existing global secret
   scan remains unchanged. No recorded stubs are committed.
5. **Corpus: not captured.** No RPC URL or capture opt-in is present in
   the runner environment. Did not contact an RPC, request funds, or
   invent a recorded sample. The [capture count table](../recorded-corpus.md#capture-count-versus-f2-thresholds)
   reports unavailable counts for all four candidates, compared with
   the F2 §5a thresholds of ≥100 distinct executed successful final fills,
   ≥20 successful migrations and ≥30 negative/refusal/partial-failure
   cases per selected configuration family. Third-party discriminator
   witnesses would not establish the required matched, Bark-controlled
   scenarios, exact amount parity or deployment evidence.

## Files changed

- `scripts/discover-tx.mjs`, `scripts/capture-tx.mjs`,
  `scripts/devnet-programs.mjs`, `scripts/recorded-corpus.mjs`,
  `scripts/check-recorded-fixtures.mjs`.
- `scripts/discover-tx.synthetic.test.mjs`,
  `scripts/devnet-programs.synthetic.test.mjs`,
  `scripts/recorded-corpus.synthetic.test.mjs`, `scripts/check-all.mjs`.
- `docs/fixtures/recorded-corpus-record.v1.schema.json`,
  `docs/fixtures/recorded-corpus-manifest.v1.schema.json`,
  `docs/recorded-corpus.md`, `docs/recorded-fixtures.md`, `docs/env.md`,
  `docs/privacy-data-map.md` (reviewed discovery/capture local storage
  footprint under existing stream/cli-cache groups; read-only checker
  is nonstore; Q05 dispositions unchanged).
- `docs/verification.json`, generated `docs/verification.md`,
  generated `docs/review/attack-surface.md`, `docs/frontier-todos.md`,
  `docs/handoff/INDEX.md`, this handoff.

No existing test changed, weakened, skipped or deleted. Synthetic RPC
tests use disposable directories and invented signature/transaction
observations; no network. No package runtime, protected path/region,
dependency, signing, or money-moving code changed. F17 remains kept.
Agents prepared drafts/tested in isolated temporary paths, with only
the primary agent integrating files in the worktree.

## Audit disposition and STOP notes

No audit ID was assigned or remediated, so **zero new closures** and no
new F16 deferrals. All prior dispositions (including AUD-016/F17)
remain unchanged from `612c1bd` and the [audit status](../audit/OPEN.md).
The prior prompt-53 historical original-source STOP is retained; only
the pinned metadata facts needed here were recovered and checked.
**No STOP condition** encountered: the prompt explicitly permits the
offline tooling-only result without an RPC URL. No key, send, or
authenticated paid endpoint is needed for the implemented operation.
Actual public capture and qualified frontier evidence remain unavailable.

Open frontier boundaries:
- [F2 §5a](../frontier/curve-engine-and-final-fill.md#5a-test-specification):
  [discovery threshold TODO](../../scripts/discover-tx.synthetic.test.mjs)
  and prompt-58 historical-account/independent integer evidence TODOs;
  no classified record proves a final-fill or distinct configuration
  case. Missing observations are unavailable, not zero or safe.
- [F6 §5a](../frontier/meteora-raydium-transactions.md#5a-test-specification):
  [discovery deployment/native parity TODO](../../scripts/discover-tx.synthetic.test.mjs).
  Source interface pins, declared devnet and requested finalized
  commitment do not establish actual deployed program, genesis,
  authorized execution, economic effects or qualified parity.
- [Frontier TODO registry](../frontier-todos.md): 286 markers, two new
  script TODOs. Existing Q01, F13 independent review and F17 review
  remain open. Code written and tests passing are not independent
  review or production readiness.

## Verification

Baseline from [prompt 79](wave3-79-wave3-consolidation.md). Script
selftests are separate from compiled workspace and system counts.
System tests are included in workspace runtime totals.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,686 / 3,551 / 135 / 0 | 3,686 / 3,551 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Recorded fixture/discovery script selftests | 23 / 21 / 2 / 0 | 47 / 43 / 4 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 54/54 | 54/54 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0** (417 s wall time, Node v22.23.5,
npm 10.9.9). Install, build, typecheck, all workspace/system tests,
all 19 offline E2E steps and all 54 aggregate gates passed, including
both recorded-fixture gates, the protected-region and frontier-boundary
checks, the secret/licence scans, audit-regressions and OpenAPI.
No skipped or cancelled runtime tests. Focused offline script tests
reported 47 registered, 43 pass, 4 TODO, 0 fail.

The first full command exited 1 during the workspace tests (3,686
registered, 3,550 pass, 135 TODO, 1 fail): the unchanged projection
test `RPC retry backoff is bounded and the rate limit applies to every
request, including retries` in
`packages/projection/test/rpc-source.synthetic.test.ts` failed its
wall-time lower-bound assertion. Its isolated rerun passed; the second
exact full command passed, including the aggregate's repeated workspace
test suite. This intermittent timing failure remains a test-stability
follow-up, not a change to its expectation or a new audit closure.
No unrelated projection code or existing test was modified. Final
`git diff --check` passed. The runner independently re-verifies.

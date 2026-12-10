# Wave 3 — 79: Consolidation and review handoff

Date: 2026-12-05

Branch `build/wave3-2026-12`, starting at `1957b62` (prompt 78);
clean at entry. Wave-2 baseline: `fc16b41`. The runner owns the single
commit (`Prompt: wave3-79`) and push. No Git writes, branch switches,
fetches, or PR creation. The runner's existing `origin/main` ref is
the comparison baseline.

## Steps completed

1. Regenerated audit status and [OPEN](../audit/OPEN.md) using
   `node scripts/audit-status.mjs --write`; regenerated the
   [frontier TODO registry](../frontier-todos.md) with
   `node scripts/frontier-todos.mjs --write`. Regenerated checked
   counts and project inventory with `node scripts/counts.mjs --write`,
   `node scripts/project-docs.mjs --write` and `node scripts/index.mjs`.
   All outputs are byte-identical to the input commit; corresponding
   checks passed. The [regression map](../audit/regressions.json) has no
   write-mode generator: it is a curated evidence registry, validated
   by `scripts/audit-regressions.mjs`. Preserved its existing entries
   rather than inventing a mapping or changing expectations.
   It covers 143 fixed/partial IDs, 580 mapped entries (558 distinct
   references), in 135 compiled test files.
2. [WAVE3-STATUS](WAVE3-STATUS.md) accounts for every prompt 39–78:
   33 done, 1 partial, 6 historical STOP, 0 not run. All 40 runner
   commits are recorded with their test deltas and open items.
3. Clean-source verification: see verification record below.
4. [WAVE3-REVIEW-CHECKLIST](WAVE3-REVIEW-CHECKLIST.md) inventories
   wave-3 changes and review questions, including protection, routes,
   environment variables and data stores.
5. No PR opened. Review readiness is separate from production readiness.

The generated handoff index requires strict numbered filenames.
Extended the existing explicit companion handling to accept these two
named consolidation reports only when linked from this handoff; they
do not get invented prompt rows or counts. Added a separate script
selftest for linked companions, orphan/unlinked reports and unknown
filenames; existing tests unchanged. Regenerated the checked
[review surface](../review/attack-surface.md) and the
[handoff index](INDEX.md).

## Files changed

- This handoff, `docs/handoff/WAVE3-STATUS.md`,
  `docs/handoff/WAVE3-REVIEW-CHECKLIST.md`, generated `docs/handoff/INDEX.md`.
- `scripts/handoff-index.mjs` and `scripts/handoff-index.test.mjs`;
  generated `docs/review/attack-surface.md` (documentation filenames only).

No runtime/package source, protected path, protected region or audit
approval registry changed. No dependency, fixture, network behavior,
money path or owner decision changed.

## Audit disposition

No finding is assigned to be fixed by this consolidation; **zero new
closures**. The 187 findings remain 134 fixed (local disposition), 9
partial, 23 open, 20 document-only, 1 frontier-required, 0 conflict.
The individual fixed IDs, provenance and source rows are retained in
[findings.json](../audit/findings.json), [FIX-STATUS](../audit/FIX-STATUS.md)
and [WAVE2-STATUS](../audit/WAVE2-STATUS.md); their regression evidence is
in the curated [map](../audit/regressions.json). The following is the
complete inherited unresolved set, not a new finding or STOP in this
documentation task. The generated [OPEN](../audit/OPEN.md) is canonical
for per-ID status, source-row links and detailed recorded reason. A dash
means no remediation commit is recorded, not that work is complete.

| Audit ID | Status | Recorded commit | Remaining disposition |
| --- | --- | --- | --- |
| AUD-006 | Document-only | — | F16: money-moving area, documented only. |
| AUD-007 | Document-only | — | F16: money-moving area, documented only. |
| AUD-008 | Document-only | — | F16: money-moving area, documented only. |
| AUD-009 | Document-only | — | F16: money-moving area, documented only. |
| AUD-016 | Frontier | d008e1b | F16/F17: KEEP decision; protected market adapter pending frontier review (571d010 retained). |
| AUD-021 | Partial | 4b7deaf | F16: denomination grouping and legacy read-path qualification pending. |
| AUD-029 | Document-only | — | F16: money-moving area, documented only. |
| AUD-033 | Partial | 4b7deaf | F16: protected quote adapter remains open. |
| AUD-040 | Document-only | — | F16: money-moving area, documented only. |
| AUD-041 | Document-only | — | F16: money-moving area, documented only. |
| AUD-042 | Document-only | — | F16: money-moving area, documented only. |
| AUD-043 | Document-only | — | F16: money-moving area, documented only. |
| AUD-044 | Document-only | — | F16: money-moving area, documented only. |
| AUD-045 | Document-only | — | F16: money-moving area, documented only. |
| AUD-046 | Document-only | — | F16: money-moving area, documented only. |
| AUD-047 | Document-only | — | F16: money-moving area, documented only. |
| AUD-048 | Document-only | — | F16: money-moving area, documented only. |
| AUD-049 | Document-only | — | F16: money-moving area, documented only. |
| AUD-050 | Document-only | — | F16: money-moving area, documented only. |
| AUD-052 | Document-only | — | F16: money-moving area, documented only. |
| AUD-053 | Partial | 4b7deaf | F16: denomination-aware valuation remains pending. |
| AUD-054 | Partial | 4b7deaf | F16: denomination grouping remains pending. |
| AUD-064 | Partial | 4b7deaf | F16: legacy and server chart contract remains pending. |
| AUD-068 | Partial | b059ae6 | F16: protected watcher review remains pending. |
| AUD-069 | Partial | 706cff5 | Non-holder callers remain outside the completed holder-validation scope. |
| AUD-071 | Partial | b059ae6 | F16: protected transport methods await review. |
| AUD-073 | Document-only | — | F16: shared unit conversion contract remains document-only. |
| AUD-086 | Open | — | F16: money-moving, out of scope. |
| AUD-087 | Open | — | F16: money-moving, out of scope. |
| AUD-099 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-100 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-101 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-102 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-103 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-104 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-105 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-106 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-110 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-111 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-112 | Open | — | F16: protected rewards unit contract remains pending. |
| AUD-113 | Partial | b059ae6 | F16: protected client and transaction-adjacent read paths await review. |
| AUD-114 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-126 | Open | — | F16: money-moving, out of scope. |
| AUD-149 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-151 | Document-only | — | F16: money-moving area, documented only. |
| AUD-152 | Document-only | — | F16: money-moving area, documented only. |
| AUD-157 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-158 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-159 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-160 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-168 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-183 | Open | — | F16: money-moving; no disposition in either status table. |
| AUD-184 | Open | — | F16: money-moving; no disposition in either status table. |

[Frontier TODO registry](../frontier-todos.md): 284 markers unchanged.
[Frontier seams](../review/frontier-seams.md), [known gaps](../review/known-gaps.md),
[contract kits](../frontier-contract-kits.md) and [owner decisions](../frontier/decisions.json)
remain open at their recorded scope. There are 135 workspace runtime
TODOs; registry markers and runtime TODOs are distinct counts.
Historical STOPs (including F16/F17, unavailable historical verification
and open Q04/Q05 policy) remain recorded in the status companion. This
consolidation adds no frontier logic or new TODO markers.

## Verification

Node v22.23.5 / npm 10.9.9. Baseline recorded by prompt 78.
Workspace source declarations (3,647) differ from runtime
registrations (3,686); nested/generated tests are not counted as
source declarations. The separate system suite is included in the
workspace runtime count and is not additive. Script selftests are
separate from both.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,686 / 3,551 / 135 / 0 | 3,686 / 3,551 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Handoff index script selftests | 10 / 10 / 0 / 0 | 11 / 11 / 0 / 0 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The runner forbids all Git writes, including clone, so used two fresh
temporary source snapshots rather than writing new Git repositories.
Each was extracted independently from `git archive HEAD` at
`1957b62`, with only the prompt-79 candidate files overlaid and the
existing worktree Git pointer copied for read-only history/ref gates
(`GIT_OPTIONAL_LOCKS=0`). Neither snapshot had pre-existing
`node_modules`, build output or user data; each installed and built
from scratch. Both used the same runner-provided main comparison ref
`23e37ad`. Wall times cover the exact command, including its repeated
unit/system gates; the second run overlapped the first run's last
aggregate gates and the extra worktree verification, so they are not
controlled performance benchmarks.

| Isolated run | Exit | Wall time | Workspace (registered / pass / TODO / fail) | System (registered / pass / TODO / fail) | E2E | Gates |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0 | 468.049 s | 3,686 / 3,551 / 135 / 0 | 76 / 76 / 0 / 0 | 19/19 | 54/54 |
| 2 | 0 | 512.305 s | 3,686 / 3,551 / 135 / 0 | 76 / 76 / 0 / 0 | 19/19 | 54/54 |

Both isolated runs exited 0, with zero failures, skips or cancellations
in either runtime suite. No flake observed; no flake bug entry required.
All 54 gates passed in each run, including the audit-regression map,
the 89-region / 12-whole-path protection check and the historical
commit-scope check (40 wave-3 commits). The E2E case count and all
workspace/system counts match prompt 78; the only test delta from
prompt 78 is the one new index-generator script test.
**Final worktree verification: exit 0** (447.941 s). The worktree
command also reported 3,686 / 3,551 / 135 / 0 workspace tests,
76 / 76 / 0 / 0 system tests, 19/19 E2E steps and 54/54 gates.
Only verification-result prose and the generated index were finalized
after the clean snapshots; the scripts, runtime and test bodies are
identical in all three runs. Final documentation checks were repeated
after recording this result. The runner independently re-verifies the
candidate and owns the commit/push.

## STOP notes

None. Consolidation does not require implementing inherited F16 or F17
residuals. No independent review or production approval is implied.

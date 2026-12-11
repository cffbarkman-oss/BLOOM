# Audit regression mutation-check disposition

Date: 2026-12-04

Fixed-build baseline: `4b7deaf` (wave 3, prompt 47).

## Production-code mutation checks

**Not performed.** No historical vulnerable implementation was restored or
executed, and no scratch Git worktree was created. The runner disallows Git
writes; protected scopes were not modified. Reverting security fixes and
running vulnerability reproductions against the resulting code is outside this
session's verification scope.

These are 15 medium, non-money fixed findings selected in catalog order,
conservatively excluding citations to protected files. Selection is not proof
that a future mutation is permissible. Commit references below are the recorded
fix dispositions, not mutation baselines. The sole executed build is the fixed
checkout; there are no observed mutation kills or survivors.

| Audit ID | Recorded fix commit | Mutation result |
| --- | --- | --- |
| AUD-001 | `d008e1b` | Not run |
| AUD-002 | `6dcc2fe` | Not run |
| AUD-003 | `f428ee2` | Not run |
| AUD-004 | `ab87cfb` | Not run |
| AUD-005 | `d008e1b` | Not run |
| AUD-010 | `Prompt: wave3-47` | Not run |
| AUD-012 | `01df892` | Not run |
| AUD-013 | `bbcc18f` | Not run |
| AUD-014 | `a6bb2e0` | Not run |
| AUD-019 | `89b22de` | Not run |
| AUD-020 | `375d099` | Not run |
| AUD-023 | `b6732ef` | Not run |
| AUD-025 | `0ed633b` | Not run |
| AUD-026 | `267080a` | Not run |
| AUD-027 | `a9ee5ff` | Not run |

## Alternative verification

The [regression map](regressions.json) and offline audit-regressions gate
check that named tests actually execute and pass in the current compiled build,
with no skipped or TODO results. The gate's own synthetic test cases exercise
missing entries and inactive or missing test evidence without changing any
implementation under audit. This verifies evidence integrity, not sensitivity
to removal of a historical fix.

No finding is marked fixed-weak-test based on a mutation result because no such
result exists. The pre-existing remediation statuses and original commits remain
authoritative in [findings.json](findings.json) and [OPEN.md](OPEN.md). Passing
tests do not establish independent review or production readiness.

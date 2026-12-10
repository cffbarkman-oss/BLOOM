# Wave 4 prompt 83 — Self-referencing registers

Date: 2026-12-05

Disposition: pass — register verification supports the runner-owned introducing commit without a follow-up status commit; exact historical evidence and validation remain required.

## Steps and regression evidence

All Git fixture writes occur in temporary repositories created by
`scripts/register-git.synthetic.mjs` (synthetic: true, fixed synthetic identity
and timestamps, no network or real repository metadata writes).

| Step | Implementation / evidence | Failing-first test names and results |
| --- | --- | --- |
| 1. Pre/post runner commit lifecycle | Shared synthetic-repository helper; real local Git fixture tests in `scripts/handoff-index.test.mjs` and `scripts/frontier-status.synthetic.test.mjs`. Verify precommit, unchanged postcommit, real-hash alternative, later HEAD regeneration, and consecutive prompt rollover. | `lower-number A21b-2 runner handoff and A22 history pass before and after commit, then mature` (failed: A22 trailer instead of hash); `consecutive wave4 and Astra prompt commits mature the prior HEAD row before committing` (failed: unrecognized wave4 filename); `synthetic runner commit preserves a pending STATUS without regeneration; later history requires the exact hash` and `consecutive synthetic prompts mature the previous HEAD row before a new Astra or Sol runner commit` (failed: stale STATUS after commit). |
| 2. Exact, scoped HEAD exception | `scripts/handoff-index.mjs`, `scripts/frontier-status.mjs`: selected by Git history plus exact handoff path addition, not numeric prompt ordering. Pending and real-hash alternatives compared as whole rendered documents. New worktree handoff matures previous HEAD row before the next commit. | Step 1 tests; `HEAD pending representation cannot conceal conflicting runner trailer or apply to a non-introducing commit` (negative control already rejected before change); `optional Gate declaration remains exact in a pending row and conflicts with a different runner Gate` (failed: Gate declaration ignored). Tests also reject wrong hash, stale reason and pending older rows. |
| 3. Literal self provenance | `scripts/register-self-row.mjs`, `scripts/check-protected.mjs`, `scripts/audit-status.mjs`; exact row introduction via reachable first-parent history, prospective worktree against HEAD. Protected digest must match introduction and change from each parent; audit row must change a cited finding file, not only the status row. | `scripts/check-protected.synthetic.test.mjs`: `self approvals bind exact regional and whole-path changes before and after the runner commit`, `self approval rejects a row that did not introduce an exact protected digest change`, `self approval cannot reuse a historical digest for a different introducing change` (failed: malformed self row). `scripts/audit-status.test.mjs`: `audit self references validate worktree and runner commit without regeneration`, `audit self references reject each row if its own referenced finding did not change` (failed: fixed row without a commit). Both suites preserve prior assertions. |
| 4. Parser defects | A22 now records actual historic commit instead of a prospective trailer; explicit plain pass disposition preserved for A21b-2 even with No STOP prose. | Exact A22 and A21b-2 filename, subject, disposition shapes in first step 1 INDEX test, plus `plain A21b-2 pass disposition takes precedence over No STOP condition prose` (failed: None recorded). |
| 5. Regeneration and protocol | Generated `INDEX.md`, `frontier/STATUS.md`, `audit/OPEN.md`, and affected review-surface inventory via scripts; refreshed reviewed nonstore data-map footprints from the candidate generator; documented in [runner commit protocol](../runbooks/runner-commit-protocol.md) and [protected changes](../audit/protected-changes.md). | Documentation has no standalone executable failure to induce; the pre/post and later-HEAD tests in steps 1–3 exercise the documented commands and rules. |

## Prior-test expectations

Only the three INDEX unit tests for the superseded latest-per-stream trailer
convention changed. In the introducing-HEAD and wave3-rollover tests, the old
assertion of a literal backticked Prompt trailer becomes the literal pending
runner commit, and the injected postcommit history supplies explicit
introducing-HEAD evidence; equality before/after and the exact prior hashes
remain asserted. In the Astra ordering test the old non-HEAD wave3-81
trailer assertion becomes its exact hash, and the prospective B01/B02
trailer becomes pending runner commit. The test still verifies numeric
ordering, STOP preservation and stable pre/post rendering with explicit
HEAD evidence. These are stricter than accepting trailer placeholders in
historical rows. No test deleted, skipped or weakened. Existing runtime test
expectations unchanged.

## Scope and status

No existing protected-region or audit status source row edited. No recorded
prompt result changed, no audit finding or frontier ID closed, and no owner
question answered or assumed. All existing pending or unresolved items
retain their dispositions; no money path enabled. Synthetic Git tests prove
register mechanics only, not independent review or production readiness.
No devnet/mainnet calls, keys or funded activity.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3860 / 3725 / 135 / 0 | 3860 / 3725 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| INDEX script selftests | 13 / 13 / 0 / 0 | 16 / 16 / 0 / 0 |
| STATUS script selftests | 19 / 19 / 0 / 0 | 23 / 23 / 0 / 0 |
| Protected script selftests | 5 / 5 / 0 / 0 | 8 / 8 / 0 / 0 |
| Audit-status script selftests | 8 / 8 / 0 / 0 | 10 / 10 / 0 / 0 |

Baseline workspace and system counts are from the preceding
[A21b-1 handoff](astra-A21b-1-f13-review-astra-code.md). New tests are offline
script selftests already wired into the documentation and frontier-status
gates, not workspace runtime test registrations.

Check command (base reference already fetched by runner):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Postcommit verification is exercised on the isolated synthetic repositories.
The real prompt commit and independent rerun belong to the runner.

The first full command passed install, build, typecheck, workspace and system
suites, E2E and the four register gates, but the privacy-map gate detected
changed source footprints. Reviewed those four documentation/integrity
scripts and the temporary synthetic Git helper as nonstores, and refreshed
only their corresponding footprints from `node scripts/privacy-data-map.mjs --candidates`.
No retention policy, group or runtime store changed.

Final full verification exited 0: clean install, build, typecheck,
workspace runtime 3,860 registered / 3,725 pass / 135 TODO / 0 fail
(no skips or cancellations), system 76/76, offline E2E 19/19, and all
58 aggregate gates passed. The four targeted register suites passed
57/57 (12 additional registrations, no TODO or failure).

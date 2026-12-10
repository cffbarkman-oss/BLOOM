# Wave 4 prompt 85 — Commit scope and protected granularity

Date: 2026-12-05

Disposition: pass — round-3 commit scope and granular protected-source gates implemented, with historical approvals reconciled and synthetic history regressions passing.

## Steps and tests

| Step | Files and outcome | Regression evidence |
| --- | --- | --- |
| 1. Commit scope | `scripts/check-commit-scope.mjs`, `docs/audit/commit-scope.json`: preserve the wave-3 rules; classify round-3 commits after d7704ce; exact prompt/file exceptions, registered AUD IDs for Astra recon edits, exact generated-register paths for runner status commits. Protected edits require their own commit-bound approvals. | Eight newly registered round-3 cases failed against the original gate (8 old pass / 8 new fail), then passed. |
| 2. Synthetic history | `scripts/check-commit-scope.synthetic.test.mjs`: all original cases retained; ten new cases listed below. Actual Git trailer parsing and exact approval introduction use temporary synthetic repositories. | The same eight failing-first cases establish missing behavior in the old gate. Additional real-Git positive and negative controls exercise trailer parsing and late approval records. |
| 3. Region granularity | `docs/audit/protected-regions.json`, `docs/audit/protected-changes.md`, `scripts/check-protected.mjs`: 12 to 23 whole-path seals, including the 11 frontier packages, web app and controller crate; 89 existing selectors retained. | The migrated inventory failed the original gate's coarse-scope equality check. “granular app, frontier and program protections require separate exact-digest approvals” also failed first; “known package scopes survive missing paths and root-file replacements are protected” adds coverage. |
| 4. Approval provenance | `scripts/check-protected.mjs` and `scripts/check-protected.synthetic.test.mjs`: check actual historical digest and every parent; freeze migrated explicit rows; require self for new records. Check historical baseline digests as well. | “explicit historical approval must actually introduce the exact protected digest” and “new scope cannot reset baseline digest” both failed on the old implementation; “explicit legacy approvals freeze at the synthetic S85 migration snapshot” adds a new-row denial. Existing S83 self-row tests retained. |
| 5. Documentation | `docs/frontier-boundary.md`, `docs/audit/protected-changes.md`, `docs/verification.json`. | Documentation-only step: no failing-first source behavior is applicable. The step 1–4 tests enforce the described rules, and the gate manifest and generated documentation are checked in aggregate. |

New round-3 commit-scope cases:

- wave4 scope protects all frontier, program and app paths
- wave4 exceptions require the exact prompt and path
- wave4 preserves named region text
- Astra changes require scoped audit exceptions and approvals
- Astra approval cannot be omitted for a changed named region
- runner commits only touch generated register paths
- round3 rejects missing, duplicate or forged classification
- round3 checks all parents and rejects an intermediate violation
- Git trailer parser rejects a forged body or conflicting trailer
- commit-bound approval checks the exact introduction

The original protection test “pending frontier review is bound to region,
exact digest and an existing commit” retains every positive and negative
assertion. Its old fake accepted commit ID is now an actual synthetic Git
commit containing the changed digest; the rejection uses a nonexistent
ID as before. No existing assertion has been weakened. All new tests
are offline, deterministic, use synthetic data and are already registered
through the existing aggregate gate suites.

## Migration and policy

Inspected actual introducing commits using `git show --stat`, verified
the exact original coarse or narrow digest at each introducing change,
and calculated each changed package's digest there. All 30 original
approval tuples map uniquely; 28 had stale base or unrelated references,
while two already cited the introducing commit. The original tuples are
preserved as historical notes, not as active exemptions. The new active
table contains 39 rows (38 mapped from the original rows and one covering
the existing controller crate addition at A12b). Each active row proves a
digest change relative to the actual parent. All 112 baseline digests
match the original 245cc88 source; no baseline was refreshed to accept a
change. Nothing is promoted to independently reviewed status.

The wave4-84 exception is the specifically named reporter harness file.
A06c/A07c will record their actual exact recon file rows with audit IDs;
no speculative package-level permissions were granted. New scopes require
registration and an approval; known roots do not lose coverage when absent.
Dropping a later-added protected root entirely is fail-closed unless a
future authorized registry extension retains its historical empty scope.

The new scope check inspects committed history. Actual prompt trailers
must agree with their subjects; this checks metadata consistency, not
the identity of a committer who forges both fields. The runner remains
responsible for independent per-prompt authorization. Protected source
checks also cover the prospective worktree. Explicit historical references
are frozen at this migration; new approvals use literal self, not a base
hash. These are evidence/provenance checks, not release or safety approval.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3860 / 3725 / 135 / 0 | 3860 / 3725 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Commit scope script tests | 8 / 8 / 0 / 0 | 18 / 18 / 0 / 0 |
| Protected region script tests | 8 / 8 / 0 / 0 | 13 / 13 / 0 / 0 |

After: 3860 registered, 3725 pass, 135 TODO, zero failures.

Full precommit check exited 0: 19/19 E2E steps and all 60 aggregate
gates passed. No skipped or cancelled runtime/system tests.

Workspace/system baseline from S84; script tests are separate aggregate
selftests. The check command (base ref already fetched by the runner):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

No owner questions invoked, assumptions changed, AUD/F/G IDs closed,
or runtime/higher-risk source changed. No chain call, key, signing,
sending, funds, live data or production qualification involved.
Privacy-map fingerprints for the source-only gates are reviewed as
nonstore. Verification docs, review inventory, handoff index and
affected status/count registers are regenerated by their scripts.
The runner owns the real commit and independent postcommit verification.

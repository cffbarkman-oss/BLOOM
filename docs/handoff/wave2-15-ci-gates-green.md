# Wave 2 prompt 15 — CI gates green

## Scope and baseline

- Runner-provided worktree: `build/wave2-2026-12`, starting at `c7b0b4d`, initially clean.
  No Git writes, no commits or pushes by this session. The runner owns the single commit.
- Step 1: executed `npm run check` before edits. **Exit 0; all 24 gates passed.**
  Failing gates: **none**. Prompt 14 had already reconciled the stale counts, route entries
  and current community/audit URL exceptions. It ran the aggregate successfully too.
- Latent problems despite the green result: `index.mjs --check` rewrote the state doc;
  some selftest calls with flags treated the entire command as a filename (false-positive
  mutation coverage); CI separately copied the aggregate's list; route entries lacked
  policy/evidence details; source liveness dates were not per row.
- No package source, package tests, dependencies, money-moving files, or financial behavior
  changed. Frontier design remains separate. No provider was called or qualified, no live
  keys, transactions, signing, sending, or UI work. F17 KEEP remains as in prompt 14.

## Steps completed

1. Initial aggregate result recorded above.
2. One generator, `node scripts/counts.mjs --write` / `--check`, derives prose counts from
   repository sources: package manifests, test declarations, finding headings, coverage and
   capability-matrix rows, E2E golden steps, routes, and ledger/source rows. The index/map,
   offline source and matrix checks reuse its logic; `--check` is read-only. Package index
   and README table generation are preserved, and the map still checks index totals.
   Regenerated README, map and state; architecture's existing count also uses the helper.
   A stale state coverage count was corrected from 32 to the 33 rows in the audit table.
   Test totals describe registrations including TODOs, not invented runtime pass counts.
3. All 17 launchpad/market surface entries now have method, scope, idempotency requirement,
   implementation status and evidence shape. Generated route policies distinguish the two
   fail-closed launchpad effect stubs (501 `frontier-pending`) from conditional marketplace
   service-not-configured errors (501 `not_implemented`). 31 routes total; their policies
   are documentation, not authority for financial operations. The checker validates policy
   metadata against the compiled route table and requires evidence shapes.
4. Preserved existing community/audit exceptions. Reserved `example.invalid` explicitly
   identified as RFC 2606 test-only. Added exact-host, dated provenance register for the
   already-existing frontier reference (`c6c3544`), not frontier implementation or approval.
   All 54 distinct hosts in that reference are accounted for: 45 newly registered exceptions
   and remaining hosts already in the map/exceptions. The inventory check rejects unlisted,
   unjustified and stale exceptions; no wildcard domain allow-listing. Offline result:
   103 hosts, 66 exceptions. The frontier documents themselves were not merged.
5. CI runs install, build, explicit typecheck, then `npm run check` instead of maintaining an
   independent second gate list. The local runner exports the canonical gate list; verification
   index expands it and rejects changed workflow steps, duplicate/undocumented gates, or a
   changed aggregate entry point. Counts is now an explicit aggregate gate. Timing and
   verification metadata consume the same list. CI triggers/node matrix unchanged.
6. `npm run check:sources` and source refresh remain manual network jobs; only the offline
   source bookkeeping check runs in the aggregate. Retained all 42 Appendix B citations,
   including crt.sh and dynamic.xyz (recorded transient `5xx`, last checked 2026-12-04;
   precise HTTP code unavailable). No new web probes. The other dates carry forward the
   previous observation. Generated summary: 39 resolved, 1 bot-gated, 2 dead-at-observation.

## Regression checks

- Count drift in README, map and state fails the real generator with no writes; package-index
  drift is rejected by map-check. Existing index/map/matrix mutations preserved.
- CI parity checks reject an omitted typecheck, duplicate aggregate invocation, truncated
  aggregate invocation, missing described local gate, and a network source probe in the list.
- Route metadata scope, idempotency and frontier status drift fails the route checker.
- Invalid source observation date and uncited source row fail the offline source checker.
- Selftest helper splits checker names from arguments, requires a real mutation and verifies
  rejection leaves the mutated input intact before restoration. The clean checks run again.
- Changed test inputs only to keep the original expectations meaningful: duplicate CI step now
  duplicates the aggregate (not a removed direct test step); uncited source uses the new dated
  table format with its count adjusted, so it tests missing citation rather than malformed row;
  duplicate finding row is inserted in the findings table, not after Appendix B. No existing
  tests removed, skipped, or weakened. No package test expectation changed.

## Audit disposition and frontier

No audit finding is closed or reopened by this documentation/CI prompt. Each of the 187 IDs
retains its disposition and reason in the [prompt 14 grouped per-ID audit inventory](wave2-14-integrate-wave1-and-audit.md#audit-disposition),
[fix-status table](../audit/FIX-STATUS.md), [audit findings](../audit/findings.json) and
[fix review](../audit/2026-12-FIX-REVIEW.md). In particular, AUD-127 remains open (manual
source-fetch policy is outside this bookkeeping change); AUD-016 retains its F17 review flag;
AUD-047 and other money-moving findings remain document-only. No change in audit review status.

Existing open frontier TODOs and pending tests are unchanged: see the [prompt 14 frontier TODO
inventory](wave2-14-integrate-wave1-and-audit.md#open-frontier-todos) and [wave 1 harness
summary](13-harness-and-seed.md). Relevant to this prompt, the launchpad financial HTTP effect
[frontier handler](../../packages/server/src/routes/launchpad/frontier.ts) and [API handoff](07-api-scaffolding.md)
remain fail-closed; [route policies](../routes.md) record the denials. No new frontier work
was authorized or needed.

## Files changed

- `.github/workflows/ci.yml`, `README.md`
- `docs/research/bark-map.md`, `docs/state-of-the-project.md`
- `docs/surfaces.json`, `docs/routes.md`
- `docs/url-allowlist.json`, `docs/frontier-source-register.md`, `docs/sources-check.md`
- `docs/verification.json`, `docs/verification.md`, `docs/verification-local.md`, `docs/selftest.md`
- `scripts/counts.mjs`, `scripts/index.mjs`, `scripts/map-check.mjs`, `scripts/matrix-check.mjs`
- `scripts/routes-doc.mjs`, `scripts/source-rows.mjs`, `scripts/sources-check.mjs`, `scripts/urls-check.mjs`
- `scripts/check-all.mjs`, `scripts/verify-index.mjs`, `scripts/gate-timings.mjs`, `scripts/selftest.mjs`
- This handoff.

## Verification

Before: prior prompt 14 recorded 1,967 registered / 1,921 pass / 46 TODO / 0 fail for all
workspaces and 23 registered / 23 pass / 0 TODO / 0 fail for the system suite (already included
in the workspace total). The baseline aggregate reran both successfully with exit 0 but suppresses
successful test output. No package tests changed.

Final verify command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0**, executed with Node v22.23.5 / npm 10.9.9. All 25 aggregate gates passed
(28 effective CI commands including install, build and typecheck). Final selftest passed all 49
mutations (37 existing + 12 new) and the clean checks. The separate E2E harness passed 18/18.

| Suite | Before (prompt 14 record; baseline aggregate green) | After (executed) |
| --- | --- | --- |
| All workspace tests | 1,967 registered / 1,921 pass / 46 TODO / 0 fail | 1,967 registered / 1,921 pass / 46 TODO / 0 fail |
| System tests | 23 registered / 23 pass / 0 TODO / 0 fail | 23 registered / 23 pass / 0 TODO / 0 fail |
| Selftest mutation checks | 37 reported caught (argument bug noted above) | 49 caught, clean checks pass |
| E2E | 18/18 | 18/18 |
| Aggregate gates | 24/24 | 25/25 |

No skipped or cancelled workspace/system tests in the final run. No package test changes.
The local verification passed; the runner will independently repeat it. A remotely hosted CI
matrix run was not performed from this session.

## STOP and readiness

No STOP condition encountered. Required verification passed. No changes to forbidden paths;
read-only Git status and whitespace checks confirmed the scope. The result is **code written /
tests passing**, not independent review, frontier approval, or production readiness.

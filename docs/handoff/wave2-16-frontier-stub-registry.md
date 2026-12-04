# Wave 2 — prompt 16: frontier stub registry

Base: `build/wave2-2026-12` at `2cd03ac`. Runner owns the commit and push;
no Git writes were performed. F17 KEEP from prompt 14 is unchanged.

## Steps completed

1. Added the 48th workspace, [`@bark/frontier`](../../packages/frontier/src/index.ts),
   with no dependencies of its own. `FrontierPendingError` extends `Error` and
   carries a typed F-item, qualified stub site and primary blocking Q-number.
   Unassigned questions stay undefined; F15 uses site-specific Q06 (support)
   or Q09 (paper). `isFrontierPending` uses the shared class identity rather
   than a matching name/message. `frontierDeny` returns only an
   `allowed: false` verdict with a tagged reason.
2. All six packages re-export that **same** class as `NotImplementedError`;
   legacy error identity checks and the diagnostic `name` still work across
   their entry points. Constructors now take item/site/question metadata,
   and the diagnostic message names the pending item. All 16 throwing stub
   operations still throw. Per the wave-1 and wave-2 FRONTIER-WORK definitions,
   F1 owns all six curve-engine methods (including deduction recalibration);
   F2 owns the separate provider final-fill adapter/qualification contract,
   which remains interface-only with an F2 TODO test. Quote F3, lifecycle F4,
   ledger F5, support F15/Q06 and paper F15/Q09 remain unimplemented. The
   twelve lifecycle guards use the shared denial helper; quote and claim
   boolean guards still return false. Provider plan metadata remains unsigned
   and non-broadcastable, with F6 tagged execution. The launchpad consent
   and claim routes preserve 501, `frontier-pending`, idempotency and response
   envelope; their reasons identify F3 and F5 respectively, and F9 on both
   for pending independent wallet authority. Unclassified frontier effects
   also deny. No real implementation, permission, or economic logic added.
3. All literal frontier markers under packages/scripts are now item-tagged;
   includes tests and synthetic harness definitions. The scenario parser
   accepts only canonical F1–F17 prefixes, with diagnostic reasons. The
   original scenario outcomes and assertion/not-covered classification are
   unchanged. F11 tags the existing Block 0 tax limitation as in handoff 14;
   F6/F2 remain provider qualification dependencies. F15 tags the unavailable
   DAMM v2 pause-state layout and paper reference-analytics limitations.
   Regenerated the lifecycle documentation and aligned current package docs
   with the new diagnostic convention; historical design/handoff snapshots
   remain historical.
4. Added [`scripts/frontier-todos.mjs`](../../scripts/frontier-todos.mjs)
   with deterministic `--write` / `--check`. It reads package and script
   sources, including fixtures/tests, not generated dist/coverage or installed
   dependencies. Every literal occurrence is listed with its relative file,
   line, F-item, corresponding frontier design/disposition link and relevant
   Q-number(s) in [frontier-todos.md](../frontier-todos.md). The checked-in
   map uses both FRONTIER-WORK and BLOCKING-QUESTIONS registers (including
   wave-2 F16/F17), the merged design index, and prompt 14's site inventory.
   It does not claim unassigned questions have been resolved. CI's single
   aggregate entry point runs the new gate (26 local gates, 29 expanded CI
   commands with prerequisites). Missing/malformed/unknown F-items and
   stale output fail; check mode never repairs the registry. Current count:
   **128 literal occurrences** (including assertion strings and TODO tests).
5. Tests strengthen every existing throwing-stub check with shared detection
   and metadata; the cross-package harness pins equality of all six exported
   aliases and cross-package `instanceof`. Added three shared-package tests,
   a cross-package alias test, a harness parser test, a default launchpad 501
   denial test, and named F2 and F9 pending tests. The six new isolated
   selftest controls verify multiple occurrences, generated-output exclusion,
   missing, malformed and unknown items, source staleness, and manual document
   drift. The real registry also passes the selftest clean checks.

### Changed expectations

- Exact old untargeted error/denial/metadata strings now include the F-item
  by design; all original throw, false, unavailable, shape, and no-effect
  assertions are retained. Lifecycle's previous constructor-name assertion
  now pins the actual preserved error name plus shared identity and metadata
  because an alias retains the shared constructor's name.
- Harness fixture reasons and exact mock plan execution text now use the
  canonical marker; scenario coverage and no-execution assertions are unchanged.
- Existing TODO tests are still TODO; boolean TODO annotations have tagged
  reasons where applicable. No test was removed, skipped, or weakened.

## Audit disposition and open frontier work

No audit ID was remediated, closed or reopened: this is a stub-identity and
inventory prompt, not an audit fix. Each of the 187 audit IDs retains its
prior disposition and reason in the [complete grouped per-ID inventory from
prompt 14](wave2-14-integrate-wave1-and-audit.md#audit-disposition), the
[runner FIX-STATUS](../audit/FIX-STATUS.md), [findings](../audit/findings.json)
and [fix review](../audit/2026-12-FIX-REVIEW.md). The FIX-STATUS and money-moving
file list were consulted before edits; no per-ID fix was attempted. In
particular 25 named fixed/review-OK findings retain that limited status;
32 locally fixed findings retain review concerns; AUD-016 retains F17 review;
AUD-021 remains open for its system-level review; the 19 medium, 21 low and
one info money-moving findings remain document-only. Six new medium round-4,
79 other low and two other info findings remain open/out of this prompt's
scope. No change to AUD-047 or to `packages/runner/src/market.ts`.

The generated [open-frontier registry](../frontier-todos.md) links **every**
tagged source, test, script and fixture to its F-item, with Q-number(s).
See also the [frontier design index](../frontier/README.md) and
[prior frontier TODO inventory](wave2-14-integrate-wave1-and-audit.md#open-frontier-todos).
All questions and real implementation/qualification work remain pending; the
registry is not authorization for any financial effect. No money-moving
files identified in the runner restrictions or audit list, UI, numerical
formula, transaction construction, signing/sending, key or secret work was
changed. No new external runtime dependency or network test was introduced.

## Files changed

- `.github/workflows/ci.yml`
- `README.md`
- `docs/api-launchpad.md`
- `docs/architecture.md`
- `docs/claims.md`
- `docs/curve.md`
- `docs/frontier-todos.md`
- `docs/handoff/wave2-16-frontier-stub-registry.md`
- `docs/launchpad-harness.md`
- `docs/ledger.md`
- `docs/lifecycle.md`
- `docs/package-index.md`
- `docs/paper.md`
- `docs/projection.md`
- `docs/quote.md`
- `docs/research/bark-map.md`
- `docs/selftest.md`
- `docs/state-of-the-project.md`
- `docs/support.md`
- `docs/verification.json`
- `docs/verification.md`
- `package-lock.json`
- `package.json`
- `packages/bags/src/index.ts`
- `packages/bags/test/idl-offsets.test.ts`
- `packages/curve/package.json`
- `packages/curve/src/engine.ts`
- `packages/curve/src/types.ts`
- `packages/curve/test/harness.test.ts`
- `packages/curve/test/types.test.ts`
- `packages/curve/tsconfig.json`
- `packages/frontier/package.json`
- `packages/frontier/src/index.ts`
- `packages/frontier/test/frontier.test.ts`
- `packages/frontier/tsconfig.json`
- `packages/harness/package.json`
- `packages/harness/scenarios/abandoned-launch.synthetic.json`
- `packages/harness/scenarios/claim-replay.synthetic.json`
- `packages/harness/scenarios/curve-launch.synthetic.json`
- `packages/harness/scenarios/direct-pool-launch.synthetic.json`
- `packages/harness/scenarios/fund-class-separation.synthetic.json`
- `packages/harness/scenarios/interruption-recovery.synthetic.json`
- `packages/harness/scenarios/provider-qualification.synthetic.json`
- `packages/harness/scenarios/quote-expiry.synthetic.json`
- `packages/harness/scenarios/recipient-change.synthetic.json`
- `packages/harness/scenarios/unknown-outcome.synthetic.json`
- `packages/harness/src/runner.ts`
- `packages/harness/test/frontier.test.ts`
- `packages/harness/test/mock-provider.test.ts`
- `packages/harness/test/scenarios.test.ts`
- `packages/harness/tsconfig.json`
- `packages/ledger/package.json`
- `packages/ledger/src/stubs.ts`
- `packages/ledger/test/stubs.test.ts`
- `packages/ledger/tsconfig.json`
- `packages/lifecycle/package.json`
- `packages/lifecycle/src/guards.ts`
- `packages/lifecycle/src/provider.ts`
- `packages/lifecycle/src/reconciliation.ts`
- `packages/lifecycle/test/provider.test.ts`
- `packages/lifecycle/test/table.test.ts`
- `packages/lifecycle/tsconfig.json`
- `packages/paper/package.json`
- `packages/paper/src/performance.ts`
- `packages/paper/src/simulator.ts`
- `packages/paper/test/performance.test.ts`
- `packages/paper/test/simulator.test.ts`
- `packages/paper/tsconfig.json`
- `packages/projection/src/accounts.ts`
- `packages/projection/test/projection.test.ts`
- `packages/pumpfun/src/curve.ts`
- `packages/pumpfun/test/curve.test.ts`
- `packages/quote/package.json`
- `packages/quote/src/stubs.ts`
- `packages/quote/test/stubs.test.ts`
- `packages/quote/tsconfig.json`
- `packages/server/package.json`
- `packages/server/src/routes/launchpad/frontier.ts`
- `packages/server/src/routes/launchpad/http.ts`
- `packages/server/test/launchpad-frontier.test.ts`
- `packages/server/test/launchpad-idempotency.test.ts`
- `packages/server/tsconfig.json`
- `packages/support/package.json`
- `packages/support/src/payments.ts`
- `packages/support/test/payments.test.ts`
- `packages/support/tsconfig.json`
- `scripts/check-all.mjs`
- `scripts/frontier-todos.mjs`
- `scripts/lifecycle-doc.mjs`
- `scripts/selftest.mjs`
- `tsconfig.json`

Package manifests/project references, workspace lock and root scripts include
the new workspace and internal dependency links. Generated package index,
README, architecture, research map, claims and project-state counts were
regenerated; generated verification and frontier registry match source.

## Verification

Baseline is the recorded passing prompt 15 run of the integrated workspace
(also prompt 14): 47 packages. A preliminary compiled-test run overlapped the
in-progress source dependency migration, so it is not a clean baseline
measurement; the temporary undeclared-import failure was resolved by the new
workspace manifests. Before counts below are the last clean recorded results.

Targeted compiled checks: six stub packages 260 registered / 228 pass /
32 TODO / 0 fail; harness/server/bags/projection/pumpfun/lifecycle 377
registered / 357 pass / 20 TODO / 0 fail (overlapping suites). The new registry
fixture selftests passed all six controls.

Final exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0**, Node v22.23.5, npm 10.9.9. All 26 aggregate gates passed,
including frontier registry, selftest, unit/system suites and verification
index. Separate E2E passed 18/18. A subsequent captured `npm test` summary
confirmed 1,975 registered / 1,927 passed / 48 TODO / 0 fail. No cancellation
or skip in either workspace or system test suite. Selftest comprises the 49
prior controls plus six new registry controls (55 total), all passed, including
clean-tree checks.

| Suite | Before (prompt 15 record) | After (executed) |
| --- | --- | --- |
| Workspace tests | 1,967 registered / 1,921 pass / 46 TODO / 0 fail | 1,975 registered / 1,927 pass / 48 TODO / 0 fail |
| System tests (already included above) | 23 registered / 23 pass / 0 TODO / 0 fail | 23 registered / 23 pass / 0 TODO / 0 fail |
| Selftest controls | 49 pass | 55 pass |
| Offline E2E | 18/18 | 18/18 |
| Aggregate gates | 25/25 | 26/26 |

The runner will repeat the verification independently; no hosted CI matrix or
independent frontier/security review was performed here.

## STOP and readiness

No STOP condition encountered. Git whitespace check and comparison against
the audit money-moving file inventory passed. Local result is **code written
and tests passing**, not independent review or production readiness.

# Wave 3 — 41: Frontier-boundary gate

Date: 2026-12-04

Branch: `build/wave3-2026-12`, starting commit `228df07`. Initial
worktree clean; runner owns the commit (`Prompt: wave3-41`) and push.
No Git writes attempted.

## Steps completed

1. **Package boundary.** `scripts/check-frontier-boundary.mjs` checks
   tracked and prospective TS/JS modules and dependency declarations using
   the existing TypeScript parser and module resolution. Recon imports of
   frontier implementation packages or apps fail; frontier-to-recon
   imports must use the real public index. The shared `@bark/frontier`
   contract stays recon-owned. No existing workspace import violated
   the rule. The root/recon zero-external-runtime dependency restriction
   remains, including peer and optional declarations. The updated
   supply-chain inventory recognizes registered app workspaces and
   isolated implementation/app external lockfile closures, subject to
   existing licence, lockfile, install and NOTICE checks. Shared recon
   dev tools still require justification. No real app or implementation
   was added and there are no dependency or lockfile changes.
2. **Commit scope.** `scripts/check-commit-scope.mjs` inspects every
   matching `Prompt: wave3-*` commit in the configured history range
   against each parent. It rejects changed whole protected paths and
   changed, missing or ambiguous protected regions using the existing
   selectors and hash normalization. Two existing wave-3 commits passed
   the read-only history check. The CI aggregate passes the event base
   SHA so its pushed or PR commit range is covered; the verification
   checker and a new selftest pin that wiring. The prompt 40 protected
   inventory and review record are untouched.
3. **Owner-decision types.** Added `FrontierGate`, `OwnerDecision`,
   and `isAnswered` via the public `@bark/frontier` index.
   [The decision record](../frontier/decisions.json) contains exactly
   seventeen unanswered questions, with unknown source/date. No decision,
   authorization, financial computation or gate evaluation inferred.
4. **Tests and documentation.** Eight synthetic import-boundary tests,
   eight synthetic history-scope tests, six additional supply-chain
   tests and two compiled frontier tests. The existing CI aggregate
   runs the new script checks and synthetic tests. See
   [frontier-boundary.md](../frontier-boundary.md) for rules, commands,
   review boundaries and static-analysis limitations. Generated count,
   graph, package, verification and handoff documents refreshed.

## Audit and frontier disposition

No audit ID was assigned to or fixed by this prompt. Every disposition
in [FIX-STATUS](../audit/FIX-STATUS.md) and
[WAVE2-STATUS](../audit/WAVE2-STATUS.md) is unchanged. The F17
AUD-016 retained commit `571d010` is untouched, frontier review pending.
The [frontier TODO registry](../frontier-todos.md) and all existing
TODO tests remain open; no new fail-closed stub was needed. No protected
region, protected implementation path, or protected manifest was changed.
The decision record adds no owner approval. Independent review and
production readiness are unestablished.

## Files changed

- `scripts/check-frontier-boundary.mjs`,
  `scripts/check-frontier-boundary.synthetic.test.mjs`,
  `scripts/check-commit-scope.mjs`,
  `scripts/check-commit-scope.synthetic.test.mjs`,
  `scripts/check-protected.mjs` (shared region hashing).
- `scripts/supply-chain-inventory.mjs`, `scripts/dependency-check.mjs`,
  `scripts/licence-check.mjs`, `scripts/sbom.mjs`,
  `scripts/supply-chain.test.mjs`, `docs/dev-dependencies.md`.
- `.github/workflows/ci.yml`, `scripts/check-all.mjs`,
  `scripts/verify-index.mjs`, `scripts/selftest.mjs`,
  `docs/verification.json`, generated `docs/verification.md`.
- `packages/frontier/src/gate.ts`, `packages/frontier/src/index.ts`,
  `packages/frontier/test/gate.test.ts`, `docs/frontier/decisions.json`.
- `scripts/arch-graph.mjs`, generated `docs/architecture.md`,
  `README.md`, `docs/package-index.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md`.
- `docs/frontier-boundary.md`, this handoff and generated
  `docs/handoff/INDEX.md`.

No existing test weakened, skipped, deleted or changed in expectation.

## Verification

Baseline from [prompt 40](wave3-40-protected-regions.md). Source test
declarations increase from 2,570 to 2,572; compiled runtime registration
is separate from that source count.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,582 / 2,496 / 86 / 0 | 2,584 / 2,498 / 86 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| New boundary and commit-scope script tests | 0 / 0 / 0 / 0 | 16 / 16 / 0 / 0 |
| Supply-chain script tests (dependency/lock/licence) | 18 / 18 / 0 / 0 | 24 / 24 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate | 42/42 | 45/45 |

Full runner command (without the runner-owned fetch):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final command: exit 0.** On Node v22.23.5 / npm 10.9.9 the
locked install, build, typecheck, workspace and system tests, all
19 offline E2E steps and all 45 aggregate gates passed. The runtime
and system suites had no skipped or cancelled tests. The new script
test suites passed 16/16 (boundary and history) and the supply-chain
suite passed 24/24; the existing protected-region selftests also
passed. The protected inventory validated all 89 regions and 12
whole-path protections; the commit scope check found no violations
in the two previously committed wave-3 changes. The runner will
check the new prompt commit after recording it. `git diff --check`
passed.

## STOP notes

No STOP condition encountered. Existing protected-region and frontier
deferrals remain in force; this mechanical boundary work does not perform
those deferred implementations. No money-path, UI or provider changes.

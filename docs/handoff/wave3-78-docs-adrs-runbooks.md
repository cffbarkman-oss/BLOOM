# Wave 3 — 78: Architecture decisions, runbooks and package READMEs

Date: 2026-12-05

Branch `build/wave3-2026-12`, starting `0019907` (prompt 77);
clean at entry. Read the [handoff index](INDEX.md), audit status,
frontier registry, and relevant earlier handoffs and local code.
Parallel documentation work in this session used disjoint file
ownership. No Git writes; the runner owns the single commit
(`Prompt: wave3-78`) and push.

## Steps completed

1. Eight source-backed [architecture decision records](../adr/):
   [zero external runtime dependencies](../adr/0001-zero-runtime-dependencies.md),
   [bigint base units](../adr/0002-bigint-base-units.md),
   [append-only histories](../adr/0003-append-only-stores.md),
   [fail-closed frontier stubs](../adr/0004-fail-closed-frontier-stubs.md),
   [frontier package boundary](../adr/0005-frontier-package-boundary.md),
   [function-scoped protection](../adr/0006-function-scoped-protection.md),
   [F17 KEEP pending review](../adr/0007-f17-keep-pending-review.md),
   and [off-by-default network sources](../adr/0008-opt-in-network-sources.md).
   Each records context, decision, consequences, status and existing
   source commit(s). Scopes and qualifications are explicit; no
   unanswered owner question is recorded as an accepted policy.
2. Operator runbooks for [serve](../runbooks/serve.md),
   [indexer](../runbooks/indexer.md), [replay](../runbooks/replay.md)
   (existing prompt-76 runbook retained), [metrics](../runbooks/metrics.md),
   [secret-scan failures](../runbooks/secret-scan.md),
   [licence gate failures](../runbooks/licence-gate.md), and an
   [incident template](../runbooks/incident-template.md) with responsibility
   fields `TODO(Q06)`. Instructions are local/synthetic, distinguish
   health and telemetry from authoritative evidence, retain history on
   failure, and do not prescribe a production stack or policy.
3. One README for each of the 54 workspace packages, including the
   existing API client README expanded without dropping its prior
   content. Purpose, representative actual public entrypoints/exports,
   stability and qualification, registered frontier items or explicit
   absence, and build/compiled test commands. The eight wholly sealed
   packages have substantive companion READMEs outside their protected
   trees under [docs/packages](../packages/): auth, embedded, execution,
   launch, rewards, simulate, txbuilder and wallet. Root placement in
   those eight packages is not permitted by the runner or prompt-40
   seals; the companion files supply the requested documentation
   without an exception to protection. All 46 unsealed package
   workspaces have a package-local README.
   The new `package READMEs` aggregate gate enumerates workspace
   manifests and requires a regular README with the package title
   and all five nonempty sections. A companion is required only for
   a whole-package protected path without a local README; a file
   or region protection is not a missing-README exemption.
   Three offline script tests cover missing/new packages, sealed
   companions and missing content. The generated
   [package index](../package-index.md) links directly to each README;
   the root table links package directories or protected companions.
   Checked local links,
   manifest entrypoints and registered frontier item IDs.
4. Added the explanatory note in [frontier index](../frontier/README.md)
   identifying the separate Bark Research repository for the references
   to its prompts. Existing frontier design text is unchanged.

## Files changed

- `docs/adr/0001-*.md` through `0008-*.md`; six new
  `docs/runbooks/{serve,indexer,metrics,secret-scan,licence-gate,incident-template}.md`;
  existing `docs/runbooks/replay.md` unchanged.
- 46 unsealed `packages/*/README.md` files (45 new, API-client expanded);
  eight new `docs/packages/{auth,embedded,execution,launch,rewards,simulate,txbuilder,wallet}/README.md`.
- `scripts/package-readmes.mjs`, `scripts/package-readmes.synthetic.test.mjs`,
  `scripts/check-all.mjs`, `scripts/index.mjs`, `docs/verification.json`;
  generated `README.md` package table, `docs/package-index.md`,
  `docs/verification.md`, `docs/review/attack-surface.md`.
  `docs/privacy-data-map.md` records the new/changed source-only
  documentation evidence (nonstores; no user data read).
- `docs/frontier/README.md`, this handoff and generated
  `docs/handoff/INDEX.md`.

## Audit disposition and frontier TODOs

No audit finding assigned for remediation or newly closed by this
documentation prompt. All earlier status, reason and commit records
in [findings](../audit/findings.json), [FIX-STATUS](../audit/FIX-STATUS.md),
[WAVE2-STATUS](../audit/WAVE2-STATUS.md) and [OPEN](../audit/OPEN.md)
remain unchanged from `0019907`. No F16 audit remediation attempted.
AUD-016/F17 retains `571d010` per the KEEP decision and remains
frontier-review required; the runner market source is untouched.

| Audit ID | Status | Recorded commit(s) | Reason |
| --- | --- | --- | --- |
| AUD-016 | Frontier-required (unchanged) | 571d010; d008e1b | F17 KEEP; read-path residual addressed, keeper-facing market adapter awaits frontier review. |

Open TODO links: [registry](../frontier-todos.md),
[frontier seams](../review/frontier-seams.md),
[known gaps](../review/known-gaps.md),
[owner decisions](../frontier/decisions.json).
No new code stub or TODO test is needed for documentation; existing
frontier markers and all existing tests remain unchanged.
No protected path or region, owner decision, dependency, application,
provider behavior, transaction or money path was changed.

## Verification

Baseline from [prompt 77](wave3-77-f13-review-packet.md).
No workspace runtime or system test code changed. The new script tests
are independent of the compiled workspace runtime suite.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,686 / 3,551 / 135 / 0 | 3,686 / 3,551 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Package README script selftests | 0 / 0 / 0 / 0 | 3 / 3 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 53/53 | 54/54 |

The documented synthetic project-index/status example ran successfully
in a temporary directory, including an identical repeat. README gate,
generated index, local links, protected regions, frontier registry and
new synthetic script tests passed focused checks.

Exact runner verify command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Initial full command reached the aggregate selftest, where the
existing root-package-row mutation no longer matched the new direct
file link. Restored the unsealed package-directory link format in
the root table; the package index retains direct README links. No
existing test or expectation changed.

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Locked install, build, typecheck, workspace and system suites, all
19 offline E2E steps and all 54 aggregate gates passed. Both runtime
suites reported zero failures, skips and cancellations. The three
new README script tests passed, as did the existing mutation
selftest. The protected gate validated 89 regions and 12 whole-path
protections; the registry remains at 284 markers, and the privacy
data map contains 41 groups and 435 reviewed storage-evidence files.
The runner independently re-verifies and owns the commit/push.

## STOP notes

No STOP condition encountered. The companion README location preserves the
whole-package seals; the documentation itself is complete without
protected edits. Q01–Q17, F16 and F17 remain as previously recorded;
incident owners remain undecided (Q06). This prompt does not assert
independent review, production readiness or owner authorization.

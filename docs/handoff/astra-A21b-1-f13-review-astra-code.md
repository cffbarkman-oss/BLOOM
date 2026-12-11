# A21b-1 · Independent F13 review of Astra frontier code

Date: 2026-12-05

Disposition: pass-with-limitations — independent frontier review delivered with eleven open findings; G6 and the frontier part of G11 fail for closure, and source-contract regressions for effect/evidence-integrity findings need owning-team behavioral validation.

| Round-1 STOP | Round-2 treatment |
| --- | --- |
| A21 (original a29943a, rebased b4642a4): Astra authored code in the combined review scope, so could not independently review it. | Sol reviews only the Astra-authored footprint in the four authorized code path groups at 10197c7. Git subject prefixes and Prompt/Gate/Result trailers, shared-account provenance, and individual handoff authorship statements were checked. Excluded the explicitly Sol-authored F5 oracle and runner-only adaptation lines. A21b-2 independently covers the recon scope. |

## Steps and findings

1. **Scope:** 36 reachable Astra prompt commits, 23 with code changes in the named scope, zero Sol wave/recon-prefix changes in those paths. The review lists the commits, authorship evidence, exclusions and reproducible read-only commands. No branch or Git mutation.
2. **Source review:** inspected all eleven frontier implementation packages, the liquidity controller, apps/web and the 14 scripts/frontier files. Cross-checked the available Sol 77 packet and its six data-flow maps, prior handoffs, assumption and gate registers, audit dispositions and source-boundary/licence inventory. Assessed decision and cluster checks, key/log hygiene, exact arithmetic, boundary imports, provenance, replay and idempotency, with known limitations distinguished from findings.
3. **Eleven findings:** five medium, six low; two relate to synthetic money-moving models. Recorded severity, moneyMoving, source paths/lines, ownership, defensive regression criteria and suggested fixes in the review, appending to the existing findings.json-shaped F13 catalog without changing A21b-2's two records. Each finding has a separate NON-EXECUTED Markdown regression specification and manual command; these are not compiled or discovered by npm test. Ordinary metadata checks inspect benign synthetic artifacts; source-contract checks for sensitive invariants are static, not operational misuse sequences. No assertion failures from these new specifications are claimed and no code was fixed.
4. **Verdicts:** G6 **fail** for closure and G11 (frontier part) **fail** for release. Gate closure, owner/counsel confirmation and external audit are distinct from delivering this review. No production or funding approval. Existing gates remain open and no denied action is enabled.

[Review, scope and gate verdicts](../audit/F13-REVIEW-ASTRA.md) · [Combined finding catalog](../audit/F13-FINDINGS.json) · [Non-executed regressions](../audit/f13-repros/)

## Limitations and evidence needed

blocked: Behavioral reproductions of sensitive accounting and evidence-consistency defects are limited to non-executed defensive source-contract assertions. The owning prompts must provide independently validated invariant/property results against their corrected synthetic models before the findings close; no exploitation or operational reproduction is part of this review.

blocked: A02b's F1 implementation is absent at this head, as A22 already records. Supply the actual A02b implementation and its independent exact-arithmetic qualification for review; F2's candidate adapters do not replace it.

blocked: Native qualification (F6/F7/F8/F10/F15) and external G7/G8 review remain pending. Runner reports no devnet faucet SOL. Qualified licensed deployment/layout binding, independently observed finalized receipts and relevant external reviewer evidence are required. No synthetic or localnet artifact supplies that evidence.

decision-needed: Q01 Which exact representation and provider path may be approved? Require a written owner decision and independently checked F1/F2/F6/F7/F8 evidence, not a selected synthetic candidate.

decision-needed: Q03 Which fee and recipient-rate basis/settlement policy is approved? Require a versioned approved sheet and qualified F3/F5/F10 evidence.

decision-needed: Q05 Which counsel-approved eligibility, publication, terms and data schedules apply? Require approved scoped rules and independently verified effect and worker coverage.

decision-needed: Q08 Which operational database, isolation and restart contract is approved? Require an independently qualified durable multi-writer store and recovery evidence.

All seventeen owner decisions remain unanswered; none was selected by this review. G6 additionally requires Charlie to confirm the assumption register, and G11 requires Charlie's final signed release disposition. The review itself does not require answering the register; the decision lines above record unresolved dependencies of the assessed implementation, not new defaults. Other gate-specific owner decisions and external review requirements remain in their originating handoffs and the generated gate/status registers.

## Files and evidence labels

- `docs/audit/F13-REVIEW-ASTRA.md`, `docs/audit/F13-FINDINGS.json` (preserves recon rows).
- `docs/audit/f13-repros/F13-ASTRA-001.repro.md` through `F13-ASTRA-011.repro.md` (Markdown only, not executed).
- This handoff, generated `docs/handoff/INDEX.md` and generated `docs/frontier/STATUS.md`. Ran the assumption/gate register generator; no assumption value or gate status changed. The handoff and status generators recognize the split r2 prompt ID. Before runner commit the new hash is unknown/pending; the runner regenerates metadata after committing.

assumptions-invoked: none

Review evidence: static source inspection and existing offline verification only. The non-executed specifications use profile test, static source checks or existing synthetic fixtures labelled at their source and in the artifacts. No new seed or random run was selected. Existing tests retain their original source-defined seeds: A01 profile mutation uses 0xa501; A03b uses 0, 1, 42, 20261203, 2147483647; A04b uses 104729, 104759, 104761, 104773, 104779, 104789, 104801, 104803, 104827, 104831; A05b uses 13, 29, 20261203, 104729, 2147483647; A10b/A15/A17b use 20261203, 1, 42, 314159, 2147483647. The original A11 seed set and other suites remain as specified in their handoffs. No key bytes accessed, RPC reads made by the reviewer, signed-byte artifacts, devnet sends, real funds or mainnet activity. No qualification by localnet/synthetic results; a fixture that funds its own payout proves mechanics only. Review verdicts are independent of the existing test pass state.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3860 / 3725 / 135 / 0 | 3860 / 3725 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Baseline from [A21b-2](astra-A21b-2-f13-review-recon-code.md) and [A22](astra-A22-synthetic-e2e-composition.md). No test registrations changed. Initial clean installation, build, typecheck, workspace and system tests, and all 19 offline E2E steps passed.

Focused existing checks exited 0: `node scripts/check-frontier-boundary.mjs`, `node scripts/licence-check.mjs --check` (80 root/workspace/external packages, six vendored artifacts), `node scripts/frontier-gates.mjs`. A read-only catalog consistency check confirmed the two recon entries unchanged, eleven uniquely identified Astra records with valid schema fields and source-line bounds, and one linked Markdown-only specification for each. This was not an invocation of the regression specifications.

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The first full command passed install, build, typecheck, workspace runtime, system tests and E2E, then failed the aggregate selftest's URL-inventory subcheck because one non-executed specification named a different placeholder host. Used the existing allowlisted, non-resolving fixture hostname instead; no allowlist, guard or test changed. The URL inventory passed independently before retrying.

Final full verification exited 0 on Node v22.23.5. The observed standalone totals match the table: 3,860 tests, 3,725 passing, 135 TODO and zero failures; system 76/76, zero failures; E2E 19/19. All 58 repository checks passed, including the repeated system and workspace suites. No finding reproduction was executed. The generated status/index were refreshed after recording this result.

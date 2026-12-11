# Wave 3 — 60: Compliance plumbing

Date: 2026-12-04 (Stockholm). Branch `build/wave3-2026-12`, starting
commit `d757570` (prompt 59), worktree clean at entry. Runner owns the
single commit/push: `Prompt: wave3-60`. No Git writes.

## Steps completed

1. **Domain contracts:** created MIT, strict-ESM `@bark/compliance`, with
   no runtime dependencies or provider/storage integrations. Version 1
   of `EligibilityMatrix` has explicit synthetic provenance, matrix ID,
   approval/generation, source document hash, effective/expiry times
   and exact service/country/age-tier/verification-level rows. Domain
   generation and UTC epoch seconds are bigint; parsed JSON wire
   integers must be canonical decimal strings. `TermsVersion`,
   `PromotionRule`, `RetentionRule`, and read-only policy ports are
   reference contracts only, not actual legal terms, copy or schedules.
2. **Evaluation:** absence of a loader-validated matrix always denies
   with `matrix-unapproved`. Unknown/invalid context, non-synthetic
   deployment, invalid time, pre-effective/expired matrix, unknown axes,
   an unlisted axis combination, explicit denial and review-required
   all deny. An exact, explicitly permitted synthetic scope can pass
   only inside its half-open validity interval. The private result is
   marked synthetic, never a public, legal or financial authorization.
   Retention review remains `review-required` even with a typed rule;
   it cannot authorize collection, indefinite retention or erasure.
3. **Loader and fixture:** `loadEligibilityMatrix` validates exact
   parsed data fields, schema, synthetic identifiers, matching
   nonzero SHA-256-shaped source/document hashes, counsel role and
   fictional owner approval reference, canonical integers, ordered
   time bounds, closed dispositions and absence of duplicated scopes.
   Returns a detached deeply frozen snapshot; an unchecked structural
   copy cannot pass as loaded. Fixture
   `packages/compliance/test/fixtures/eligibility-matrix.synthetic.json`
   is explicitly synthetic, not legal advice or approval. Tests cover
   every evaluator branch and invalid loader inputs, including empty
   matrices, known axes with an unlisted combination, time boundaries
   and exact large integers, detached data and malformed records.
   No raw JSON parser, actual approval authentication or live policy
   activation/revocation is implemented.
4. **Read-only hook:** the existing support case-entry discriminator
   and projected `compliance-review-required` flag share the new
   `ComplianceReviewRequired` type via an erased import and pinned
   workspace dev dependency. Support is the only package defining the
   exact flag. The runtime replay/validator and existing financial
   behavior are unchanged; no other flags were invented or reclassified.
5. **Documentation:** [compliance plumbing](../compliance-plumbing.md)
   explains the synthetic-only predicate, narrower-than-F14 contract,
   review-required retention and all Q05 decisions still open. Updated
   workspace build/clean/test and typecheck references, lockfile and
   regenerated package/count/architecture/licence/registry inventories.

## Files changed

- `packages/compliance/{package.json,tsconfig.json,src/{index,types,policy,evaluate,retention,ports}.ts}`
  and `test/eligibility.synthetic.test.ts`, `test/fixtures/eligibility-matrix.synthetic.json`.
- `packages/support/{package.json,tsconfig.json,src/types.ts}` — type-only hook.
- Root `package.json`, `package-lock.json`, `tsconfig.json`.
- `docs/compliance-plumbing.md`, generated `README.md`,
  `docs/{architecture,package-index,state-of-the-project,frontier-todos,licences}.md`,
  `docs/research/bark-map.md`, this handoff and generated `docs/handoff/INDEX.md`.

No existing test changed, weakened, skipped or deleted; no external
runtime dependency, money maths, financial behavior, protected path or
protected region changed. F17 remains kept. Collaborators drafted
outside the worktree; their drafts were integrated here.

## Audit disposition and STOP notes

No audit ID was assigned or remediated; all original audit dispositions
in [findings](../audit/findings.json), [FIX-STATUS](../audit/FIX-STATUS.md),
[WAVE2-STATUS](../audit/WAVE2-STATUS.md) and the F16/F17 decisions remain
unchanged at `d757570`. No finding is newly closed or downgraded.

No STOP condition identified: the requested domain-only plumbing does
not require deciding a legal eligibility rule, country list or age
threshold. No real rule or threshold was selected. No protected
implementation is needed for this scope. The complete
[F14 design](../frontier/compliance.md), including approved scope,
evidence, terms/copy, revocation/current generation and trusted time
fencing, privacy retention/holds, and publication/effect integrations,
remains unresolved (Q05). The two explicit TODO tests and fail-closed
markers in
[evaluate.ts](../../packages/compliance/src/evaluate.ts),
[retention.ts](../../packages/compliance/src/retention.ts) and
[eligibility.synthetic.test.ts](../../packages/compliance/test/eligibility.synthetic.test.ts)
are recorded in the [frontier TODO registry](../frontier-todos.md) (175
markers). F13 independent review, real provider qualification and
production readiness remain unachieved. This prompt supplies only code
written and tests passing.

## Verification

Baseline from [prompt 59](wave3-59-sql-repository-parity.md). Added
24 workspace registrations (22 ordinary tests and two explicit TODOs).
Focused compliance and unmodified support suites passed after build.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,078 / 3,000 / 78 / 0 | 3,102 / 3,022 / 80 / 0 |
| Compliance | 0 / 0 / 0 / 0 | 24 / 22 / 2 / 0 |
| Support (included in workspace) | 60 / 57 / 3 / 0 | 60 / 57 / 3 / 0 |
| System (included in workspace) | 55 / 55 / 0 / 0 | 55 / 55 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 49/49 | 49/49 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build, typecheck, all 3,102 registered workspace tests (3,022
pass, 80 TODO), all 55 system tests, all 19 offline E2E steps and all
49 aggregate gates passed, including protected regions, frontier
boundary, secret scan and OpenAPI contract/compatibility. Zero failed,
skipped or cancelled runtime tests. `git diff --check` passed. The runner
independently re-verifies; no commit/push attempted.

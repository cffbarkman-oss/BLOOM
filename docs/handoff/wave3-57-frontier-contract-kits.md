# Wave 3 — 57: Frontier contract kits

Date: 2026-12-04 (Stockholm). Branch `build/wave3-2026-12`;
starting commit `fc1baab` (prompt 56). Worktree clean on entry.
Runner commit reference: `Prompt: wave3-57` (runner owns commit and push).

## Steps completed

1. **Abstract kits:** added F1 (curve), F3 (quote), F4 (lifecycle),
   F5 (ledger) `test-kit/index.ts` modules accepting the existing
   interfaces. The current interfaces do not represent all of the proposed
   richer contracts; each unavailable case reports vector-needed once its
   relevant seam is implemented. Used literal synthetic documented
   expectations (including exact rational witnesses, base-unit edge
   amounts and documented differences); no new monetary expectation or
   authoritative calculation. No provider, signing, final effects, or
   production store. F9/F10 design invariants constrain the claims and
   authority gaps, not additional implementation work.
2. **Stub runs:** the 32/53/52/16 F1/F3/F4/F5 cases report
   frontier-pending (153 total). Tests require every case and unique ID.
   Matching shared error identity, the F4 denial sentinel and actual F3
   boolean stub are distinguished from ordinary errors or false validators.
   Pending is not pass, unknown is not zero.
3. **Meta-tests:** deliberately wrong synthetic projections fail named
   assertions: incorrect opening/receipt, fee allocations, consent
   decisions, scalar difference/noncomparability, guard acceptance,
   unknown accrual evidence, zero-source allocation, invalid split and
   claim binding. Literal correct projections pass individual observable
   checks; missing fields stay vector-needed. No generic exception grants
   acceptance; untyped refusal evidence at explicitly unqualified or
   invalid inputs remains incomplete. All existing tests are unchanged;
   new full-contract acceptance TODO per frontier.
4. **Public development-only subpaths and source mapping:** exported
   `@bark/{curve,quote,lifecycle,ledger}/test-kit`; production root
   exports unchanged. [Contract kit guide](../frontier-contract-kits.md)
   maps every case to the source sections, limitations and usage. Extended
   the source-only package inventory renderer to recognize the exact canonical
   test-kit subpath without relaxing other out-of-src exports; regression test
   covers correct mapping and rejected alternatives. Regenerated index,
   counts, registry and handoff index.

## Files changed

- `packages/{curve,quote,lifecycle,ledger}/test-kit/{index,vectors.synthetic}.ts`,
  `test/contract-kit.synthetic.test.ts`, `package.json`, `tsconfig.json`
  in each package.
- `scripts/package-sections.mjs`, `scripts/package-sections.test.mjs`
  (explicit test-kit entrypoint support and validation).
- `docs/frontier-contract-kits.md`; generated `README.md`,
  `docs/{architecture,package-index,state-of-the-project,frontier-todos}.md`,
  `docs/research/bark-map.md`, `docs/handoff/INDEX.md`, and this handoff.

No existing test was changed, weakened, skipped or removed. No runtime
dependency, production implementation, money-moving region, protected path,
audit status or gate bypass changed. F17 remains kept, and the runner's
Git write restrictions were respected. Collaborators drafted outside the
worktree; their drafts were integrated and tested here.

## Audit disposition and STOP notes

No audit ID was assigned or remediated by this prompt; no finding is closed
or downgraded by these contract tests. All existing audit dispositions
remain unchanged; F13 independent review and F17 review remain required.

No STOP condition encountered. Missing expected values and missing interface
witnesses are the requested explicit vector-needed outcomes, not invented
oracles or completed frontier gates. The open full-acceptance TODOs are
[F1](../../packages/curve/test/contract-kit.synthetic.test.ts),
[F3](../../packages/quote/test/contract-kit.synthetic.test.ts),
[F4](../../packages/lifecycle/test/contract-kit.synthetic.test.ts),
[F5](../../packages/ledger/test/contract-kit.synthetic.test.ts);
see the [registry](../frontier-todos.md), now 169 markers, and the
[source mapping](../frontier-contract-kits.md#source-to-check-map).
Existing Q01/Q03 and dependent owner, independent review, F9/F10,
provider and durable-store qualification remain open. No frontier logic or
protected code needed to complete these abstract kits.

During iteration the curve meta-test count briefly lagged newly added
cases; corrected the count and reran the package suite. The index generator
initially rejected the new out-of-src entrypoint; explicit canonical
test-kit support and negative controls resolved this without bypassing
the index gate. Code written and tests passing are the only achieved
states; no independent review or production readiness is claimed.

## Verification

Baseline from [prompt 56](wave3-56-verify-ops-cli-supplychain.md)
at starting HEAD. Package suites were run following build, and the
source-only package index tests passed 5/5 (previously 4/4).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,010 / 2,941 / 69 / 0 | 3,029 / 2,956 / 73 / 0 |
| Curve | 53 / 50 / 3 / 0 | 58 / 54 / 4 / 0 |
| Quote | 85 / 72 / 13 / 0 | 89 / 75 / 14 / 0 |
| Lifecycle | 70 / 65 / 5 / 0 | 75 / 69 / 6 / 0 |
| Ledger | 55 / 47 / 8 / 0 | 60 / 51 / 9 / 0 |
| System (included in workspace) | 55 / 55 / 0 / 0 | 55 / 55 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 47/47 | 47/47 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5. Workspace totals
reconcile the prior verified baseline with the measured targeted package
deltas (19 new registrations, 15 passes and four TODOs); both workspace
executions succeeded. All new package suites had zero skipped or cancelled
tests. Build, typecheck, system suite, all 19 offline E2E steps and all 47
aggregate gates passed, including frontier boundary, commit scope, protected
regions, registry, audit regression map, secret/licence gates and the
OpenAPI compatibility gate. The runner independently re-verifies.

`git diff --check` passed; no existing tests or protected implementation
files changed.

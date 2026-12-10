# Wave 2 — 35: Frontier test harnesses

Branch: `build/wave2-2026-12`, starting commit `0693789` (prompt 34).
The worktree was clean on entry. This work adds development-only test drivers,
scripted synthetic observations, and a fixture transport format. It does not
implement or authorize any frontier policy, money movement, or provider integration.

## Steps completed

1. **F3 consent.** [`runConsentProperties(impl, seed)`](../../packages/quote/src/harness.ts)
   opens isolated synthetic review sessions and checks new attempt admission (not
   a replayed status). The deterministic generated cases exercise fresh review and
   replay, quote hash and each existing scope field, consent and quote expiry
   before/at/after the boundary, changed recipient/receipt (including rewritten
   presented hashes), exact aggregate debit limits and one-unit excess in each
   of two debit assets, attempt count and unknown retry history. The
   [self-tests](../../packages/quote/test/harness.synthetic.test.ts) use scripted
   responses, individually detect violations of the named properties and
   reject an always-deny control. No fee sheet, policy, durable store, or consent
   gate is implemented.
2. **F4 lifecycle.** [`runLifecycleProperties(impl, seed)`](../../packages/lifecycle/src/harness.ts)
   uses independent prefix facts and `fast-check` commands/modelRun with
   fixed boundary traces and generated interleavings across synthetic workers,
   launches, and conflict domains. Asserts no new conflicting effect while
   an attempt remains unresolved/mismatched, no graduation without an exact
   matching reconciliation of the named attempt, and no immediate or delayed
   release of protected principal in a departure prefix. It checks necessary
   safety conditions only, not whether an effect ought to be allowed.
   [Self-tests](../../packages/lifecycle/test/harness.synthetic.test.ts) invoke
   the unchanged fail-closed guards on legal candidate edges, reject scripted
   wrong models for each invariant (including wrong-step/launch reconciliation
   and delayed release), and require explicit observations.
3. **F5 ledger.** [`runLedgerProperties(impl, seed)`](../../packages/ledger/src/harness.ts)
   consumes complete synthetic observation frames after accrual, claim and
   identical claim replay: journal sides per asset/group, all fund-class
   balances, exact unpaid carry and paid witnesses, creator-share allocations
   and pending share, and actual effect occurrences. It checks conservation,
   nonnegative class values, exact accrued = carry + paid, one stable payment
   across replay, and creator-only allocation source and sum. The
   [self-tests](../../packages/ledger/test/harness.synthetic.test.ts) use
   literal frames (not an accrual/split/claim engine), both small and
   above-safe-integer base units, multiple assets, fractional carry, all named
   faults and omitted-witness cases. Exact cross-products compare witnesses
   without rounding or computing authoritative amounts.
4. **F2 recorded transaction transport.** [Format](../fixtures/recorded-tx.md),
   [JSON Schema](../fixtures/recorded-tx.schema.json),
   [synthetic example](../fixtures/recorded-tx.synthetic.json), and
   [offline validator](../../scripts/recorded-tx-check.mjs) cover program,
   slot, identified pre/post token balances, provider integer strings, source
   and licence note. The validator uses the schema's limited vocabulary plus
   filename and unique row identity checks. [Curve package tests](../../packages/curve/test/recorded-tx.test.ts)
   cover large exact strings, missing observations, malformed numbers,
   wrong shapes/provenance/marker/name and duplicate observations.
   Validation is shape validation only: no real captures, provider arithmetic,
   parity or settlement evidence.
5. **Registration.** Ran `node scripts/frontier-todos.mjs --write` (182
   markers), `node scripts/index.mjs` and `node scripts/counts.mjs --write`.
   All new harness sources and real-run TODO tests are in
   [the generated registry](../frontier-todos.md). The three TypeScript
   harnesses use the same development-only `./harness` subpath convention as
   `@bark/curve`; the production root imports remain unchanged. No dependencies
   were added.
6. **Mutation checks and repeatability.** The property suites each use 100
   seeded generated samples/histories, with explicit boundary cases;
   repeat runs compare the exact synthetic traces at the same seed and
   different seeds. Self-tests assert the named violation, not merely a
   generic exception. These are starter invariant suites, not the full
   future acceptance thresholds, provider parity, store races or independent
   oracle review in the frontier designs.

## Files changed

- `packages/{quote,lifecycle,ledger}/src/harness.ts`,
  `packages/{quote,lifecycle,ledger}/test/harness.synthetic.test.ts`,
  and their three `package.json` export maps.
- `docs/fixtures/recorded-tx.md`, `recorded-tx.schema.json`,
  `recorded-tx.synthetic.json`, `scripts/recorded-tx-check.mjs`,
  `packages/curve/test/recorded-tx.test.ts`.
- Generated `README.md`, `docs/architecture.md`, `docs/frontier-todos.md`,
  `docs/package-index.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md`, and this handoff.

No existing tests were changed, weakened, deleted or skipped. No
money-moving file, runtime dependency, production barrel export or
frontier implementation was changed. F17 remains kept as recorded in
prompt 14; `packages/runner/src/market.ts` was not touched.

## Open frontier and audit disposition

No audit ID was assigned to this prompt or remediated; all existing audit
findings/statuses remain unchanged. The new tests do not close any audit
finding. Real frontier runs are deliberately TODO:

- [F3](../frontier/fees-and-consent.md):
  [consent real-run TODO](../../packages/quote/test/harness.synthetic.test.ts)
  — Q03 and real atomic store/attempt evidence remain unresolved.
- [F4](../frontier/reconciliation.md):
  [lifecycle real-run TODO](../../packages/lifecycle/test/harness.synthetic.test.ts)
  — Q01, actual reconciliation and lifecycle authority remain unresolved.
- [F5](../frontier/claims-ledger.md):
  [ledger real-run TODO](../../packages/ledger/test/harness.synthetic.test.ts)
  — Q03 and the authoritative ledger adapter remain unresolved; existing
  `accrue` stub still throws.
- [F2](../frontier/curve-engine-and-final-fill.md):
  [recorded parity TODO](../../packages/curve/test/recorded-tx.test.ts)
  — Q01 and qualified field-wise provider/recorded evidence remain unresolved.
- [F13 independent review](../frontier/README.md#f13-independent-security-review)
  and all other open work stay in [the registry](../frontier-todos.md).

No STOP condition encountered. One test-only ledger TypeScript index
expression initially failed typecheck and was corrected; a local text
edit command used an unavailable Python alias and was retried with
`python3`. Collaborators prepared drafts in /tmp, not the worktree;
the prompt's own edits were integrated and exercised in numbered order.
No Git writes were attempted. This handoff claims code written and tests
passing only, not independent review or production readiness.

## Verification

Baseline runtime counts from the exact successful verification in
[prompt 34](wave2-34-api-contract-openapi-client.md); static source test
declarations regenerated from 2,508 to 2,542 (12 pre-existing dynamic
registrations). Node v22.23.5 / npm 10.9.9.

Targeted suites (registered / pass / TODO / fail): quote 85 / 72 / 13 / 0,
lifecycle 70 / 65 / 5 / 0, ledger 40 / 32 / 8 / 0, curve 53 / 50 / 3 / 0.

Exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Exit 0.** Install, build, typecheck, workspace and system tests, all
19 offline E2E steps, and all 29 aggregate gates completed successfully.
The runner independently re-verifies.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,520 / 2,437 / 83 / 0 | 2,554 / 2,467 / 87 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Offline E2E | 19/19 steps | 19/19 steps |
| Aggregate | 29/29 gates | 29/29 gates |

Runtime counts reconcile the previous verified baseline with the measured
targeted suite deltas (34 new registrations, 30 pass, 4 TODO, zero fail);
the full runner passed both workspace executions. There were no new skips
or cancellations. The pre-existing curve TODO and the new F5 stub run
are expected TODO failures, not unexpected failures.

`git diff --check` passed; the changed-path set has no intersection with
the audit's money-moving paths or runner exclusions.

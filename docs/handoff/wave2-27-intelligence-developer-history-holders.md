# Wave 2 — prompt 27: intelligence developer history and holders

Starting commit `2af3c41`, branch `build/wave2-2026-12`; worktree was clean.
The runner owns the single commit and normal push. No Git writes performed.
This handoff records local implementation and test evidence only, not
independent review or production readiness.

## Steps completed

1. Added explicit synthetic launch attribution to the projection replay:
   a launch event has a creator address and the envelope's launch block
   time. Conflicting launch observations fail closed. Current fee recipients,
   tax-exempt creators, first trades and wallet clusters do not establish
   launch attribution. The evidence reader uses the selected chain and
   commitment only, sorts by launch time and mint, and limits history to
   three by default (configurable 1–200 for the private synthetic read
   window). A target-token bundle uses a strict prior-launch cutoff and
   excludes the target mint. Every row has separate launch, graduation,
   recorded lifecycle abandonment, and last observed activity evidence.
   No observed history is unknown; an absent lifecycle record does not imply
   absence of abandonment. Graduation is the recorded stage, not settlement.
2. Added holder distribution with token-account coverage, a truncation
   flag, explicit snapshot/reference scope, optional resolved owner, five
   labelled account exclusion classes, and exact bigint supply fractions.
   The entire observed population is checked for conservation before
   exclusions. A capped snapshot never has complete account coverage,
   including when its observed balance equals total supply. Null or zero
   denominators cannot define a share. Exclusion class amounts and the
   unclassified remainder partition the measured amount exactly; the
   remainder is not asserted to be circulating supply or a non-infrastructure
   holder count. Classifications are snapshot-specific evidence.
3. Composed token bundles through the existing evidence layer with the
   existing market-intel risk-contribution adapter, holder distribution,
   creator launch history and selected projected venue facts. No detector
   calculation or scoring change. All new methods have ModelCards with
   the existing benchmark caveats: 282 labels (213 rug, 47 unclear,
   22 survivor), no established held-out validation or calibrated forecast.
   Holder rows in a bundle are bounded at 20; the holders route pages
   account rows separately. No unqualified prediction is promoted to fact.
4. Added `config/evidence.json`, PREFERRED planning placeholders (null
   per-method freshness limits, TODO Q09), validated parser/loader and
   explicit read-clock age. A supplied provisional limit distinguishes
   stale from fresh without dropping stale evidence; omitted/unknown
   clocks or future observation times have unknown age. Each nested
   fact keeps its independent provenance and age; no fabricated aggregate
   history/venue timestamp.
5. Registered and served the three GET routes under `/intel` with the
   existing exact `read` scope, shared rate limits and no-store responses.
   The injected private synthetic reader is required: 501
   `not_implemented` without it, otherwise explicit observed, unknown or
   unavailable evidence. Pagination is route/chain/commitment/subject
   scoped and bounded; the bundle grade is recomputed for its page.
   Snapshot totals and coverage are independent of page length.
   Bigint amounts/fraction terms serialize as decimal strings. Added
   route metadata to `docs/surfaces.json` and extended the generated
   route documentation and count gates.
6. Existing evidence lexical guard checks all new adapter values, keys
   and metadata. The HTTP read adapter additionally scans the whole
   response's keys and strings before serialization; prohibited
   verdict terms or subject identifiers are not echoed.
7. Added offline synthetic projection fixtures and 18 test registrations
   (17 passing, one frontier TODO) covering prior history/cutoff/order,
   independent lifecycle evidence, explicit launch attribution/conflicts,
   truncation/coverage, exact exclusion partition, impossible totals,
   null/zero denominator, snapshot/commitment scope, ModelCards/risk
   contribution output, age/staleness, all three routes, authorization,
   scoped pagination, serialized exact amounts and prohibited terms.
   The HTTP tests use in-process request/response fixtures, without
   listeners or network calls.

## Audit and frontier dispositions

Checked `docs/audit/FIX-STATUS.md`, `findings.json` and
`git log --oneline --grep AUD-131` before addressing the holder guard.

| ID | Disposition | Reason |
| --- | --- | --- |
| AUD-131 | Previously fixed (`a2424de`); remains fixed | No re-fix of existing market-intel code. New read adapter guards observed > total **before** exclusions; regression rejects it even if the excessive row is classified excluded. Reader marks the rejected observation unavailable, retaining its age. |
| Other audit IDs | Unchanged | No unrelated audit remediation or new audit closure in this prompt. |

- [F14 / Q05/Q09](../frontier/compliance.md): public and provider-backed
  developer-history/attribution policy and data admission not approved.
  [Fail-closed synthetic-only reader TODO](../../packages/evidence/src/intelligence.ts)
  and [FRONTIER-WORK F14 TODO test](../../packages/server/test/intel.synthetic.test.ts)
  remain open; no wallet-to-person linking. The existing public display
  cap/legacy history adapter is unchanged. The configurable window is
  for private synthetic reads only.
- [F4](../frontier/reconciliation.md): the existing
  [pipeline lifecycle finality boundary](../../packages/projection/src/pipeline.ts)
  remains null, with its existing TODO test. The new read path does not
  finalize a lifecycle transition, infer abandonment or grant authority.
- [F15](../frontier/README.md#f15-small-boundary-items): DAMM action-level
  circuit-breaker interpretation remains unavailable, as before; no
  inferred swap/exit availability from a venue identity.
- Q09: field sources, coverage/retention, cost, freshness thresholds,
  validation and calibration remain undecided. AstraSol remains the
  existing interface only; no provider requests or transport added.
- Q08: production datastore, source snapshot qualification and hosting
  are not implemented. [Frontier TODO registry](../frontier-todos.md).

## Files changed

- `packages/evidence/src/{developer-history,holders,intelligence,freshness}.ts`,
  `index.ts`, `modelcard.ts`; `config/evidence.json`.
- `packages/projection/src/{source,projection,pipeline}.ts` — explicit
  synthetic launch-record observation, without lifecycle or execution
  changes.
- `packages/api/src/routes.ts`; `packages/server/src/{server,index}.ts`,
  `src/routes/intel/read.ts`.
- `packages/server/test/fixtures/intel.synthetic.ts`,
  `test/intel.synthetic.test.ts`; the existing launchpad synthetic
  discovery fixture now supplies an unknown launch field in the extended
  track. No existing test was weakened, deleted, skipped or had its
  expectation changed.
- `docs/evidence.md`, `docs/projection.md`, `docs/surfaces.json`;
  `scripts/{counts,routes-doc}.mjs` and generated `README.md`,
  `docs/{architecture,claims,frontier-todos,package-index,routes,state-of-the-project}.md`,
  `docs/research/bark-map.md`, this handoff.

No protected audit money-moving path or explicit runner exclusion edited;
F17 KEEP `packages/runner/src/market.ts` untouched. No new dependency,
financial computation, transaction construction, signing, real keys,
secrets, provider calls, UI or detector scoring changes.

## Verification and counts

Baseline: [prompt 26's verified handoff](wave2-26-venue-read-decoders-migration-events.md).
The affected evidence/server/projection/API run passed: 294 registered,
288 pass, 6 TODO, 0 fail, 0 skipped/cancelled. The final source count
generator reports 2,307 top-level registrations (2,289 before); runtime
counts include the twelve existing loop-registered cases.

| Suite | Before | After |
| --- | --- | --- |
| Workspace (runtime registered) | 2,301 registered / 2,226 pass / 75 TODO / 0 fail | 2,319 registered / 2,243 pass / 76 TODO / 0 fail |
| System (included in workspace) | 38 registered / 38 pass / 0 TODO / 0 fail | 38 registered / 38 pass / 0 TODO / 0 fail |
| E2E offline | 19/19 | 19/19 |
| Aggregate offline gates | 27/27 | 27/27 |

The first affected build exposed literal readonly inference in exclusion
accumulators; corrected. A later affected build exposed heterogeneous Map
inference in the synthetic exclusion fixture; corrected. The following
affected builds and tests passed. No command failed three consecutive times.
The repository count, claims, routes and frontier registry generators were
run (163 frontier markers).

Final exact runner command:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

Final exact runner verification command exited **0**. All 27 aggregate
gates passed; the system suite registered 38 passing tests and the offline
E2E harness passed 19/19. Workspace runtime totals above use the verified
prior registration totals plus the 18 new test registrations confirmed in
the affected suite (17 passed, one TODO).

## STOP notes

None. All edits coordinated within this prompt; both supporting
agent reviews were read-only. Changed paths checked against the audit
money-moving inventory and explicit runner exclusions; `git diff --check`
passed.

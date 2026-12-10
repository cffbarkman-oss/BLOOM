# Wave 2 — prompt 23: harden gap sweep

## Scope and entry

Runner checkout: `build/wave2-2026-12`, `bbcc18f`. Worktree clean at entry.
Read all 00–05 harden notes, wave 1 00–13 handoffs and the wave 2 follow-ups
through 22, including the runner waiver that the harden loop stopped after 05.
Checked [FIX-STATUS](../audit/FIX-STATUS.md) and read-only Git history for
AUD-003/004/063/081/156 before modifying any related implementation.
Original medium fixes: `f428ee2`, `ab87cfb`, `0f4b216`; the label and runner
alias changes were applied in [prompt 17](wave2-17-audit-lows-decoders.md) and
[prompt 19](wave2-19-audit-lows-crosscutting.md) (low IDs are not rows in the
runner's original medium/high FIX-STATUS). Kept those implementations intact.
Reviewed [frontier designs](../frontier/README.md) as constraints; Q08 remains
undecided. F17 KEEP is untouched.

## Steps completed

1. Wrote the per-package file-store/codec/parser/harden-class inventory in
   [docs/wave1-hardening.md](../wave1-hardening.md), distinguishing wave 1
   scaffolds, harden work through 05, and later inherited audit fixes.
2. Extracted one dev-only strict file store contract
   (`packages/integration/test/store-contract.ts`) and exercised project,
   lifecycle, ledger, community journal, private preferences, support's public
   case store and the market listing repository. Each adapter registers one
   test; each runs all six contract cases: torn tail, persist-before-duplicate
   state, reload idempotence, alias isolation, corrupt-row diagnostics, and
   uncertain-write poisoning. Also checks an empty-store failure and a failed
   append behind an existing committed prefix. No disk store was invented for
   paper, harness, projection or memory-only watchlists. Applicable memory and
   read-only cases are pinned independently; existing harness seed and
   synthetic scenario tests remain. Strict journals refuse torn/duplicated
   persisted records; they never rewrite them. Project/lifecycle and adapters
   retain the last acknowledged detached reads after write failure as the
   existing tests specify; ledger denies reads too. Support preserves its
   existing sanitized diagnostic without raw parser causes.
3. Durability/validation defects corrected:
   - Project raw revision-envelope version metadata cannot round a fractional
     spelling into a valid integer; repeated envelope keys fail closed. Exact
     generic Number payload values (including fractional data) are retained.
   - Ledger binds a relative file path at open, keeps its strict replay/poison
     behavior, and checks integer JSON tokens before trusting parsed integer
     metadata; ledger config rejects negative zero and invalid UTF-8.
   - Private preference replay rejects malformed domain rows even when a later
     revision superseded them. The record fields and tuple id use existing
     write rules; no new identity or moderation policy.
   - Marketplace watchlist validates an actual dense array of nonempty ids
     and constructs its returned snapshot before publishing the replacement.
     The regression initially failed (a sparse input threw only after
     mutation); now rejects before state changes. Actual listing review
     failure/reopen tested with the existing project repository.
   - No uncovered defect in strict lifecycle log or public support replay
     required a production-code change. Market listing uses the existing
     generic repository; projection and harness reuse other stores.
4. Added bounded offline synthetic hostile-input tests to every explicit
   unknown JSON value parser (including internal-module exports) in scope.
   Verify wrong shapes, large strings, own reserved keys, unsafe integer
   values and signed base-unit strings as appropriate to the declared
   contract. Signed codec facts remain signed; generic free text and JSON
   serializers are not economic/domain validators. Hardened external-post
   reference inputs, paper rank dense arrays, and harness config/scenario
   parsing (closed enumerable fields, nested data and detached snapshots);
   no frontier policy or arithmetic changed. Raw-loader limitations outside
   the value parser contract are recorded in HG-03.
5. Added `scripts/migrations-check.mjs` to the CI/local aggregate gate:
   stable sequential unique names, conservative destructive statement check
   with trigger/revoke protections recognized, NUMERIC/TEXT base units and no
   FLOAT/REAL/DOUBLE types. Four existing reference SQL files passed the gate;
   14 synthetic selftest controls passed. No migration/DDL executed or edited.
   Updated gate metadata and generated [verification index](../verification.md).
6. Findings table, including remaining HG-01–03 with file locations, repro
   descriptions and reasons, is in [wave1-hardening.md](../wave1-hardening.md).
   No production datastore, physical-row recovery, policy decisions or
   authoritative effect logic added.

## Audit disposition

| ID | Result / evidence |
|---|---|
| AUD-003 | Already-fix semantics confirmed on the wave 1 strict store adapters; new failure/retry tests verify persist-first behavior and poison latch, no duplicate state ahead of successful write. |
| AUD-004 | Already-fix semantics confirmed, strict torn-tail refusal and unchanged bytes; read-only projection test keeps partial coverage. |
| AUD-063 | Already-fix semantics confirmed for strict reload, repeated reopen and persisted duplicate refusal; new raw version-token checks on project. |
| AUD-081 | New shared nested-input/read tests confirm alias isolation in the wave 1 stores; preference replay schema validation plus harness parser ownership fixed gaps. |
| AUD-156 | Same detached-fact contract, including projection source and market/watchlist; prior runner change unchanged. |
| HG-01–03 | Remain open with scope/contract constraints, see findings table. Remaining Q08 limitations explicitly not claims of authoritative durability. |

No existing test deleted, skipped, weakened, or expectation changed. All
fixtures added are fabricated, bounded and offline; new fixture files are
`.synthetic.`-named and records are marked synthetic where the existing closed
schema permits a marker. Temporary config fixtures intentionally conform to the
existing schema (which forbids extra fields). No runtime dependency added;
only existing workspace packages added as integration **devDependencies**.

## Changed files

- Generated counts/index: `README.md`, `docs/architecture.md`,
  `docs/package-index.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md`.
- Findings and handoff: `docs/wave1-hardening.md`, this file.
- Gate: `scripts/{check-all,migrations-check,selftest}.mjs`,
  `docs/{selftest.md,verification.json,verification.md}`.
- Integration: `packages/integration/{package.json,tsconfig.json}`,
  `package-lock.json`, `packages/integration/test/store-contract.ts`,
  `packages/integration/test/{store-adapters,market-store}.synthetic.test.ts`.
- Project: `src/repository.ts`, `test/repository.test.ts`,
  `test/hostile-input.synthetic.test.ts`.
- Lifecycle: `test/hostile-input.synthetic.test.ts`.
- Ledger: `src/{codec,config,integer-json,store}.ts`,
  `test/{config,store}.test.ts`, `test/hostile-input.synthetic.test.ts`.
- Community: `src/{preferences,types}.ts`,
  `test/{preferences-validation,hostile-input}.synthetic.test.ts`.
- Support: `test/hostile-input.synthetic.test.ts`.
- Market: `src/routes.ts`, `test/domain.test.ts`.
- Paper: `src/config.ts`, `test/ledger.test.ts`,
  `test/hostile-input.synthetic.test.ts`.
- Harness: `src/{config,runner}.ts`, `test/hostile-input.synthetic.test.ts`.
- Projection: `test/source.test.ts`, `test/hostile-input.synthetic.test.ts`.
- Curve and quote: `test/hostile-input.synthetic.test.ts` in each (tests only).

## Verification and counts

Baseline from [prompt 22](wave2-22-audit-analytics-chronology.md): 48 packages.
Generated source test declarations increased by 35, including 8 system tests;
all 73 pre-existing TODOs retained. The focused affected-package sweep
registered 410 / 385 pass / 25 TODO / 0 fail after corrections; the earlier
focused run pinned the watchlist regression red. Parser regressions across
the already-hardened curve and quote packages also passed.

The exact runner command exited **0**:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

| Suite | Before (prompt 22 verified handoff) | After |
|---|---|---|
| Workspace | 2,185 registered / 2,112 pass / 73 TODO / 0 fail | 2,220 registered / 2,147 pass / 73 TODO / 0 fail |
| System (included in workspace) | 29 registered / 29 pass / 0 TODO / 0 fail | 37 registered / 37 pass / 0 TODO / 0 fail |
| E2E offline | 18/18 | 18/18 |
| Aggregate offline gates | 26 | 27/27 |

Counts/prose regenerated by `node scripts/index.mjs` and verification
metadata by `node scripts/verify-index.mjs`; all gates passed including
SQL migrations, selftest, counts, registry, index, system, E2E, unit tests.

## Open frontier work and STOP notes

- [Frontier TODO registry](../frontier-todos.md) remains unchanged, notably
  [F4 reconciliation](../frontier/reconciliation.md), [F5 ledger](../frontier/claims-ledger.md),
  [F6 provider/transaction qualification](../frontier/meteora-raydium-transactions.md),
  [F14 policy](../frontier/compliance.md), and [F15 small boundaries](../frontier/README.md#f15-small-boundary-items)
  (paper calibration, support payment separation, qualified pause decode).
  Their existing fail-closed stubs and TODO tests remain intact. No TODO
  turned into implementation.
- No STOP condition. No Git writes, no forbidden money-moving paths (including
  runner market.ts), no UI, no network calls in new tests, no payment/fill/curve/
  migration computation, transactions/signatures, secrets or real keys.
- Code written and tests passing, **not** independent review or production
  readiness. Runner owns the single commit/push.

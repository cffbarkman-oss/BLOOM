# Handoff 02 — Curve types, config and property-test harness

**Result: DONE — code written, tests passing.** Not an independent implementation
review, financial validation, or production-ready engine. Configuration A is
PREFERRED planning values, not final. All six engine methods still fail closed.
No branch created or switched, staged changes, commits, or pushes; the runner
owns the commit on the current branch.

## Steps completed

1. **Scaffold:** created `@bark/curve` using the MIT `@bark/launch` package
   and tsconfig pattern; added workspace build, clean, test and root typecheck
   project wiring. Added `fast-check` as the sole new direct root devDependency,
   installed and locked it, and regenerated the package index. Added a smoke test.
2. **Planning config:** added `config/configuration-a.json` with all requested
   amounts, rates, decimal price strings and graduated-pool fee note. Explicit
   zero team tokens are the complementary planning allocation (not a default for
   missing data). Loader checks exact keys, required types, safe integer amounts,
   nonnegative individual rates, positive decimal strings, planning status and
   exact inventory conservation. It neither composes fees nor converts the
   quote equivalent to a chosen asset. Unknown/missing fields fail validation.
3. **Types:** defined unit-resolved bigint parameters, separate net/gross pool
   inventory and effective virtual/actual backing reserves, rational amounts,
   exact-input quote and result shapes, rounding, individual fee components,
   quote asset/decimals and final-fill adapter contract (TODO(Q01)). Unknown
   and unavailable fills are distinct from observed fills. No calculation or
   provider selection.
4. **Engine contract:** six requested methods on `CurveEngine`, with
   `StubCurveEngine` throwing `NotImplementedError("TODO(frontier)")` on every
   call. No curve calculation, transaction or provider operations implemented.
5. **Property harness:** deterministic fast-check cases plus boundary examples
   for floored output, buy/sell round trip, monotonic price, constant product,
   sale inventory, fee sum and recalibration. Exact rational comparisons use
   bigint cross multiplication. Immutable before-state snapshots, explicit
   test-domain requirements, positive-output round trips and gross/net inventory
   accounting avoid several vacuous passes. Harness is a separate test-only
   subpath, not in the runtime barrel.
6. **Tests and docs:** strict loader tests (including malformed/missing files),
   lossless rational tests, passing synthetic control and isolated fault cases
   for all seven properties. Additional faults check both sides of trades,
   changed supply, lowered net and insufficient/hidden gross coverage, plus
   the zero-output-only case. All six stub methods have fail-closed tests.
   The real-engine property test is a TODO which actually calls the stub and
   therefore fails closed until replaced. Wrote `docs/curve.md`, including the
   supplied hand derivation marked **derived, verify**, and the frontier
   integration instructions. Regenerated index/counts.

## Verification record

Origin specified by the prompt: commit `23e37ada`, 1,071 passing tests.
The actual starting checkout was `5714e10` (prompts 00 and 01 already committed
by the runner), with 36 packages. Ran the complete baseline verification there
before making changes. Each numbered step was followed by a successful
`npm run build && npm test` before moving to the next step.

| Step | Build | Registered | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS (36 packages) | 1,137 | 1,135 | 0 | 2 |
| 1 | PASS (37 packages) | 1,138 | 1,136 | 0 | 2 |
| 2 | PASS | 1,138 | 1,136 | 0 | 2 |
| 3 | PASS | 1,138 | 1,136 | 0 | 2 |
| 4 | PASS | 1,138 | 1,136 | 0 | 2 |
| 5 | PASS | 1,138 | 1,136 | 0 | 2 |
| 6 (final) | PASS | 1,157 | 1,154 | 0 | 3 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 36 package projects | PASS, 37 package projects |
| `npm test` | 1,137 registered / 1,135 pass / 2 TODO | 1,157 registered / 1,154 pass / 3 TODO |
| `npm run test:system` | 20/20 pass | 20/20 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 36 referenced package projects | PASS, 37 referenced package projects |

Final `npm install` succeeded (npm reported zero vulnerabilities);
the full final build, test, system, offline e2e, typecheck chain exited zero.
`node scripts/index.mjs --check`, compiled public entrypoint smoke checks for
`@bark/curve` and `@bark/curve/harness`, and `git diff --check` also passed.
No existing tests removed or skipped. Added 20 registered tests: 19 pass and
one explicit frontier TODO. There were zero failures, cancellations or skips
outside the TODOs. All seven invariant self-tests passed; they assert the
specific underlying failure label and counterexample/seed evidence rather than
merely accepting any exception.

## Licence and reuse choices

Before writing code, inspected existing workspace packages and MIT manifests,
including launch, solana and project, and searched for the requested engine and
property-test contracts. No existing reusable Configuration A contract or
property harness was found. The bounded check was well within ten minutes.

- Reused the existing MIT `@bark/launch` scaffold, not its fee or launch
  algorithms. The tiny local RoundingMode union is structurally compatible with
  `@bark/solana`; it is declared locally to avoid a new declaration/runtime
  dependency. Existing quote/fill models are venue-specific or Q01 placeholders.
  All named existing packages were present; none was rewritten.
- Chose the explicitly requested `fast-check` **MIT**, locked at 4.11.0.
  Its required transitive development dependency `pure-rand` **MIT**, locked
  at 8.4.2, is also marked dev-only by npm. Verified npm metadata and installed
  licence files; original notices remain with the installed packages, and no
  source is vendored or copied. Fast-check is only a root devDependency,
  accessible to the development-only harness entrypoint. No new direct external
  dependency besides fast-check and no runtime dependencies in the curve
  package manifest.
- New code is covered by the repository's MIT licence. No provider SDK or
  noncommercial, GPL, proprietary or other restricted source used.

## Open TODOs and conservative choices

| Question | Remaining work |
| --- | --- |
| Q01 | Provider, quote asset identity, both unit/decimal conventions, integer rounding, provider deductions, final-fill adapter evidence and actual provider admissibility constraints are unresolved. The planning quote equivalent is not implicitly SOL/lamports or any other asset. |
| Q03 | Fee composition, fee applicability, graduated-pool schedule and service-contribution/referral policy are not finalized. The supplied individual planning rates are not an authoritative fee sheet. |
| TODO(frontier), unnumbered curve mathematics | Solve Configuration A, verify the supplied hand derivation (virtual quote about 8,333.33 and virtual tokens about 1,066,666,667), verify terminal marginal price against opening pool ratio and actual backing, implement price/quote/threshold/recalibration, independently check exact reference maths, and replace the stub/fixture arguments of the real-engine TODO. |
| TODO(frontier), Q01 deduction domain | The harness currently tests a structurally feasible incremental deduction range from zero up to leaving one sale base unit. This is not a chosen provider policy or an assertion of actual provider admissibility. Frontier should explicitly parameterize provider-valid domains once known. Recalibration must increase gross coverage for new deductions, conserve supply and never reduce net pool tokens. |

The exact-rational witness is supplied by the engine; comparison is a
conformance check, not independent proof of its formula. The harness deliberately
contains no reference curve solver or fee implementation. The test accepts
explicit unit-resolved params; construction from planning values is left to
the frontier author after Q01. The real-engine test currently uses synthetic
params and the fail-closed stub, not a claim that any real engine has passed.

## Files changed

- Workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
- New `packages/curve/package.json`, `packages/curve/tsconfig.json`.
- New `packages/curve/src/index.ts`, `config.ts`, `types.ts`, `engine.ts`, `harness.ts`.
- New `packages/curve/test/scaffold.test.ts`, `config.test.ts`, `harness.test.ts`,
  `fixtures/engine.synthetic.ts` (last paths relative to the package test directory).
- New `config/configuration-a.json`, `docs/curve.md`.
- Generated package index/counts: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (also updated the passing/TODO counts).
- This handoff: `docs/handoff/02-curve-types-config-and-test-harness.md`.

No changes to pumpfun, pumpswap, txbuilder or execution, nor other existing
package source. No UI, real keys, secrets, wallets, mainnet operations,
provider calls, signing, transaction building, migration execution or
authoritative money-critical logic added. All fixture artifacts are clearly
synthetic; the test double uses scripted records only, not economic algorithms.
The end-to-end check was the default offline run.

## STOP notes and runner handoff

No STOP condition. One recoverable failure in the initial step 6 test gate:
fast-check v4 exposes the failing property assertion in `Error.cause` rather
than directly in the outer error message. Updated the self-tests to verify the
underlying invariant cause and retained the seed/counterexample check. The
re-run passed; added the malformed-file loader regression test and ran the gate
again successfully. No command failed three times. The final verification
chain passed, and the runner may commit the working tree as-is.

## Harden notes (Codex, 2026-12-04)

Reviewed prompt 02, its handoff and implementation commit `c896658`, the
subsequent history through `cedb560` and the hardening checkout `1eda02c`.
No later recon commit modified the curve package source or planning config;
later workspace additions retained the curve build/test wiring.

**Tests added (24; all existing tests retained):**

- `packages/curve/test/config.test.ts` (7): detached frozen data snapshots;
  rejection of non-JSON property descriptors and symbols; seeded bigint
  allocation partitions and off-by-one mismatches through the safe-integer
  boundary; independent rate endpoints and decimal strings outside Number
  precision; rejection of rounded fractional JSON numbers, duplicate decoded
  keys and malformed UTF-8; acceptance of exact integer literal forms.
- `packages/curve/test/harness.test.ts` (13): seeded scaled-rational comparison
  and malformed operands; equal-position price consistency (including different
  encodings of equal rationals); nonvacuous paid rounds and legitimate dust sells;
  seed, allocation, opening-position and buy-budget bounds; explicit unit
  evidence on initial and revised parameters; malformed quote witnesses,
  backing, fees, rounding, consumed input and sold states; full round-trip sell
  consumption, historical plus incremental deduction coverage, and immutable
  snapshots with both budget boundaries exercised. All engine responses are
  scripted synthetic test data, not economic algorithms.
- `packages/curve/test/types.test.ts` (4): public package/subpath exports and
  separation of the development harness; compiled negative type checks for
  bigint amounts, required units, gross/net inventory and backing, explicit
  deductions, quote side/rounding and distinct fill observations; positive
  explicit unknown/unavailable/observed evidence types; frontier stub rejection
  at zero inputs, large bigint inputs, both rounding modes, the terminal sold
  position and zero deduction.

**Bugs fixed (new regressions failed before fixes):**

- `packages/curve/src/config.ts:45–73,141–143`: reject fractional file literals
  that JSON parsing would round to integer/zero, and reject duplicate decoded
  field names instead of selecting the last value. Exact integer decimal and
  exponent forms remain accepted.
- `packages/curve/src/config.ts:86–89`: reject hidden or accessor-backed
  properties, keeping validation on plain enumerable data without invoking
  getters.
- `packages/curve/src/config.ts:131–139`: fatal UTF-8 decoding prevents invalid
  file bytes being silently replaced in otherwise valid strings.
- `packages/curve/src/harness.ts:25–35,103,153`: incomplete or malformed units,
  price witnesses and fee rates cannot pass a synthetic engine that ignores
  those fields (including recalibrated parameters).
- `packages/curve/src/harness.ts:125–127`: zero-debit-only buy sequences no
  longer qualify as paid positive-output round-trip coverage.
- `packages/curve/src/harness.ts:134–139`: identical sampled sold positions
  must have equal exact prices, not just nondecreasing responses.

**Documented-only / still open:** no money-critical bug required an
implementation fix. The file loader can inspect original JSON number/key
tokens, but the public value parser cannot recover evidence already lost by
an upstream JSON parse. The harness is still a finite floor-mode conformance
check against engine-supplied witnesses, not an independent exact pricing
oracle; it does not establish full rounding, backing or fee correctness, or
validate a provider's admissible deduction domain. Q01/Q03 and all original
frontier TODOs remain open. All six engine methods still throw the frontier
error, and the original real-engine TODO remains unchanged. `docs/curve.md`
now describes the tightened parser and harness contract.

**Verification:** `node scripts/index.mjs` refreshed the index/count prose.
`npm run build && npm test && npm run typecheck` passed across 47 packages:
1,600 registered (up from 1,576), 1,554 passing, 46 unchanged TODO, zero
failures/skips/cancellations. `npm run test:system` also passed 21/21.
No dependencies, money-moving code, secrets, Git writes or existing test
weakening. No STOP condition.

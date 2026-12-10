# Handoff 03 — Quote and disclosure types

**Result: DONE — code written, tests passing.** This is not an independent
implementation review, financial validation, or production-ready quote/consent
engine. Fee computation and consent consumption throw the explicit frontier
error; the validity predicate always denies. No branch created or switched,
staging, commit or push; the runner owns those operations on the current branch
(the checkout's `.git` is read-only).

## Steps completed

1. **Scaffold:** created MIT `@bark/quote` following the launch package
   manifest and TypeScript project pattern. Wired root build, clean, test and
   typecheck references, installed the workspace link and regenerated the
   package index. Added a package smoke test. Reused order-entry and execution
   as type-only workspace development dependencies.
2. **Types and JSON schemas:** defined explicit asset/decimal identity,
   bigint amounts, exact fractional witnesses, quote, disclosure, consent,
   scope, expiry, per-asset debit/receipt and aggregate retry bounds. The
   waterfall has all nine category keys for every route; costs independently
   represent actual cost, potential cost and recoverable reserve. Creation has
   separate payer, gas, reserve and minimum requirements. Added draft 2020-12
   quote, disclosure and consent wire schemas with shared definitions and
   decimal-string bigint encoding. No fee schedule, composition, or authority
   implied by these shapes.
3. **Structural disclosure:** `validateDisclosure(unknown)` returns path and
   message for missing/malformed required fields including nested fields.
   Creation requires its additional fields. The curve path explicitly describes
   graduation funding from buyers over time, not an upfront creator debit.
   `createDisclosure` throws on incomplete input, otherwise returns a detached,
   immutable branded snapshot. Presence and shape only: no amount comparisons,
   economic validity, time evaluation, consent check or interpretation of
   cancellation/recovery conditions. Tests independently delete and null each
   required field in the fully populated synthetic disclosure, and cover
   missing fields together, unknowns, conditional creation fields, malformed
   types and unusual object/array shapes.
4. **Hash:** canonical JSON recursively sorts keys, preserves array order and
   encodes bigint as decimal strings, rejects non-JSON data instead of dropping
   fields, and fingerprints the full quote via built-in SHA-256. Tested actual
   digest, deterministic ordering (including integer-like keys), exact large
   bigints, all individual quote-field leaves, optional presence, unknown
   versus known, and order sensitivity. This is only a fingerprint.
5. **Interfaces:** `FeeSheetProvider` (Q03) supplies versioned evidence
   references; `QuoteSource` (Q01/Q09) returns explicit observation states.
   `FakeQuoteSource` consumes caller-supplied labelled synthetic records,
   returns a detached synthetic result or unavailable, and never calls a
   provider or computes a quote.
6. **Fail-closed stubs:** `computeWaterfall`, `consumeConsent` throw
   `NotImplementedError("TODO(frontier)")`; `isConsentValid` always returns
   false, even for a complete-looking synthetic consent. Added ordinary tests
   for all three stubs and twelve pending TODO tests (fee composition and each
   required consent/authority rule).
7. **Documentation and final checks:** `docs/quote.md` lists all required
   review fields, curve reserve policy, wire format, unknown semantics,
   provider scope and frontier boundaries. Added schema regressions for
   local ref resolution, required fields and creation conditions,
   decimal-string format and consent scope/state. Tightened wire numeric
   string matching, and ensured extra properties on a fake fixture cannot
   relabel its result as observed. Added regression for that case.
   Regenerated counts and updated passing/TODO prose.

## Verification record

Prompt's originally specified baseline: commit `23e37ada`, 1,071 passing
tests. The actual starting checkout was `c896658` (prompts 00–02 already
committed on the current branch), 37 package projects. Ran the complete
baseline verification there before writing code. Each numbered step was
followed by `npm run build && npm test` with its successful gate before
moving to the next step.

| Step | Build | Registered tests | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS (37 packages) | 1,157 | 1,154 | 0 | 3 |
| 1 | PASS (38 packages) | 1,158 | 1,155 | 0 | 3 |
| 2 | PASS | 1,158 | 1,155 | 0 | 3 |
| 3 | PASS | 1,173 | 1,170 | 0 | 3 |
| 4 | PASS | 1,179 | 1,176 | 0 | 3 |
| 5 | PASS | 1,183 | 1,180 | 0 | 3 |
| 6 | PASS | 1,198 | 1,183 | 0 | 15 |
| 7 (final) | PASS | 1,203 | 1,188 | 0 | 15 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 37 package projects | PASS, 38 package projects |
| `npm test` | 1,157 registered / 1,154 pass / 3 TODO | 1,203 registered / 1,188 pass / 15 TODO |
| `npm run test:system` | 20/20 pass | 20/20 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 37 referenced package projects | PASS, 38 referenced package projects |

Final `npm install` succeeded (npm reported zero vulnerabilities).
The full final build, test, system, offline e2e and typecheck command
chain exited zero. `node scripts/index.mjs --check`, compiled
`@bark/quote` public entrypoint smoke checks and `git diff --check`
passed. Added 46 registered tests: 34 passing tests and 12 explicit frontier
TODOs. No existing tests removed or skipped; no failures, skips or
cancellations outside TODOs.

Supplemental offline schema verification: used the environment's already
installed MIT Python `jsonschema` 4.19.2 and a local schema registry (not
a repo dependency), on a temporary explicitly synthetic canonical wire
record. All three schemas passed the draft 2020-12 meta-schema check and
accepted their positive sample. Removing each independently required
field rejected 179 quote cases, 179 disclosure cases and 14 consent
cases, including nested fields; an additional consumed-state check
rejected missing `consumedAt`. The noncreation disclosure/quote retry
bound distinction, curve funding condition and rejection of a trailing
newline on a wire bigint were also verified. No remote schema retrieval.

## Licence and reuse choices

Before writing code, inspected the MIT workspace manifests and existing
orderentry, execution, launch, costs, project and curve contracts, plus
searched for existing JSON schema, quote/consent or canonical serialization
helpers. The bounded search was within ten minutes; no matching existing
complete validator or canonical quote hash implementation was found.

- Reused the MIT `@bark/launch` package scaffold and strict ESM workspace
  compiler pattern. All listed existing packages were present and none
  was rewritten.
- Reused MIT `@bark/orderentry`'s existing `Quote` freshness fields and
  `Preview` type, and MIT `@bark/execution`'s `Rejection` type through
  type-only imports. No runtime calls to those packages and no copying
  or reimplementation of existing fee/entry/gate algorithms. The two
  local development dependencies are required for declaration resolution
  in the workspace; standalone publication would require supplying these
  declaration dependencies. No new runtime dependencies.
- Local exact-fraction and asset-denominated amount types are consistent
  with the previous curve and project contracts, without introducing a
  provider or extra dependency. New code and schemas are covered by
  the repo's MIT licence. SHA-256 uses Node's built-in `node:crypto`.
- The supplemental schema check used the installed MIT `jsonschema`
  validation library without installing, vendoring or copying it. Its
  installed notice was checked. No external SDK, noncommercial, GPL,
  proprietary, or otherwise restricted source copied.

## Open TODOs and conservative choices

| Question | Remaining work |
| --- | --- |
| Q01 | Decide provider, quote asset identity and rounding conventions, adapter evidence/request format, and the actual provider-valid quote constraints. No currency is assumed. |
| Q03 | Finalize versioned fee sheet terms, applicability, full route waterfall and composition, service contribution/referral policy, fractional rounding, fees/debit/asset accounting, gas and reserve treatment. Implement the throwing `computeWaterfall` stub only after review. The versioned evidence reference is a placeholder, not a fee schedule. |
| Q09 | Resolve source/routing-specific quote contracts. The prompt supplies this number for `QuoteSource` but the checkout contains no additional decision details; no provider or routing decision invented. |
| TODO(frontier), consent (no question number supplied) | Implement binding to quote hash, explicit scope, expiry and single atomic use; fresh review after economic-term/recipient changes; consumed consent cannot be reused; enforce aggregate retry attempts and debit bounds; support cases, subscriptions and wallet connection provide no trading authority. Replace `consumeConsent`/`isConsentValid` stubs and convert the named TODO tests to substantive enforcement tests. |

Action and route labels are initial data labels, not a market/product
permission list. Source quotes require the aggregate retry bound for all
actions; other disclosures may omit creation-only fields if not creating.
Known zero and explicitly empty lists are distinct from missing or
`"unknown"`. Required structural fields are not defaulted. Fee/cost,
freshness and certain other observations explicitly admit unknowns; those
do not establish operational completeness or safety. Money checks literally
only check bigint shape, so negative values and zero denominators are
not an assertion of economic validity. The future policy must validate
them, not rely on this validator. Wire strings are deliberately equivalent to
their bigint values under canonical JSON; do not hash arbitrary untyped
input as authority. Source adapters and wire parsing/coercion are not provided.

## Files changed

- Workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
- New `packages/quote/package.json`, `packages/quote/tsconfig.json`.
- New `packages/quote/src/types.ts`, `disclosure.ts`, `hash.ts`,
  `interfaces.ts`, `stubs.ts`, `index.ts` (remaining source paths relative
  to package src).
- New `packages/quote/schemas/quote.schema.json`,
  `disclosure.schema.json`, `consent.schema.json` (remaining schema paths
  relative to package schemas).
- New `packages/quote/test/scaffold.test.ts`, `disclosure.test.ts`,
  `hash.test.ts`, `interfaces.test.ts`, `stubs.test.ts`, `schemas.test.ts`,
  `fixtures/quote.synthetic.ts`, `fixtures/consent.synthetic.ts` (remaining
  test paths relative to package test).
- New `docs/quote.md`.
- Generated index/count files: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (also passing/TODO prose).
- This handoff: `docs/handoff/03-quote-and-disclosure-types.md`.

No changes to existing package source, signing, wallets, txbuilder or
networks, no UI, no real keys/secrets, no transaction or mainnet operations,
no authoritative fees, curve, reserve, claims, trading, or consent logic.
Fixture records carry `"synthetic": true` and their files contain
`.synthetic.` in the filename. All provider work is interface-only.

## STOP notes and runner handoff

No STOP condition. One recoverable failure at the initial step 1 test gate:
the existing index generator writes the README table, then may overwrite it
with its stale pre-table content when updating the prose test count. Ran
`node scripts/index.mjs` a second time, and reran the build/test gate
successfully. Subsequently regenerated twice when test counts changed.
No command failed three times, no requirement needed a forbidden capability,
and no unresolved issue prevents this scaffolding from satisfying its scope.
Final verification passed; runner may commit the working tree.

## Harden notes (Codex, 2026-12-04)

Reviewed prompt 03, its handoff, implementation commit `6406744`, and later
history through `cedb560` and hardening checkout `bf2700c`. No later commits
changed `packages/quote` or `docs/quote.md`; workspace additions retained
the quote build/test wiring.

**Tests added (30; all existing tests retained):**

- `packages/quote/test/disclosure.test.ts` (7): all 35 action/route pairs and
  conditional creation fields; known zero, empty lists and explicit unknown
  evidence versus missing fields; safe-integer boundaries across all number
  leaves; exact signed bigint values through 256 bits and rejection of coerced
  money fields; combined malformed list/optional-field diagnostics; detached,
  recursively frozen, repeatable snapshots.
- `packages/quote/test/hash.test.ts` (7): 100 seeded property runs for nested
  wire round-trips, ordering and canonicalization idempotence; Unicode and
  escaped keys, null-prototype records and frozen data; adjacent large bigint
  amounts and fractional witnesses; unknown/empty/known-zero fingerprints;
  malformed nested arrays and cycles, custom array instances, and explicitly
  undefined optional fields.
- `packages/quote/test/schemas.test.ts` (7): all bigint wire fields and
  noncanonical spellings, safe-integer numeric fields, closed nested records,
  fee/cost alternatives and debit lists, conditional curve-creation shape,
  consent hash boundaries, nonblank text and action/route labels. These are
  schema-contract tests, not a full JSON Schema implementation.
- `packages/quote/test/interfaces.test.ts` (4): empty source unavailability,
  exact idempotency-key lookup across distinct synthetic records with large
  bigint/unknown evidence, concurrent copy isolation, conflicting duplicate
  keys and rejection of non-true fixture labels.
- `packages/quote/test/stubs.test.ts` (3): unknown/unavailable fee sheets,
  independently unknown consent evidence, repeated calls with both use states;
  exact frontier errors, denial and unchanged supplied data.
- `packages/quote/test/types.test.ts` (2): public package exports, compiled
  negative type assertions for monetary units, evidence, review branding,
  creation/retry fields and consent state/scope; positive noncreation
  disclosure and synthetic quote contracts.

**Bug fixed:** `packages/quote/src/hash.ts:34–36`: canonical JSON now rejects
non-plain array instances instead of silently normalizing an exotic object,
consistent with its documented plain-data contract. The custom-array
regression failed before the three-line fix and passed afterward. No other
production code changed.

**Documented-only / still open:** no money-critical defect required an
implementation fix. Disclosure validation remains strictly structural (it
may normalize valid own array data in its detached snapshot), not economic
admissibility or approval. Wire parsing/coercion, provider request binding,
applicability, exact fee composition/rounding, and consent scope, expiry,
single-use and aggregate retry enforcement remain the original Q01/Q03/Q09
and frontier TODOs. Canonical hashing is a fingerprint, not authority; wire
bigint/string equivalence is intentional. The fake source is still a scripted
synthetic test double. All three frontier stubs and all 12 quote TODO tests
are unchanged.

**Verification:** `node scripts/index.mjs` refreshed the package index and
count prose; `node scripts/index.mjs --check` passed. Full
`npm run build && npm test && npm run typecheck` passed across 47 packages:
1,630 registered (up from 1,600), 1,584 passing, 46 unchanged TODO, zero
failures/skips/cancellations. Quote tests rose from 46 to 76 registered.
No integration/API/system test changes; system tests are included in the
full `npm test` gate. No dependencies added, existing tests weakened, Git
writes, secrets or money-moving logic. No STOP condition.

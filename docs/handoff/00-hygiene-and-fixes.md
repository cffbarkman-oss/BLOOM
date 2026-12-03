# 00 — Hygiene and fixes

**Date:** 2026-12-03. **Baseline:** `23e37ada` (35 workspaces, 1,071 passing tests).
**Branch:** `build/recon-goal-loop-2026-12` (existing checkout, unchanged).
**Status:** code written and tests passing. This is not independent review, production readiness,
a live-chain validation, or a decision to use pump.fun. Q01 remains undecided.

## Steps completed, in order

1. **Typecheck:** added the root solution `tsconfig.json` referencing all 35 workspace projects,
   matching the existing build graph. `npm run typecheck` now succeeds; no package compiler
   options or source code were changed for this step. Build and full tests passed (1,071/1,071).
2. **Environment:** added `.env.example` with empty placeholders, unignored that exact file while
   keeping `.env`/`.env.*` ignored, and mapped every current application, CI, host and test env
   reader in `docs/env.md`. Provider credentials are explicit constructor options (not direct
   environment reads); existing absent/empty-key `VenueAuthRequiredError` guards and server typed
   `unauthorized` response remain intact. No placeholder is substituted for a key. Fetcher config
   still refuses missing URL/address, before constructing a client. No `.env` secret file or
   provider key was created/read. Build and full tests passed (1,071/1,071).
3. **Pump.fun drift (BR-2026-12-01-015):** accepted the historical 49/166-byte BondingCurve and
   1,088-byte Global layouts and the reported 206/1,104-byte extensions. Decoded the appended
   Global `min_configurable_creator_fee_bps` and `block0_tax_bps` at 1,088/1,096 and curve
   `created_at_slot` and `tax_exempt_creator` at 166/174 as data only. The variable-length trade
   event prefix now supports absent/present `quote_transfer_fee` and `block0_fee`, with future
   trailing bytes retained. Null denotes unavailable extension data; observed zero remains zero.
   Partial known extensions, bad discriminators and incomplete known prefixes are refused. New
   synthetic fixtures assert full known-length consumption, field values, future tails, missing
   versus zero, and malformed lengths; existing captured assertions were retained and extended.
   Historical constants are preserved for compatibility, with separate current account lengths.
   The only change in `curve.ts` is the requested Block 0 tax TODO comment; no quote, fee or
   settlement arithmetic changed. Build and full tests passed (1,080 registered, 1,079 pass,
   one TODO, no failures).
4. **Meteora:** extracted only Pool / VirtualPool and their recursively needed fixed-width struct
   definitions from the MIT SDK IDLs, preserving explicit padding, account discriminators and
   the original MIT notice. `node scripts/meteora-offsets.mjs` walks these fields from the
   discriminator; tests compare every decoder offset, account size and discriminator with the
   independently derived output. The derived sizes are 1,112 bytes for DAMM v2 and 424 for DBC;
   all previously pinned decoded-field offsets match. The source now cites the MIT SDKs rather
   than the noncommercial program repos. The DAMM IDL describes `pool_status`, not a
   circuit-breaker bitmask, so the latter is explicitly TODO, not inferred. The existing captured
   and synthetic decoder assertions still pass. Build and full tests passed (1,083 registered,
   1,081 pass, two TODO, no failures).
5. **Helius:** updated the dated paid-plan terms and modelled overage to $5/M credits; Developer
   $49/10M (gRPC devnet only), Business $499/100M and Professional $999/200M (gRPC devnet/mainnet).
   Mainnet gRPC access and the RPC allocation are one subscription, not a separate $400 streaming
   line. The $400 Professional 5 TB data add-on is optional and not automatically included.
   Equal-cost tier boundaries prefer the larger credit allocation. The profile supplies RPC call
   counts, not metered credits, so the one-credit-per-call assumption is stated and overage is
   labelled estimated. Streaming traffic consumption remains unavailable, not priced as zero;
   the total only covers modelled usage. Non-finite RPC usage is rejected. Updated directly
   affected cost documentation and research-map claims; replaced obsolete pricing assertions
   with dated tier/overage and eligibility assertions and added boundary/missing-data tests.
   Build and full tests passed (1,087 registered, 1,085 pass, two TODO, no failures).
6. **Project state:** refreshed counts and verification instructions, and replaced the claim that
   no detector had been scored with the reproducible partial matrix and its caveats: 282
   rule-based labels, 235 decidable, 172 scored (only 14 survivors), 63 unavailable/non-randomly
   unscored, 27 untimed early rows, cohort-dependent owner-count performance, and no completed
   human audit. The numbers are not independently validated accuracy or an indication of safety.
   Final typecheck, build and full tests passed (1,087 registered, 1,085 pass, two TODO, no failures).

## Verification record

The checkout already had its development dependencies installed. No new packages, runtime
requirements or lockfile changes; no install was needed. Build and full tests were run after
**each** numbered step, in order. Test-count prose and the package index were regenerated via
`node scripts/index.mjs` whenever tests were added (the `npm test` pretest checks these artifacts).

| Step | `npm run build` | `npm test` total | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | pass | 1,071 | 1,071 | 0 | 0 |
| 2 | pass | 1,071 | 1,071 | 0 | 0 |
| 3 | pass | 1,080 | 1,079 | 0 | 1 |
| 4 | pass | 1,083 | 1,081 | 0 | 2 |
| 5 | pass | 1,087 | 1,085 | 0 | 2 |
| 6 | pass | 1,087 | 1,085 | 0 | 2 |

| Command | Baseline | Result in this checkout |
| --- | --- | --- |
| `npm run typecheck` | TS5083 (reported missing root config) | PASS at step 1 and final; all 35 projects |
| `npm run build` | baseline build expected green; first measured after step 1 | PASS after every step, all 35 projects |
| `npm test` | 1,071/1,071 pass; reproduced at steps 1 and 2 | PASS: 1,087 registered, 1,085 pass, 0 fail, 2 TODO, 0 skipped/cancelled |
| `npm run test:system` | 20 reported in `docs/recon/resume-checkpoint.md` | PASS: 20/20, 0 fail (already included in full suite) |
| `node scripts/e2e.mjs` | 18 offline steps in `docs/e2e-golden.json` | PASS: 18/18 dry-run steps |

Final required chain `npm run typecheck && npm run build && npm test` exited 0. The system and e2e
commands ran on the final code, before the docs-only step 6. The suite grew by 16 registered tests
(14 additional passing tests and 2 explicit TODOs); no existing test was removed or skipped.
`node scripts/meteora-offsets.mjs`, `node scripts/map-check.mjs --check`,
`node scripts/urls-check.mjs`, and `git diff --check` also succeeded. No live e2e mode, RPC calls,
real private keys, live signing or mainnet transactions were used for the work. Existing offline
test scenarios (including synthetic authentication/cryptographic fixtures) ran unmodified outside
the named hygiene packages.

## Licences and reuse choices

- **Root configuration and env documentation:** existing TypeScript project-reference tooling
  (already installed, Apache-2.0), Node environment access and repository MIT `@bark/venues`,
  `@bark/auth` and `@bark/server` error/credential contracts meet the need; no external source was
  copied and no dotenv or schema dependency was introduced.
- **Pump.fun:** checked the official [pump-public-docs repository](https://github.com/pump-fun/pump-public-docs)
  and its GitHub repository metadata on 2026-12-03 (`license: null`; no licence grant found).
  Did not copy its IDL text/code. The new byte-layout facts are from the supplied BR-2026-12-01-015
  report; retained the existing MIT `@bark/solana` bounds-checked `ByteReader` and existing
  pumpfun decoder code rather than adding a library. New fixture bytes are arbitrary/synthetic,
  marked `"synthetic": true` in `decoder-drift.synthetic.ts`. No new real-chain evidence.
- **Meteora:** explicitly preferred the published MIT SDK npm packages
  `@meteora-ag/cp-amm-sdk@1.5.1` (cp_amm IDL 0.2.5, matching SDK revision
  `4cff9b347e2c34e18a92f9f03e882fd326dd592a`) and
  `@meteora-ag/dynamic-bonding-curve-sdk@2.0.1` (DBC IDL 0.2.2, matching SDK revision
  `2d9bd8864221eb4edac6ba248ea3389bcf265e1c`). Both tarball notices are identical, MIT,
  copyright 2026 Meteora; retained verbatim in `packages/bags/idl/LICENSE`. Npm metadata omitted
  `gitHead`, so the full IDLs extracted from the tarball source maps were byte-compared with the
  public SDK IDLs at those matching commits and manifests verified. This establishes the matching
  source layout, not independently attested build provenance. Excerpt paths, source-map paths,
  SHA-256 and npm integrity hashes are in `packages/bags/idl/README.md`. No code or IDL was taken
  from the noncommercial program repositories; no SDK was added as a runtime dependency. The
  offset walker is a local fixed-width script, not a general Borsh or C-layout implementation.
- **Cost model:** reused the repository MIT `@bark/costs` / `@bark/embedded` model. Published
  numerical facts from Helius [plans](https://helius.dev/docs/billing/plans) and
  [additional credits](https://helius.dev/docs/billing/additional-credits), snapshot checked
  2026-11-23 per the supplied report, rechecked 2026-12-03: the plan table and credit-price page
  match the supplied numbers. The current plans-page FAQ separately says $500 for 5 TB, while
  its table says $400; retained the explicitly requested dated $400 table snapshot, not a claim
  about a live invoice. No provider code copied; no new library required.

## Open TODOs, unresolved evidence and limits

| Question | Remaining work / evidence needed |
| --- | --- |
| Q01 (undecided) | Pump.fun stays a reference venue. `TODO(frontier)` and a TODO test leave Block 0 tax out of authoritative quotes; the new fields are observed data only. Do not implement tax, fee or curve changes in hygiene work. |
| Unassigned (no question number supplied) | DAMM v2 circuit-breaker bitmask: the MIT IDL does not specify one; await a documented layout. TODO comment and TODO test; do not treat missing bitmask evidence as a safe pool. |
| Unassigned (labels) | The blind 30-record human audit, complete scoring of the 63 unscored decidable records, and real-world validation remain outstanding. Rule-based labels and missing evidence are not ground truth. |
| Unassigned (costs) | Metered credit costs require method mix, traffic volume, billing limits and actual agreement; the Helius estimate uses a one-credit-per-call assumption and excludes unavailable traffic. The pre-existing sender estimate above published tiers is marked negotiated, not a real price; changing that unrelated model contract is outside this fix. |

The pre-existing legacy v1 pump curve placeholder fields and unrelated legacy event-layout details
were not modified; new extension fields explicitly represent missing evidence with null. No
production readiness or independent review is claimed.

## Files changed

- Step 1: `tsconfig.json`.
- Step 2: `.gitignore`, `.env.example`, `docs/env.md`.
- Step 3: `packages/pumpfun/src/accounts.ts`, `events.ts`, `programs.ts`, `curve.ts` (comment only);
  `packages/pumpfun/test/accounts.test.ts`, `events.test.ts`, `curve.test.ts`, `decoder-drift.test.ts`,
  `packages/pumpfun/test/fixtures/decoder-drift.synthetic.ts`.
- Step 4: `packages/bags/src/index.ts`, `packages/bags/idl/LICENSE`, `README.md`,
  `cp-amm-pool.json`, `dbc-virtual-pool.json` (the latter three paths relative to `packages/bags/idl/`),
  `packages/bags/test/idl-offsets.test.ts`, `scripts/meteora-offsets.mjs`.
- Step 5: `packages/costs/src/costs.ts`, `packages/costs/test/costs.test.ts`,
  `docs/operating-costs.md`, pricing-specific passages of `docs/research/bark-map.md`,
  `docs/recon/birdeye-data-api.md`.
- Steps 3–5 generated count updates: `docs/package-index.md`, `README.md`, `docs/architecture.md`,
  `docs/research/bark-map.md`, `docs/state-of-the-project.md`.
- Step 6: `docs/state-of-the-project.md` (detector caveats and observed test/system/e2e counts).
- Handoff: `docs/handoff/00-hygiene-and-fixes.md`.

## STOP notes and runner handoff

No STOP condition encountered. All required verifications passed. No UI, transaction builder,
execution, signing, wallet, liquidity or migration execution changes. No prohibited code or
secrets introduced. The branch was not created or switched; `.git` is read-only in this runner.
No staging, commit or push was attempted. The runner will commit the working-tree changes.

## Harden notes (Codex, 2026-12-04)

Reviewed prompt 00's diff (`23e37ad..09f06b7`) and subsequent history through the completed
loop at `cedb560` (the requested `cedb560..HEAD` diff was empty at entry). Decoder/cost sources
were unchanged by later prompts; the solution references, example environment and counts had
subsequent additions. The recorded entry suite was 1,524 tests (1,478 pass, 46 TODO).

**Tests added (26, all passing):**

- `packages/cli/test/hygiene.test.ts` (2): all workspace projects referenced exactly once;
  blank-only, unique environment placeholders with documented application names.
- `packages/rpc/test/fetcher-config.test.ts` (1): absent/empty URL or address fails on import,
  both present succeeds, in fresh child processes with isolated synthetic configuration.
- `packages/venues/test/credentials.test.ts` (1): all documented read-only key-gated requests
  and the Helius constructor reject absent/empty credentials without invoking the mock fetch.
- `packages/pumpfun/test/decoder-drift.test.ts` (9): every short account length, original vs
  current extension availability, Global initialization, exact u64 boundaries, variable event
  string/shareholder prefixes, partial fee fields, independent retained tails for all three decoders.
- `packages/bags/test/account-prefix.synthetic.test.ts` (7): seeded u64/u128 properties for both
  decoders across minimum/full/future lengths and subviews, every too-short prefix, discriminator
  separation, supported/unsupported DBC flags, and no circuit-breaker inference from pool_status.
  `packages/bags/test/idl-offsets.test.ts` (1): independent nested-struct, explicit-padding and
  fixed-array size/offset checks.
- `packages/costs/test/costs.test.ts` (5): single/fractional-credit and dollar-boundary rounding,
  upper safe-integer precision, missing/oversized usage vs observed zero, unknown streaming
  eligibility, seeded 200-case comparison with an independent bigint eligible-plan oracle.

**Bugs fixed (regressions failed before the fixes):**

- `packages/pumpfun/src/accounts.ts:167,285`, `packages/pumpfun/src/events.ts:218`: retained
  tails from Buffer input aliased caller memory; copy locally so later reads/mutations cannot
  change earlier decoded evidence. No parsing or arithmetic changes outside these tails.
- `packages/bags/src/index.ts:153–165`: unsupported DBC flag bytes were silently reported as
  false. The read-only decoder now refuses these bytes, without changing migration logic.
- `packages/costs/src/costs.ts:80–83,92–100`: reject out-of-safe-range estimates and missing
  or non-boolean streaming eligibility; round the modelled overage before adding the base
  subscription, avoiding a demonstrated one-dollar understatement at large exact call counts.
  Dated prices and the one-credit-per-call assumption are unchanged.
- `docs/env.md:17–18`: the two later seed placeholders lacked documentation; added their
  reader and refusal behavior after the new hygiene test failed. Seed code unchanged.

**Documented-only / still open:** Q01 remains undecided and the Block 0 tax quote TODO is
unchanged. Recognized historical byte lengths cannot by themselves distinguish a genuinely
historical record from an input truncated exactly at that boundary; extension data remains
null, not zero. Legacy v1 curve placeholders, legacy trade body length ambiguity (161 vs
169 from the shared prefix plus both fee fields), and old Number conversions need separate evidence and
review; no money-critical change attempted. DAMM circuit-breaker bitmask remains undocumented
and TODO; known-prefix decoding asserts only the fields read, not pool safety. Actual metered
RPC/streaming usage and human label audit remain unavailable. Pre-existing out-of-scope sender
negotiated-price zero estimate, missing/non-finite sender usage and malformed wallet usage
handling were not changed; no new claims of complete cost or safety. The fixed-width IDL
walker is still only for the pinned excerpts, not a general IDL validator.

**Verification:** regenerated with `node scripts/index.mjs`, refreshed cost/state count prose.
`npm run build && npm test && npm run typecheck` passed: 1,550 registered, 1,504 passed, 46
unchanged TODO, zero failed/skipped/cancelled (47 workspaces). `npm run test:system` passed
21/21; `node scripts/meteora-offsets.mjs` still yields 1,112/424 bytes. Checked ignore rules
with names only: `.env` and `.env.*` remain ignored and `.env.example` is not ignored.
No existing tests weakened, no new dependencies, secrets, external requests, financial
effects or Git writes. No STOP condition.

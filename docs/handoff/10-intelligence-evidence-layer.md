# 10 — Intelligence evidence layer

**Result: DONE — code written and tests passing (state 2 of 4).**
Independent review and production readiness are not claimed.

Date: 2026-12-03. Reference baseline supplied by the prompt:
`23e37ada`, 1,071 passing tests. Actual starting HEAD: `902df74`
(prompt 09 committed by the runner), 43 workspace packages. Existing
branch `build/recon-goal-loop-2026-12` unchanged. No staging, commit,
branch creation/switch or push attempted; those are runner responsibilities.

## Steps completed in order

1. **Scaffold and inventory.** Created MIT `@bark/evidence` using the
   launch manifest/compiler pattern, root build/clean/test/typecheck wiring,
   lockfile and generated index. Read the existing market-intel, labels,
   eval and tokenpage outputs. All specifically named prerequisite packages
   are present, but wash detector, lens stack and upstream grading outputs
   are not implemented. Local TODO interfaces rather than new detectors.
2. **Evidence contract.** Generic discriminated kind/state and explicit
   nullable value for missing states. Separate source, observation time
   (seconds), method, coverage counts and nonprobabilistic claim confidence.
   Counts and confidence ranges validated; values copied defensively.
   Observed zero/false distinct from unknown/unavailable. An observed
   prediction type requires a horizon and calibration reference; current
   constructors emit no predictions.
3. **Adapters.** Type-only workspace reuse; projection of risk contributions,
   holder snapshot/full scan/concentration, bundle/funding cluster, trade
   metrics, lookalike, sentiment, belief and origin outputs; wallet label
   claims/resolution, eval historical classifications/label counts; flow,
   concentration, individual risk factors and backend market fields from
   tokenpage. No overall risk score/level, developer summary rating, page
   authenticity/health conclusion, UI badges, cost or fee logic. Explicit
   section-level observations for page composition; composition time is
   not an observation time. Capped/omitted sources never imply complete
   coverage. No new detector or scoring calculation.
4. **Bundle and research grade.** Token/developer subjects, explicit clock,
   distinct data quality counts, method/source, coverage and age per
   observation. No combined rating or pooled denominator. Future observation
   timestamps have unknown age. All predictions suppressed pending actual
   validation/calibration. Field policy interface for Q09, no defaults.
5. **Developer history.** Direct outcome facts for the latest three
   distinct prior projects before a supplied cutoff, excluding the current
   mint. Unknown history remains unknown. Optional graduation/liquidity
   remain null if missing; no computed collapse/reputation rate or flags.
   Ambiguous duplicate records or invalid creation times fail unavailable.
   Bundle refuses multiple observed history windows and raw oversized
   history entries rather than guessing which history to select.
   Wallet-to-person association is an independent, caller-supplied
   interpretation with its own claim reference and confidence (Q05).
6. **Model cards.** Registry attached to each adapter method, plus existing
   detector methods not exposed as aggregate verdicts. Every card discloses
   the 282-label historical snapshot (213 rug, 47 unclear, 22 survivor),
   heavily skewed sampling, 235 decidable/63 unscored, 27 untimed, five
   source cohorts and pending human audit. Held-out validation not
   established (small historical exploratory held-out checks are not
   validation); benchmark is not each method's measured accuracy.
   No calibration reference or calibrated outcome probability.
   The bundle binds cards to catalogued methods, not supplied ratings.
7. **Rendering.** Deterministic plain text with source, state, age in seconds,
   coverage and model limitations; JSON serializer represents bigint base
   units as exact decimal strings. Lexical forbidden-term guard rejects
   offending dynamic keys/values and omits disallowed source strings, with
   non-echoing errors. Structured adapters omit global verdict fields; the
   lexical guard is not a semantic classifier. Tests scan the adapter
   values, bundles, serialized JSON and plain text across all states.
8. **AstraSol port.** `AstraSolClient` is a local type-only read interface
   with a synthetic in-memory test fake. No external endpoints, transport,
   private repository imports, credentials, real network operations or
   provider assumptions. TODO(Q09).
9. **Tests and documentation.** Added all-adapter state/coverage/card
   contracts, holder truncation and skipped-account regressions, exact
   bigint and independent timestamp checks, label conflict/stale handling,
   developer history cap/ambiguity, distinct claim confidence, grade
   dimensions, defensive snapshots, zero/false/null cases, prediction
   suppression and forbidden-term scanning. `docs/evidence.md` documents
   the adapters, their population/window/provenance contracts and limits.
   Final package index/counts refreshed and all verification rerun.

## Verification

Actual baseline build, tests, system tests, offline e2e and typecheck passed
before coding. After each numbered step ran `npm run build && npm test`
and did not move on before success. Registered counts include pending
TODO tests, which are not passing assertions.

| Gate | Build | Registered | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS | 1,375 | 1,343 | 0 | 32 |
| Step 1 (after regenerating index) | PASS | 1,376 | 1,344 | 0 | 32 |
| Step 2 | PASS | 1,376 | 1,344 | 0 | 32 |
| Step 3 | PASS | 1,376 | 1,344 | 0 | 32 |
| Step 4 | PASS | 1,376 | 1,344 | 0 | 32 |
| Step 5 | PASS | 1,376 | 1,344 | 0 | 32 |
| Step 6 | PASS | 1,376 | 1,344 | 0 | 32 |
| Step 7 | PASS | 1,379 | 1,347 | 0 | 32 |
| Step 8 | PASS | 1,380 | 1,348 | 0 | 32 |
| Step 9 (including final history regressions) | PASS | 1,411 | 1,379 | 0 | 32 |
| Final | PASS | 1,411 | 1,379 | 0 | 32 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 43 package projects | PASS, 44 package projects |
| `npm test` | 1,375 registered / 1,343 pass / 32 TODO | 1,411 registered / 1,379 pass / 32 TODO |
| `npm run test:system` | 21/21 pass | 21/21 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 43 referenced projects | PASS, 44 referenced projects |

36 new passing tests, no existing tests removed or changed. Zero
failures, cancellations and skips. `npm install --offline --no-audit
--no-fund` succeeded at scaffold and final (only workspace wiring);
`node scripts/index.mjs --check`, all five final verification commands,
and `git diff --check` exited zero. No external service tests or
production validation were performed.

## Licence and reuse choices

Bounded pre-code reuse check took less than ten minutes: inspected local
workspace package listings, MIT manifests, the root MIT notice (Copyright
2026 Bark), schemas, detector/eval sources and prior handoffs. Existing
MIT workspace modules are the correct library to wrap; no third-party
library or copied external source needed. MIT choices:

- `@bark/launch` manifest and compiler/test scaffold only.
- `@bark/market-intel` existing output types (not detector calls),
  `@bark/labels` source claim/resolution contracts, `@bark/tokenpage`
  typed page sections/backend market contracts, `@bark/eval` historical
  label/progress contracts. All imported type-only from existing MIT
  workspaces, declared as dev dependencies and TS project references.
- `@bark/project` already has a simpler status/value/evidence-reference
  type, but no kind, coverage, method, age or confidence; the dedicated
  evidence schema satisfies the expanded contract rather than modifying
  project or detector code. Existing eval harness and label dataset left
  unchanged; static card caveats come from the prompt and repository
  benchmark checkpoint.
- Existing TypeScript (Apache-2.0), Node stdlib and npm workspace tooling
  only. **No new runtime dependencies** (including workspace runtime
  edges), external source copying, private SDK, restricted/GPL/
  noncommercial/proprietary code or licence changes; MIT notice retained.

## Open TODOs / conservative choices

| Question | Remaining work |
| --- | --- |
| Q09 | Data providers, available data fields/source-specific scope and timestamps; provider binding, retention duration, per-field cost/denomination, freshness thresholds and confidence thresholds. Explicit interfaces only, no chosen values. |
| Q09 | No existing wash detector, lens stack or upstream grading result in this checkout. Placeholder interfaces in `adapters/pending.ts` explicitly cannot yield an observed value; no guessed detector or score. Tokenpage flow exists but is not a wash detector. |
| Q09 | AstraSol provider contract, calibration references and validation. Interface and synthetic fake only; no HTTP client, routes, provider SDK or ranking. No observed forecasts currently published. |
| Q05 | Legal review for developer history and wallet attribution: consent/authorization, permitted facts, retention and disclosure. No collection, discovery, verified identity or attribution inferred from shared funding. |
| Q09/Q05 | Host attestation of observation/window provenance, particularly tokenpage default-valued sections and concentration source truncation. Coverage counts apply only to the reported population. Missing denominators/observations never imply complete coverage or reputation. The vocabulary guard is deliberately conservative; semantic classification of arbitrary external prose is not established. |

Nothing here gates or permits any trade. No UI, execution, fee/claim/
curve/fill/settlement/reconciliation calculation, wallet operation,
transaction construction/signing, on-chain call, key material, secrets
or live network client added. Paid ranking is not an input. Tests use
synthetic fixtures marked `synthetic: true` in `.synthetic.` files and
inert references only; no real private key, seed phrase or mainnet
activity introduced.

## Files changed

- Root workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
- New `packages/evidence/{package.json,tsconfig.json}`.
- New `packages/evidence/src/{index,evidence,bundle,modelcard,render,astrasol}.ts`.
- New `packages/evidence/src/adapters/{index,market-intel,labels,tokenpage,developer,pending}.ts`.
- New `packages/evidence/test/{scaffold,render,astrasol,market-intel,labels-tokenpage,developer-bundle}.test.ts`.
- New `packages/evidence/test/fixtures/{render,astrasol,market-intel,labels-tokenpage,developer-bundle}.synthetic.ts`.
- New `docs/evidence.md` and this handoff.
- Generated index/count docs: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (including actual pass/TODO counts).
- No existing detector, label data, UI, network client, execution
  package source or tests changed.

## STOP notes and runner handoff

No STOP condition. Step 1's initial test precheck reported a stale README
package table (the generator changed both the count and table; its first
run rewrote the table with the old README while updating the count).
Regenerated once more and the full build/test gate passed, without changing
the generator. At step 6 the unversioned `python` executable was absent;
used the available `python3` to apply the intended source edit and reran
the complete gate successfully. No command failed three times.
Undecided and missing-provider outputs have the requested TODO interface
boundaries instead of fabricated results. No forbidden implementation
needed. Final verification succeeded on the current branch; runner may
commit the working tree. State 2 only.

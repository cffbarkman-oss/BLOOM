# Handoff 04 — Launch lifecycle types and transition table

**Result: DONE — code written, tests passing.** This is a structural, offline
scaffold, not an independent financial or implementation review and not
production-ready. No state transition or money-moving action is authorized:
all 12 guards deny `TODO(frontier)` and reconciliation throws
`NotImplementedError("TODO(frontier)")`. The current git branch was left
unchanged; no branch creation, switching, staging, committing or pushing.
The unattended runner owns the commit/push operations.

## Steps completed (in prompt order)

1. **Scaffold:** created MIT `@bark/lifecycle` using the launch package's
   ESM/compiler conventions. Wired the root build, clean, test and typecheck
   references, npm workspace link and generated package index. Added a
   package smoke test. Inspected the existing order reconciler and swap
   reconciler for naming only; no existing execution code changed.
2. **States:** all 13 required states, an explicitly declared terminal set,
   step records with independent confirmation/finality observations,
   and actual stage, ownership/control, amounts spent, unused reserves,
   review actions and separate source-debit, in-transit and
   destination-spendability receipts. Reused the existing project
   `Evidence<T>`, `Amount` and asset identities through type-only imports.
   Missing observations are never filled in as zero, false or safe.
3. **Events and schemas:** 12 event discriminants with launch-scoped
   idempotency keys, purpose-labelled evidence references and complete
   step snapshots. One draft-2020-12 JSON Schema per event, plus common
   definitions and the logged-event envelope. Base-unit bigints are
   represented by canonical decimal strings on disk.
4. **Table and diagram:** 41 candidate transitions with source, event,
   destination, guard, evidence requirements and candidate read-only
   next actions. Added `scripts/lifecycle-doc.mjs` to generate
   `docs/lifecycle.md` and a test that fails if the doc is stale.
5. **Log:** in-memory and single-writer JSONL implementations with
   deterministic SHA-256 IDs over the launch/key tuple, injected clock,
   exact structural serialization, immutable-from-the-store's-perspective
   detached snapshots, and replay in append order. Identical duplicates
   return the first record without writing or consuming another clock
   tick. Conflicting key reuse throws. File append precedes memory
   publication; a failed append latches the instance against further
   writes. Invalid/torn/duplicate lines and invalid UTF-8 are refused
   instead of silently discarded. No lifecycle state is derived from
   replay.
6. **Guard and reconciliation frontier:** `canTransition` checks table
   membership only, never operational permission. A separate
   `evaluateTransitionGuard` checks the named guard or rejects an illegal
   pair. Every named guard returns `deny("TODO(frontier)")`.
   `ReconciliationRecord` stores evidence-qualified expected/observed
   amounts and bigint difference, plus matched/mismatched/unresolved
   verdict. No amount comparison or difference is calculated.
7. **Tests:** graph reachability, terminal states, no orphan state,
   unambiguous rows, exhaustive illegal pairs, registered guards,
   schema coverage/refs/shape, doc currency, replay/idempotency,
   restart/append-order precision and failure paths. Asserted that the
   reconciliation stub throws even with equal-looking supplied amounts.
   Four explicit pending frontier tests cover the four requested
   money-critical invariants.
8. **Provider and timing policy:** `ProviderAdapter` has draft, plan,
   observe; `MockProviderAdapter` produces synthetic metadata-only
   drafts/plans, explicitly unsigned and non-broadcastable plans, and
   unavailable observations. No transaction payload or chain method.
   `loadLifecyclePolicy` structurally reads provider-specific versioned
   timeout/migration-window disclosures from config. All three adapter
   results disclose the selected provider's configured policy, not
   provider acceptance. Provider choice and timing values are explicitly
   unknown in the default `config/lifecycle-policy.json` (Q01);
   test fixture values are labelled synthetic, not policy defaults.
   No elapsed-time, retry, migration-window or release decision is made.

## Verification record

Prompt's specified baseline: commit `23e37ada`, 1,071 passing tests.
The actual starting checkout was `6406744` (prompts 00–03 already committed
on this branch), with 38 package projects. Ran the baseline build, test,
system, offline e2e and typecheck before writing code. Each numbered
step was followed by a successful `npm run build && npm test` gate before
moving on.

| Step | Build | Registered tests | Pass | Fail | TODO |
| --- | --- | ---: | ---: | ---: | ---: |
| Actual baseline | PASS (38 packages) | 1,203 | 1,188 | 0 | 15 |
| 1 | PASS (39 packages) | 1,204 | 1,189 | 0 | 15 |
| 2 | PASS | 1,204 | 1,189 | 0 | 15 |
| 3 | PASS | 1,204 | 1,189 | 0 | 15 |
| 4 | PASS | 1,205 | 1,190 | 0 | 15 |
| 5 | PASS | 1,205 | 1,190 | 0 | 15 |
| 6 | PASS | 1,205 | 1,190 | 0 | 15 |
| 7 | PASS | 1,226 | 1,207 | 0 | 19 |
| 8 | PASS | 1,231 | 1,212 | 0 | 19 |
| Final (structural robustness checks) | PASS | 1,231 | 1,212 | 0 | 19 |

| Command | Actual checkout baseline | Final |
| --- | --- | --- |
| `npm run build` | PASS, 38 package projects | PASS, 39 package projects |
| `npm test` | 1,203 registered / 1,188 pass / 15 TODO | 1,231 registered / 1,212 pass / 19 TODO |
| `npm run test:system` | 20/20 pass | 20/20 pass |
| `node scripts/e2e.mjs` | 18/18 offline steps | 18/18 offline steps |
| `npm run typecheck` | PASS, 38 referenced package projects | PASS, 39 referenced package projects |

Final `npm install` succeeded (zero vulnerabilities reported by npm).
The full final build/test/system/offline e2e/typecheck chain exited zero.
The in-suite lifecycle doc-currency test and direct
`node scripts/lifecycle-doc.mjs --check`, `node scripts/index.mjs --check`,
compiled `@bark/lifecycle` public entrypoint smoke check and
`git diff --check` all passed. Added 28 registered tests: 24 passing and
4 frontier TODOs; no existing tests removed or skipped, no failures,
skips or cancellations. The final structural hardening expanded existing
test assertions for fatal UTF-8 decoding, invalid calendar dates, refusal
to conflate confirmation with finality, and sparse config arrays.

Supplemental offline schema validation used the environment's already
installed MIT Python `jsonschema` 4.19.2 and local schema registry (no
new dependency or remote schema resolution; installed licence notice
checked). All 14 schemas passed draft-2020-12 meta-schema validation,
and each of the 12 synthetic event variants and 12 actual serialized
log envelopes passed. Rejected 132 cross-discriminant cases, 1,152
event and 1,188 envelope required-field deletions, and 264 event and
324 envelope malformed-value replacements. These are structural
checks only, not verification of evidence or economic rules.

## Licence and reuse choices

Before writing code, performed a bounded search within the repository
(less than ten minutes) for a reusable lifecycle/state/event-store
implementation and domain contracts; checked the MIT licence/manifests.
No existing launch-lifecycle package or compatible generic idempotent
event log was found, so no additional library is needed.

- Reused the MIT `@bark/launch` workspace scaffold and TypeScript
  conventions. All previously requested packages were present and
  none was rewritten.
- Reused MIT `@bark/project` evidence, reference, asset and bigint amount
  types via a type-only workspace development dependency and project
  reference; no runtime dependencies or runtime imports of it. Standalone
  publication would require supplying that declaration dependency.
- MIT `@bark/runner` `FileEventStore` provided the JSONL pattern; its
  chain-specific event contract is not appropriate for lifecycle
  records. MIT project repository provided the detached-read,
  append-before-memory, malformed-log refusal pattern. Implemented the
  lifecycle-specific store locally; no existing store changed.
- MIT `@bark/execution` `OrderReconciler` and `reconcileSwap` are
  naming references only. No code from either implementation used.
  Existing quote schemas and error-stub conventions were references.
  SHA-256, file operations, and structured cloning use Node built-ins.
- New source, schemas, tests and docs fall under the repository's MIT
  licence. No restricted SDK, proprietary, noncommercial or GPL code
  copied; no new runtime dependencies.

## Open TODOs and conservative choices

| Question | Remaining work |
| --- | --- |
| Q01 | Provider binding and evidence format, actual funded direct-pool proof, provider-verifiable confirmation and finality, net reserve/final-fill evidence, protected successor liquidity, and provider-specific timeout/migration windows and their interpretation. Config defaults are unknown, not assumed valid for any provider. |
| Q08 | Production persistence, concurrency and crash/transaction semantics (same unresolved store choice as earlier project handoff). File log is single-writer only; no interprocess locking, fsync guarantee, transactional effect/idempotency coupling or repair mechanism. |
| TODO(frontier), no additional question number supplied | Implement verified transition/authorization guards and reconciliation, including per-asset comparison and unresolved outcomes, no second money-moving effect until reconciliation, graduation only after reconciled net reserves/final fill/protected successor liquidity, creator departure never releasing protected principal, and verified funded direct path. Convert the four TODO tests into substantive enforcement tests only when these invariants are implemented. |

The candidate curve path is draft → validated → funding → published →
curve-trading → graduation-pending → migrating → graduated. A direct
path may finish from funding with funded-pool evidence; this does not
choose a provider. Incomplete and awaiting-reconciliation can exchange
review status but have no candidate automatic retry or restart of a
money-moving effect. Abandoned, failed, graduated and direct-pool-created
are terminal launch states. Creator departure after completion belongs
to future ownership/principal policy outside this launch graph; no
principal release exists. All guard results deny regardless of stage,
evidence labels or log content. Table next-action entries are candidate
review labels only, and captured permitted-action observations do not
grant authority. Neither the structural codec nor schema validation
proves evidence authenticity or economic correctness.

The log is an append-only audit/history submission scaffold, not an
authoritative state reducer or effect scheduler. It deliberately accepts
structurally valid observations even when they are unresolved or do not
form a legal transition. IDs are storage deduplication keys, never
financial intent/authorization keys. No implicit timeout, policy
fallback, ownership, protected-principal release, spendable balance, or
finality is inferred from another observation.

## Files changed

- Workspace wiring: `package.json`, `package-lock.json`, `tsconfig.json`.
- New `packages/lifecycle/package.json`, `packages/lifecycle/tsconfig.json`.
- New package source: `src/index.ts`, `states.ts`, `events.ts`,
  `table.ts`, `codec.ts`, `log.ts`, `guards.ts`, `transition.ts`,
  `reconciliation.ts`, `policy.ts`, `provider.ts` (relative to
  `packages/lifecycle`; all are in `src`).
- New package schemas: `schemas/event-common.schema.json`,
  `logged-event.schema.json` and individual schemas
  `validation-recorded`, `funding-started`, `publication-observed`,
  `curve-trading-observed`, `graduation-pending-observed`,
  `migration-started`, `graduation-observed`, `direct-pool-observed`,
  `incomplete-recorded`, `creator-departure-recorded`,
  `failure-recorded`, `reconciliation-required` (each
  `.schema.json` in `packages/lifecycle/schemas`).
- New package tests: `test/scaffold.test.ts`, `doc.test.ts`,
  `table.test.ts`, `log.test.ts`, `schemas.test.ts`, `provider.test.ts`,
  `fixtures/event.synthetic.ts`, `fixtures/policy.synthetic.ts`
  (relative to the new package's test directory).
- New `config/lifecycle-policy.json`, `scripts/lifecycle-doc.mjs`,
  `docs/lifecycle.md`.
- Generated index/count files: `README.md`, `docs/package-index.md`,
  `docs/architecture.md`, `docs/research/bark-map.md`,
  `docs/state-of-the-project.md` (also corrected current passing/TODO
  counts and verify-command comments).
- This handoff: `docs/handoff/04-lifecycle-types-and-transition-table.md`.

The existing execution order store, txbuilder, launch, and all other
package sources remain unchanged. No UI, runtime network/chain calls, wallet,
transaction building, signing or broadcasting, real private keys,
seed phrases, secrets, authoritative fees/fills/settlement/curve
or reconciliation computation. All new fixture records carry
`"synthetic": true` in files with `.synthetic.` in their names.

## STOP notes and runner handoff

No STOP condition. During step 3 the shell lacked a `python` executable;
used the available `python3` to generate the schema files and reran the
full step gate. During step 8, the initial build caught a TypeScript
narrowing issue in the config regression test; captured the narrowed
value locally, rebuilt, and passed the full gate. Neither command
failed three times. Regenerated the package index twice when counts
changed to avoid the previously documented README-generator issue.
No missing requirement prevents this safe scaffold; undecided policies
remain explicitly unknown. Final verification passed. Runner may
commit the working tree.

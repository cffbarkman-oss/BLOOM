# A04b synthetic F4 reconciliation

Date: 2026-12-05

Disposition: pass-with-limitations — synthetic transfer reconciliation is implemented. G4 and native route qualification remain open.

| Round-1 STOP | A04b disposition |
| --- | --- |
| A04 stopped at native successor custody before implementing the journal. | The test-profile journal, transfer accounting and synthetic guard evaluator run independently. Native-proof rows retain their denial. |

## Steps and files

The companion workspace README describes the sealed entry point and composition. The trusted synthetic catalog pins an F3 review request, project, route, message, milestone and complete transfer manifest. A separate observation source binds the executed message and ordered movements. Requests, candidate signatures, missing lookups and transport acknowledgements cannot establish execution. The journal contains one-use exposure stages, per-leg differences, evidence and dispositions. Lost F3 replies retain an F4 fence until idempotent replay. Gross payer debits settle through A03b. A complete, independently balanced breach posts the actual amount under quarantine, while an incomplete debit vector retains the hold. Known differences and contradictions block with incident owner unassigned.

| Implementation | Paths |
| --- | --- |
| Intent, witnessed outcome, bigint conservation and read-only scalar projection | `packages/frontier-reconcile/src/{model,scalar}.synthetic.ts` |
| F3 integration, resource fences, latest-tail restart, receipts and recovery | `packages/frontier-reconcile/src/journal.synthetic.ts`, `packages/frontier-fees/src/store.ts` |
| Path, stage, receipt and lifecycle predicates | `packages/frontier-reconcile/src/guards.synthetic.ts` |
| Synthetic oracle, model and crash cases | `packages/frontier-reconcile/test/`, `scripts/frontier-reconcile-kit.synthetic.mjs` |
| Packaging and registers | Package manifest, TypeScript references, root build/test lists, companion package README, dependency, privacy, assumption, status, count and handoff registers |

## Guards and evidence

Draft validation, reviewed funding admission, curve publication, curve trading and graduation-pending have synthetic witnesses. Incomplete, awaiting reconciliation, explicit departure and terminal failure preserve the accounting fence. A recovery transition requires the original anchor, full closure and current review. A transaction failure alone cannot mark a launch failed.

| Blocked guard | Denial | Evidence needed |
| --- | --- | --- |
| beginMigration | native-evidence-required (F6/F7) | Current qualified successor protections and route feasibility |
| observeGraduation | native-evidence-required (F6/F7) | Attributable finalized net deposit and lifetime principal protection |
| observeDirectPool | native-evidence-required (F6/F7) | Attributable funded deposit, pool rights and controlled principal |

blocked: F6/F7 native rows (N05–N07). Removing these denials requires independent route, finalized deposit and continuing custody evidence. G7 and G8 remain open.

blocked: Full G4 acceptance is open. Independent GPT-6.2-Sol review closed its bounded synthetic regression findings after the fixes below. G4 still requires the independent monetary oracle and integration evidence listed below.

assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE

Every fixture and run is synthetic, profile test. Self-funded test balances prove accounting mechanics only. No localnet or devnet transaction was used. The runner reports 0 devnet SOL. No provider, signer, principal release, database or production path is qualified.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,756 / 3,621 / 135 / 0 | 3,779 / 3,644 / 135 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Frontier reconcile | 0 / 0 / 0 / 0 | 23 / 23 / 0 / 0 |

The full runner sequence exited 0. Install, build, typecheck, workspace and system tests, 19/19 offline end-to-end steps, all 58 repository checks and the item-specific package command passed. The generated source-declaration count changed from 3,717 to 3,740.

Seeds are 104729, 104759, 104761, 104773, 104779, 104789, 104801, 104803, 104827 and 104831. The lifecycle prefix model runs 1,000 sequences per seed. The transfer difference and conservation property runs 10,000 cases per seed. The wave-3 kit has 32 executable passes and 20 vector-needed cases. Wave-2 runs its fixed traces and 100 generated sequences per seed.

## §5a inventory and review boundary

| Inventory | Executed evidence | Remaining qualification |
| --- | --- | --- |
| V01–V12 and N01 | Legacy scalar kit, u64 boundaries, signed differences, unknown/unavailable, canonical decimal codec and integer rational comparisons | No external RPC wire or ABI decoder |
| N02–N04 and N08 | Paired movements, disjoint compartments, returned reserve, signed one-unit redistribution, withheld allocation, gross caps, partial branch selection from independent prestate and actual A03b store integration | Native wrapping, mint/burn and provider-specific residuals require independently decoded state |
| N05–N07 | Threshold and reserve checks, interruption, nested hold, exact restoration, explicit departure, terminal failure and continuing fence | blocked: F6/F7 native migration, graduation, direct deposit and protection |
| Lifecycle and admission | 13 states × 12 guards × 3 candidate paths, 234 direct/curve step cells, 10,000 lifecycle model sequences | Migration entry and migration continuation deny |
| C01–C10 | Reservation race, lost replies, prevent-before-expose, sign/simulation/send, confirmed and late evidence, terminal replay, read-only receipt/restart, stale writer and stale head refusal | In-memory transactional fake. Database, signer, F5 subscriber and full cross-process failover are unqualified |
| Random and bounded models | 100,000 cases each for scalar codec, flow conservation, cap/backing and rational bounds. 10,000 asynchronous two-worker schedules. The two-attempt lifecycle abstraction reaches 21 shared and 25 independent states, 210 and 250 single-command extensions with an empty frontier. | Each bounded attempt has five financial states. Broader amount, recovery and authority dimensions are exercised separately. These counts do not establish completeness of the full §5a.5 abstraction |
| Mutation sensitivity | Fourteen isolated compiled mutants. Each fails a named safety assertion and the unmutated copy passes the same trace. Replay with `node scripts/frontier-reconcile-mutations.synthetic.mjs` | Synthetic code and fixture scope |
| P13 | Default and alternate configurations each report 14 scenarios, 4 passes, 22 checked assertions and 10 not-covered | Recon API/projection and harness adapters are outside A04b's permitted write paths |

blocked: Full §5a cross-package qualification needs an independently authored full-state monetary oracle, reviewed V2 wire schemas and a recon-authorized P13/projection integration. The F4 contract kit's 20 vector-needed cases remain distinct from the direct package assertions. No API-facing lifecycle authority has been enabled.

The A03b commit at dbc3281 has a runner-owned Result of stop. A03b's original handoff said pass-with-limitations. This change aligns its disposition with the immutable trailer and retains its technical assessment and counts. The status generator then accepts both records without a gate exception.

Review revisions include exact binding to the F3 grant, a stage and effect admission matrix, permanent milestone consumption, settlement-intent journaling, independently retained latest head, stale-writer rejection, validated typed proof projections, gross posting and late-dispute quarantine. Partial or ambiguous closure retains its scope. The test corpus is the only evidence source.

GPT-6.2-Sol independently reran the two closing regressions. A late contradiction with a lost F3 quarantine acknowledgement invalidated the prior receipt immediately and retained the unexpected custody fence after restart. A valid ordinary buy succeeded before final fill, and a distinct reviewed buy was denied after final fill while the lifecycle still reported curve-trading. Both tests passed. The reviewer's assessment was pass-with-limitations for the bounded synthetic model.

The toolchain was Node v22.23.5, TypeScript 5.9.3, fast-check 4.11.0 and pure-rand 8.4.2 on runner base e085a1f. Use the named test and seed to reproduce a generated failure. The ten-seed test suite is deterministic. The protected-changes row identifies the reviewed package-tree revision and leaves frontier review pending.

| Synthetic corpus or rule | SHA-256 of source |
| --- | --- |
| `test/fixture.synthetic.ts` | `2fbedecd7dacd7227f9afc242e696b931536cebd805783535b5fa2ee3bfe006a` |
| `src/model.synthetic.ts` | `7a424f54158d99d60ebd1948a25e75566f66ac18022e71bedcfe28bbbb575332` |
| `src/guards.synthetic.ts` | `6169651c8e0ff0f13e4099a0a1629d60d85f8033bb8854b5509e610427568fce` |

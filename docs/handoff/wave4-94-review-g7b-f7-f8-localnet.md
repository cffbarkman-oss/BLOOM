# S94 · Independent G7b F7/F8 localnet review

Date: 2026-12-06

Gate: G7b (G7 remains open)

Disposition: pass-with-limitations — review completed; model verdict fail for complete G7b guarantees; fresh bounded synthetic localnet controller and coordinator tests pass. Runtime rollback/coverage, complete native F7 protection, session provenance, chain-derived durable F8 recovery, all-prefix protection integration and key-retention qualification remain open. No gate passed.

blocked: R3-G7b-001 — host-double and simulated-denial tests do not establish committed failed-CPI rollback and complete width/authority boundary coverage. Require independently reviewed runtime-backed atomicity and boundary evidence for the exact sealed artifact.

blocked: R3-G7b-002 — F7 snapshots and earned-fee allowance are synthetic/partial; require independently bound native finalized all-prefix authority/custody, timer, succession, fee segregation and F7 L01–L18 evidence, including native provider authority review.

blocked: R3-G7b-003 — genesis loader file confinement demonstrated, not categorical session-wide approved program provenance. Require independently verified toolchain and approved program/effect admission across the session; fail closed on absent or mismatched provenance.

blocked: R3-G7b-004 — native chain-read crash-resume idempotence not reviewable; tests restart a worker over a shared in-memory journal with mock observations. Require selected-store multi-process interruption/replay and qualified chain-derived occurrence/receipt/durable dedup proof.

blocked: R3-G7b-005 — F8 categorical pre-action protection does not bind complete post-effect protection for every immutable receipt/prefix. Require qualified independent F4/F7/F10 history and proof lineage with missing or conflicting evidence held.

blocked: R3-G7b-006 — application ephemeral signer closure supported; validator-managed infrastructure signer files observed by filename only in fresh isolated local ledger, normal cleanup verified. Require documented scope-specific inventory/isolation and abnormal termination/diagnostic retention verification. No key contents read or copied.

blocked: BR-2026-12-01-016 unavailable; supply authorized full text and independent licence review. Native migration/timer/deployed ABI/settlement evidence unavailable; require full native approved route corpus and human/external security review of exact binary and transitive authority graph. Devnet transaction evidence requiring SOL unavailable (no funded signer, no devnet send). The toolchain was available and localnet suite ran.

decision-needed: Q01 Which configuration, routes and authority/custody policy may be qualified?
decision-needed: Q03 Which attributable fee funding, rights and backing policy may be qualified?
decision-needed: Q08 Which durable store and isolation policy may run the recovery contract?
decision-needed: Q09 Which finalized observation sources, freshness and verification policy may be qualified?
decision-needed: N2 May licensed native binaries be cloned for local qualification?
decision-needed: N4 Who may change controller code/authority and which production principal restriction is approved?
decision-needed: N5 Who may independently qualify deployed venue ABI and authority?
decision-needed: N7 Which independent model/human and external signatures are required?

## Steps and files

1. Read every C instruction, entrypoint and CPI, linker and property harness. Line-by-line checks for loader seal, state/mint/token ownership, signer/PDA restrictions, guarded integer operations and allowed instruction effects in [review report](../audit/R3-REVIEW-G7b.md). Host model and runtime dependencies explicitly scoped. Synthetic F7 verifier checks coherent supplied snapshots, exact binary/state/custody and fee values but returns partial.
2. Existing localnet corpus confirms mutable simulation denial, absent vault and actual loader authority removal before value-bearing committed admission, same immutable linked binary at each captured prefix. Fresh repo-built ELF, genesis and guard checks confirmed; genesis loader restriction narrower than session-wide provenance.
3. Reviewed migration journal, recovery, scoped receipt/consumer, default destination and native deny ports. V1 printed design vector matches model. No affirmative non-test destination, no native chain-read adapter or durable restart proof. Every-prefix native protection still absent.
4. Ran cached Agave 2.3.13 opt-in successfully. Synthetic/test/localnet airdrop and reset; 10,000 offline synthetic host sequences / 240,000 prefixes; controller fixture four value-bearing prefixes, immutable binary matching prior build, 100 successor / 10 claimed / 5 quarantined fixture units; exact fresh genesis and digests in report. These are not native qualification.
5. Inspected signer closure, source fixture/log paths and captured localnet receipts. Application signing material stays in process memory in reviewed code; no tracked signer fixture or signed wire artifact found. Additional successful existing self-test observed only infrastructure filenames and normal teardown removed ledger directories. No key contents read or retained.

Files: report, [R3 findings catalog](../audit/R3-FINDINGS.json), six non-executed Markdown defensive acceptance specifications in docs/audit/r3-repros, this handoff and generated handoff/frontier registers. R3-G7b-001 through 006 open; F7-01–29 and F8-01–29 remain open in their design registers; no prior findings closed or modified. No reviewed code, tests, prior handoff, gate, owner decision or package changed. N8/N9 remain owner decisions as supplied; no new oracle or candidate selection. No mainnet, devnet signing/sending or real funds. Synthetic/localnet tests are mechanics evidence only.

## Verification

Before counts from S93 at bc647f6; after from focused and full runner verification. Registered / pass / TODO / fail.

| Suite | Before | After |
| --- | --- | --- |
| Workspace runtime | 3958 / 3824 / 134 / 0 | 3958 / 3824 / 134 / 0 |
| F7 | 2 / 2 / 0 / 0 | 2 / 2 / 0 / 0 |
| F8 | 22 / 22 / 0 / 0 | 22 / 22 / 0 / 0 |
| Localnet offline | 3 / 3 / 0 / 0 | 3 / 3 / 0 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Focused build and 27 existing tests exited 0. Item command: `BARK_VALIDATOR_BIN=/home/bark/.cache/bark-agave/2.3.13/solana-release/bin/solana-test-validator BARK_LOCALNET=1 BARK_FRONTIER_PROFILE=test npm run test:localnet` exited 0. Additional localnet self-test with same environment exited 0. The full runner command (without runner-owned fetch) exited 0 on the first run, on Node 22.23.5 / npm 10.9.9: clean install, build, typecheck, workspace and system counts above (zero skips/cancellations), offline E2E 19/19, all 64 aggregate gates passed. No existing test expectation changed. The runner owns the single commit and post-commit rerun.

# A14 — Fee-only settlement

Date: 2026-12-04

**Disposition: STOP — neither candidate route supplies a proved segregated funding lot for the creator payout.**

## Funding proof and implementation boundary

At base `b3ce071`, F5 can reserve a liability against a synthetic collection. Its collection manifest fixes the verifier to `synthetic-fixture` and the genesis to `synthetic-localnet`. F5's property harness explicitly supplies the proposed claim amount as fixture cash. Paying a creator from a token account populated to match that amount would establish transfer mechanics only. The missing evidence is the original provider fee-only debit, its attributable spendable credit and its exclusive allocation to that right. [F5 session](../../packages/frontier-ledger/src/session.ts) · [F5 property harness](../../scripts/frontier-ledger-properties.mjs)

Neither route supplies that evidence. The Meteora deployment/IDL comparison stopped at A08, the Raydium account layout remains unqualified at A09, and A12 found a retained upgrade authority capable of changing principal policy. A13 supplied no migration receipt. Option 2 has neither a fenced native payout history nor an approved, deposited same-asset reserve with an assigned owner. The first proposed payment would therefore cross the prompt's segregation STOP condition. Devnet faucet availability does not resolve it. [A08](astra-A08-f6-meteora-plans.md) · [A09](astra-A09-f6-raydium-plans.md) · [A12](astra-A12-f7-liquidity-controller.md) · [A13](astra-A13-f8-migration.md)

Step 1 produced the provider-neutral F8 interface. Steps 2–5 stopped before program, client, fallback dispatch and chain tests. No F10 runtime export exists. This handoff, the generated handoff index, and the assumption register and its generator record the disposition. [Destination and rights contract](../frontier/F10-DESTINATION-CONTRACT.md) · [Assumption register](../frontier/ASSUMPTIONS.md)

## Independent review and G8 external

GPT-6.2-Sol, independent specification reviewer, 2026-12-04, requested four amendments. The revised contract binds scope across versions and modes, proves custody and rights at every value-bearing migration prefix, validates mint controls and current evidence revisions, and reserves worst-case top-up capacity before native exposure. The reviewer re-read the revision and concluded, “Accept this provider-neutral specification for F8 synthetic assessment.” Both provider bindings still require evidence. G7 remains open. G8 requires independent frontier review, external audit of an implemented program and payout flow, and Charlie's approval.

| Threat | Invariant and outstanding F10 test |
| --- | --- |
| Principal, another project's balance or an unsolicited deposit pays a creator | Consume only a uniquely attributed fee lot in the owed asset and class. Exercise the shortfall and pre-funded-account cases in §5a.1. |
| A crash, retry or policy rotation pays twice | Keep the reservation through unknown exposure. Atomically consume the canonical leg marker with payment. Replay each durable cut, race two reservations and compare the F5 discharge to the committed debit and spendable credit. |
| Migration changes the recipient or loses prior earnings | Preserve old instruction versions, predecessor rights and exact carry. Test in-flight collection across cutover and the fixed-beneficiary version case. |
| A delayed native payment duplicates a top-up | Lock worst-case capacity before native exposure. Test partial native delivery, unclosed exposure and an underfunded residual. |

All F10 cases above are unexecuted. Planned F10 property seeds are 13, 29, 104729, 20261203 and 2147483647. Devnet evidence is unavailable at the runner-reported 0 SOL balance. No transactions, signatures, explorer links or localnet/LiteSVM payout receipts exist for this run.

ASSUME-SETTLEMENT-OPTION-3 selects the qualification target. ASSUME-Q03-SYNTHETIC-FEE-SHEET applies to fixture accounting. ASSUME-Q05-DENY-EFFECTFUL and ASSUME-Q06-UNASSIGNED preserve the eligibility and funding holds. No F10 assumption was invoked. Production remains blocked on Q01 route and custody, Q02 recipient control, Q03 fee ownership, Q05 eligibility, Q06 roles and reserve, Q08 durable storage/governance and Q09 evidence qualification. F10-01–33 remain open for release, including cross-deployment replay protection, immutable destination binding, evidence invalidation and independent VM/accounting parity. [F10 OPEN register and test matrix](../frontier/onchain-settlement.md)

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,657 / 2,571 / 86 / 0 | 2,657 / 2,571 / 86 / 0 |
| System | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |

The runner verification sequence from `npm ci` through `npm run check` exited 0, including 44 system tests, 19 offline end-to-end steps and all repository checks. The existing F5 fixture harness also ran with `node scripts/frontier-ledger-properties.mjs`. The item-specific on-chain and devnet end-to-end tests are blocked at the funding proof.

# Funded entitlement qualification

26 October Stockholm. Source base `94e4fca8247b9e8e5b776d099e44bcef06dc0d16`. Coordinator review at `4a51bedb1eb0b88e4cef874636e12e78451e0a2b` authorized the finite model and one trusted Bark preview capture. [GATE-RECEIPT.json](../../../../../phase-a/launchpad/entitlement/GATE-RECEIPT.json) records the committed review plus the actual epoch-one claim observed in the root working tree; it explicitly records that the claim bytes differed from the then-committed register. No root register was changed here. Original Phase-A five-engineering-day/$0 bounds remain; no new rates, providers, custody model, claims service or financial protocol is selected.

**Result:** the existing 0.68% illustration balances conditionally with the native creator 5% share plus a same-asset funded top-up; native creator 6% paid to an uncontrolled creator fails the exact-entitlement comparison. Eighteen finite checks pass. This is a **synthetic accounting feasibility check** using supplied receipts. No numerical fit proves real fee-claimer authority, enforceable principal protection, an actual payment or a valid deployed configuration.

## Reuse and proposed tools

[REUSE-PROPOSAL.json](../../../../../phase-a/launchpad/entitlement/REUSE-PROPOSAL.json) and [TOOLS-PROPOSAL.json](../../../../../phase-a/launchpad/entitlement/TOOLS-PROPOSAL.json) preserve the preparation snapshot, ten exact Git source hashes, A–E routes and assessment dimensions. Their old proposed statuses are historical; the later actual coordinator review/claim governs this bounded implementation. Independent acceptance of the new candidate is still separate.

- One invocation of existing **Node v24.19.0** captured twelve exact synthetic `feePreview` inputs/outputs after checking unchanged contract/boundary/primitives/kernel bytes. Capture SHA-256 is `c9c19ceb48d8d16ca2a00d68a54fec053b71b3817e2a2de1c2ddd7b316be8b93`. This is an observed runtime version, not an LLM/model setting or production-stack award.
- The preview remains display-only, `GROSS_QUOTE_INPUT` and component-wise `FLOOR`; it does not choose production rounding. Explicit provider-cost inputs came from the hash-checked accepted `integer_model.py` helper, not a parallel fee engine. Future verification uses frozen bytes; it never reruns Node automatically.
- Python reuses the accepted helper only after checking its source hash and suppresses bytecode writes to its read-only source namespace. The in-memory original code is limited to allocation and supplied-receipt conservation. No server, database, authentication, signer, transaction builder, claims endpoint, controller, worker or automation.
- Cached DBC `state/fee.rs` from pin `91e696eef6a3764157220f6c104f079b7830fc04` was read as text to bind buy/sell fee-asset modes. No upstream code ran, network request occurred or dependency was installed.

## Finite acceptance scope

[ACCEPTANCE-PROPOSAL.json](../../../../../phase-a/launchpad/entitlement/ACCEPTANCE-PROPOSAL.json) preserves the nine original case groups. [RESULTS.json](../../../../../phase-a/launchpad/entitlement/RESULTS.json) records deterministic outcomes as integer strings and labelled rational carry:

| Case | Synthetic result and limitation |
|---|---|
| Existing 1,000 quote-unit illustration | Preserve total 6.80 = provider 1.36 + creator 0.30 + restricted support 0.50 + service cashback 1.50 + direct referral 0.471 + Bark 2.669 before other costs. No extra user charge or guaranteed margin. |
| Native creator 5% | Native 0.272 plus a 0.028 same-asset top-up fits inside supplied partner funding 5.168 after preserving the other obligations 5.14. Creator top-up is blocked until the native payout is settled and counted once; a label is not real proof of claimability. |
| Native creator 6% | Native 0.3264 exceeds 0.30 by 0.0264. Uncontrolled overpayment fails fit; no clawback, negative liability, rounded-away amount or raid of other funds. Any different mechanism remains separately unqualified. |
| Fee asset and basis | Bind chain/mint/program/decimals/mode/recipient. Quote-input buy and pre-fee quote-output sell are distinct bases. Output-token buy fees in base tokens do not fund quote-denominated obligations without an explicit, qualified actual conversion; the model cannot invent that conversion. |
| Small atomic trades | Twelve inputs expose preview component floors versus native total-fee ceiling. Example 147 atomic units gives zero preview fee but one native fee unit; that unit is restricted with unqualified ownership, not operations profit. This isolates fee arithmetic, not full-swap admission/fillability. |
| Aggregate/partial/unknown claims | Conserve each asset and mode separately. Partial receipts leave the remainder owed; unknown stays unresolved. Correlation, retry and replay cannot create a second debit/credit or spend unconfirmed funding. This is supplied-receipt arithmetic, not real authentication or settlement proof. |
| Negative controls | Wrong asset/program/decimals/mode/recipient, insufficient or unclaimable funding, stale/colliding correlation, duplicate/unknown outcomes and tampered inputs reject without manufacturing funds or permissions. |

The unchanged 0.68% hypothesis remains 0.60% service, 0.03% creator and 0.05% restricted support, with the selected comparison's provider deduction inside service where compatible. Cashback remains on eligible service; direct referral remains on contribution after cashback and actual provider cost. Economic **Configuration A** and protection **Candidate A** are separate: provisional net-target recalibration does not authorize private withdrawal of the 11% timed/25h or 89% protected principal. No tools-store 15%/85% applies to token trades.

The source mode mapping is explicit: quote collection charges quote input on buys and pre-fee quote output on sells; output-token collection charges base output on buys and quote output on sells. The existing preview supplies frozen quote-basis entitlement quantities, not a provider sell quote. A base-token fee cannot fund those quote obligations without an actual qualified conversion; the mismatch case fails. Asset identity includes chain, mint, token program and decimals, as well as account mode and fee input/output context.

Accrued, uncollected, supplied-settled funding, claimable cap and paid are separate. Unknown receipts create no spendable funding. Partial confirmed payments reduce debt only by the observed cumulative delta; an unresolved remainder stays reserved and blocks a new attempt for that recipient. Conclusive nonexecution permits only an explicit new synthetic attempt. Exact replay is idempotent; a changed replay, duplicate economic funding event, overclaim or wrong recipient rejects. LP principal, customer deposits and unsupported subsidy labels reject as funding. These checks validate supplied fixture fields; they do not authenticate real source-of-funds or chain evidence.

Conditional rational/subatomic carry is shown separately: 10,000 one-atomic-unit inputs have an exact creator fraction totaling 3 atomic units while per-trade floors award zero. This does **not** select a production rounding/carry rule, prove who owns residual fees or fund a claim. Rational quantities never enter the integer claim book automatically.

Preferred qualification direction is a **segregated restricted earned-fee claim arrangement**, with exact owed entitlements and recipient control. It is not an arbitrary operator ledger or selected custodial master wallet. Existing claim rights, small-balance carry-forward and valid recovery are preserved. Actual fee-claimer/holder ownership, collection/transfer rights, recipient controls, source funding and principal protections remain **conditional/unqualified**, including both position-owner branches and integer dust. This model builds none of that financial machinery.

## Gate and completion boundary

The finite source/model checks are reproducible without another Node invocation:

```sh
python3 phase-a/launchpad/entitlement/test_model.py
python3 phase-a/launchpad/entitlement/check.py --verify
```

`--write` deliberately creates/refreshes results after reviewed changes; default/`--verify` writes nothing. Optional `--cache` reads existing Git objects to recheck the fee-mode excerpt, never fetches. Tests include frozen-preview tamper, asset/mode/basis/recipient failures, insufficient funding, native overpayment, unknown/partial/retry/replay, rounding restrictions and conservation. Independent review of the frozen candidate is required; no prior pass is transferred.

New spending/dependencies are zero. No vendor/SDK execution, network, account, funds, live claim, protected access or other-worktree modification occurred. Actual collection, conversion, signing, support and infrastructure costs were not measured; 2.669 remains before those costs. Effective model/effort/speed and inference costs are unobservable. No production acceptance, new authority or wider service is implied.

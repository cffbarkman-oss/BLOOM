# Proposed migration, recovery and upgrade control

26 October 2026. Architecture preparation only; qualified verdict `BLOCKED_NO_APPOINTED_REVIEWER`. All diagrams express required/proposed control, not existing accounts or passed security tests. Actual program IDs, PDA derivations, native upgrade authorities, counterparties and transaction boundaries remain null.

## Account and asset authority

```mermaid
flowchart TD
    U[User: scoped create or trade authority] --> C[Curve source accounts and config: actual authority unknown]
    U --> D[Direct paired funding: separate config and original payer]
    C --> G[Admitted graduation: source and net destination proof]
    G --> P[P1 constrained owner proposal: every actual position NFT]
    D --> P
    P --> B[89% / timed 11% categories, residuals, successors]
    K[Keeper or fee caller: no principal key] --> T[P1 typed entry points only]
    T --> P
    P --> F[Authenticated native fee claim to restricted owner destinations]
    F --> R[P2 collection receipt and asset-specific restricted funding]
    E[Authentic exact execution/accrual proof: mechanism unknown] --> O[P2 immutable accrued obligation and beneficiary version]
    R --> O
    O --> Q[Beneficiary-bound claim, reservation and reconciliation]
    Q --> X[Entitled user / charity / holder destination]
    P --> M[Only admitted rights-preserving migration]
    M --> S[Equally protected successor; no private principal destination]
```

The collection arrow does not imply accrual verification. P1/P2 do not hold user wallet roots or provide general signing/custody. The creator receives reward rights under its original terms, not an unrestricted position key. Both curve authority before graduation and direct initialization remain independently necessary; a good post-migration holder cannot repair an unconstrained earlier path.

## Migration transaction contract

```mermaid
stateDiagram-v2
    [*] --> ProtectedSource
    ProtectedSource --> Prepared: compatible destination + exact terms + original scope
    Prepared --> ProtectedSource: cancel before any economic step, conclusively unused
    Prepared --> Moving: admitted atomic operation or constrained staged step
    Moving --> AwaitingEvidence: submitted / partial / unknown
    AwaitingEvidence --> AwaitingEvidence: inspect same intent; no second economic attempt
    AwaitingEvidence --> SuccessorVerified: finalized authentic reconciled destination and successor controls
    SuccessorVerified --> Complete: consume source once, preserve fees/debts/lineage
    AwaitingEvidence --> ConstrainedRecovery: authoritative nonexecution or exact partial-state evidence
    ConstrainedRecovery --> AwaitingEvidence: resume same admitted transition
    ConstrainedRecovery --> ProtectedSource: proved rights-preserving rollback only
    Complete --> [*]
```

The transition manifest binds every source position/category/NFT, asset mint/program/decimals, destination config/program/pool/positions, exact successor terms, receipt/cost/expiry/range bounds, original authority, economic intent and step/attempt identities. Missing numbers remain null and block execution; this design selects no new numerical tolerances.

Prefer an atomic source-to-protected-successor operation **if actual interfaces and size/compute limits support it**. Staged migration is a separate compatibility branch: transit accounts must be equally restricted, no intermediate amount is user-spendable or privately refundable, and every interruption has a proved safe next step. If a staged route cannot resume or return to an equally protected state without discretionary power, it is blocked. No new general escrow service is proposed.

Adversarial cuts are required before every write/transfer and between each CPI/transaction: both positions admitted, first branch moved, residual pending, source debit unknown, destination created but proof missing, duplicate/reordered confirmation, payer fee exhausted, expiry/keeper/signing loss, token-program anomaly, native-code upgrade and conflicting recovery. Each cut preserves the actual prior movement and original claim/authority history. A recovery button or timeout is not proof of nonexecution.

The native 25-hour release changes category availability only. It cannot move the state machine into private withdrawal. Nonredeemable native minimum liquidity and separately owed fees remain accounted for; closing an account cannot establish literal full pool recovery or extinguish beneficiary debt.

## Claims and service loss

```mermaid
stateDiagram-v2
    [*] --> AccruedUncollected
    AccruedUncollected --> Backed: authentic source + actual available earned fees
    Backed --> Reserved: beneficiary and fixed destination validated
    Reserved --> PendingUnknown: submitted or receipt missing
    PendingUnknown --> PartlyPaid: finalized authentic reconciled new delta
    PartlyPaid --> PendingUnknown: unresolved reserved remainder
    PendingUnknown --> Paid: finalized authentic reconciled attributable payment
    PendingUnknown --> Backed: conclusive unused reservation only
    Paid --> [*]
```

PS06 approves carrying accrued fractions without forfeiture below an asset's transferable unit; account/display rounding is distinct. Confirmed progress may be shown separately, but final settlement requires finalized, authentic, reconciled evidence. This does not impose finalized commitment on every RPC read or transaction-construction step. Service loss/restart reconstructs source receipt consumption, accrued beneficiary versions, backing, pending reservations and cumulative paid amounts from durable independently reconcilable records. A queue reset cannot release an unknown claim. The beneficiary must have a qualified route to inspect/claim/recover when Bark UI, fee collector or routine keeper is unavailable; no promise of manual support is an enforcement mechanism.

Rotate/revoke routine collector/keeper permissions without changing existing protection, debt or destination. User wallet recovery and qualified existing independent exit remain separate from protected-project recovery. Emergency containment may stop new risk; restart requires existing independent reconciliation/approval and actual named roles later. Neither containment nor restart may substitute a new recipient, rewrite bounds or release private principal.

## Upgrade graph and the unavoidable compatibility question

```mermaid
flowchart LR
    GP[Governance proposal or operator] --> A[Typed request only]
    A --> P1[P1 invariant kernel: design, not deployed]
    A --> P2[P2 invariant kernel: design, not deployed]
    P1 --> N[Native program and pool/config]
    P2 --> TK[Actual token program and extensions]
    AP[Versioned adapter for new eligible activity] --> P1
    UP[Native program loader / upgrade authority UNKNOWN] -. can change downstream execution .-> N
    UK[P1/P2 loader / upgrade authority NOT SELECTED] -. must not weaken accrued rights .-> P1
    UK -. must not redirect owed funds .-> P2
```

A constrained wrapper is insufficient if its own upgrader can replace the kernel or if the actual native program/upgrader can drain principal regardless of wrapper signatures. Pinning an ID/code hash, monitoring upgrades, pausing new activity, waiting 48 hours or using a multisig may support operations; none proves existing assets remain protected after a harmful upgrade. Actual loader/program-data/authority/config/operator powers must be verified separately. No upstream upgrade authority or immutability is inferred from a source repository.

Recommended design for review: immutable or equivalently non-bypassable existing-rights invariant enforcement, with separately admitted versions for **new** eligible positions and typed rights-preserving migration for old ones. This is not approval of a particular immutable program or upgrade policy. Ordinary quorum changes, an adapter registry, emergency administrator, off-chain root writer or rescue key must not bypass old protections or owed beneficiaries.

The review must resolve bug liveness: if the invariant kernel is unavailable or wrong, can a typed recovery preserve the same rights without relying on the broken logic or enabling a general withdrawal? A new unconstrained “rescue” authority merely trades one violation for another. If a safe recovery route is impossible under the actual protocol/upgrades, record the specific safety/liveness conflict and stop that candidate. Do not promise that immutable code is bug-free or that a new code version can rewrite existing contracts.

## Smallest later boundary

Preparation may complete now; the qualified verdict remains blocked until a qualified uninvolved Solana/security reviewer is actually appointed. PS06 prefers Neodyme first, Sec3 alternative, without an appointment, named lead, confirmed independence/availability/terms, contact, source disclosure, funding or hiring/payment authority. The product AI reviewer is not that appointment; qualified verdict remains blocked.

The smallest useful next design step is a qualified account/upgrade/accrual-proof review of this frozen manifest. Required inputs are actual deployment/loader/authority/config/token details and source-use clearance, obtained only under separately scoped read-only permission where unavailable locally. The review should select or reject a concrete accrual/collection proof path, assess both initialization/migration routes and explain whether any immutable-or-equivalent kernel plus recovery can meet existing rights. Stop on inaccessible/unlicensed source, unsupported authority, any necessary execution/network/install/funds or material rights/economic conflict.

If that review supports implementation, return one bounded P1/P2 proposal with exact files, layout/PDA/interface/dependency closure, authority/recovery choices, independent security test scope, effort/cost limits and separate owner authorization. No such code batch starts from PS04-A01. Offline instruction construction still requires complete fixtures, admitted installation/execution and transport/signing denial; high-level unsigned builders are not proven offline. Deployed/funded qualification, operator appointment/funding, final rates and release require their separate gates.

B1 reserve/replenishment does not qualify a mechanism or cap loss. The same review should identify common-cause exposures across all positions/beneficiaries and distinguish ordinary O coverage from excess incident J and R compensation. D/W/O inputs in this directory feed the root-owned three-/six-month funding comparison; inaccessible funding A remains unknown, not assumed zero or available from protected/owed funds.

## PS06 preserved policy boundary

Accrued beneficiaries retain rights through every transition, upgrade and recovery. Asset owed is paid; optional conversion stays off absent separate complete consent and quote fields, and failure preserves the original obligation. An unknown transition/payment requires reconciliation before another economic effect. Verified uncontested compensation portions are payable only through funded controls, with no new pilot deductible or invented cap/guarantee/deadline. Separate preparation/approval, uninvolved appeals, named primary/backup roles and stronger existing quorum/recovery requirements remain. Three-month normal operating runway is the planning target, six-month the comparison; B1 remains selected, funding/amount/access unresolved.

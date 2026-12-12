# Proposed architecture and preserved rights

## Separate the protected assets from the payable rewards

The proposed architecture has four responsibilities, whose exact implementations remain to be qualified:

1. **Liquidity controller:** owns or constrains every relevant position authority and admits only operations consistent with the approved protection and migration rules.
2. **Fee collection adapter:** collects authenticated earned fees using the narrowest supported permissions, without principal-removal authority.
3. **Restricted reward funding and entitlement accounting:** associates actual receipts with exact beneficiary obligations, separates unpaid amounts from available funding, and restricts payout destinations and authority.
4. **Claims and recovery interface:** exposes accrued, uncollected, funded/claimable, pending and paid states; reconciles uncertain outcomes before any second payment.

These are logical boundaries, not a selection of four services, databases, programs or new wallet custody. A ledger records obligations; it cannot by itself enforce who may take the assets. The proposal must identify that enforcement and demonstrate beneficiary access and recovery when Bark's interface or routine operator is unavailable.

## Requirements already approved

| Requirement | Qualification must preserve |
| --- | --- |
| Candidate A protection | Approved 11% timed/25-hour arrangement and 89% protection. Expiry does not grant a private principal-withdrawal right. |
| Every principal branch | Both recipient branches, rounding residuals, splits, successor positions and permitted migrations inherit the relevant restrictions. |
| Migration and recovery | Destination, net receipts, costs and interruption recovery must respect approved rights. Native permanent locking is not a substitute if it prevents required migration. No literal full-pool-drain promise. |
| Supply and net targets | Preserve 1 billion maximum supply and approved curve-pool net targets of 200 million base and 25,000 quote. Direct-funded creation remains a separate supported path with its own qualified configuration. |
| Configuration A economics | Preserve the provisional 0.68% curve hypothesis, approved recipient allocations and exact creator obligations. These are not finalized production prices. |
| Funding | Only authenticated, available earned fees allocated for the obligation. No LP principal, customer deposits, other owed rewards, compensation funds or unsupported subsidy. |
| Administration | Operational recovery and emergency containment cannot rewrite existing protections, redirect owed funds, erase obligations or manufacture user consent. |
| Failures | Unknown is not failed. Reconcile first; prevent duplicate debit, payout and migration. Owed balances survive service interruption and case closure. |

The fee-inclusive gross inputs depend on the complete fee mode and integer configuration. Earlier arithmetic illustrations are not universal production presets or new direct-pool defaults.

## Protection qualification

The current named evidence supports using native fee delegation as a component. It also shows why enforcement must sit at the actual owner/authority boundary: an NFT owner can bypass delegate restrictions, change permissions and control split/successor paths. A generic multisig governs who approves actions but does not enforce Bark's principal rules.

For each proposed candidate, provide:

- Exact source/version and applicable deployed program, interfaces and upgrade authority.
- An authority map covering ownership, delegation, transfer, split, close, administration, upgrades, emergency actions and recovery.
- Every asset destination and the enforcement that prevents an unapproved destination.
- Treatment of both recipient branches, residuals, successors and post-expiry principal.
- Permitted migration sequence, failure states and independent recovery.
- Integration and maintenance costs, external dependencies and source-use permissions.

Prefer a suitable existing implementation. Where there is no complete reusable candidate, isolate the smallest missing enforcement component and present its design, alternatives, threat model, review requirements and estimate. That proposal is the next architecture decision; this selection does not authorize writing a controller.

## Settlement qualification

The primary path must bind actual earned-fee receipts to beneficiary obligations and restricted payout authority. Identify the authoritative receipt, token mint/program/decimals, fee mode, trade side, collection status, finality rule, payout destination and retry identity. Prove that the same receipt cannot fund multiple obligations or payments.

Exactness is defined in the payable asset's atomic units under an explicit proposed rounding/carry rule. Fractional accounting is not spendable funding. Dust, collection delays and claim costs must be disclosed without silently erasing entitlements. Production rounding, fee incidence and any conversion mechanism remain unresolved configuration commitments.

The accepted synthetic example shows 0.272 native proceeds plus 0.028 same-asset top-up reaching a 0.300 obligation. It proves supplied-receipt arithmetic only. Native 6% producing 0.3264 cannot be treated as exact through an unauthorized clawback. Base-token fees cannot silently fund a quote-token claim without qualified conversion and its costs.

## Fallback conditions

The fallback remains eligible for comparison if the primary mechanism cannot be made compatible, or if evidence demonstrates a meaningful security, reliability or total-cost advantage. It must pass the same rights and funding tests plus reconciliation of two payout streams.

Present a comparison of primary and fallback using the same trade/asset/rounding/failure cases. Count native amounts as paid only when confirmed for the correct recipient. An unknown native payment must not trigger a duplicate top-up. Preserve obligations across a proposed mechanism transition and prevent the same trade from entering both systems.

Recommendation: return a concrete mechanism recommendation with evidence and costs before production selection. Approval of a fallback direction is not automatic operational failover, a supplier award or permission to change economic rights.

## Evidence basis

[Reviewed source comparison](https://github.com/cffbarkman-oss/BLOOM/blob/4211308393afe5195bc275f213d402e858d42f6c/docs/bark/phase-a/2026-10-25/launchpad/HOLDER-AND-SETTLEMENT-OPTIONS.md), [current review receipts](https://github.com/cffbarkman-oss/BLOOM/blob/4211308393afe5195bc275f213d402e858d42f6c/docs/bark/phase-a/2026-10-25/CONTINUATION-REVIEW.json), and [configuration and cost gaps](https://github.com/cffbarkman-oss/BLOOM/blob/4211308393afe5195bc275f213d402e858d42f6c/docs/bark/phase-a/2026-10-25/launchpad/CONFIGURATION-A-READINESS.md) at the pinned commit define the current evidence boundary. No inspected named component is yet a fully qualified constrained holder; actual fee collection and funded settlement remain unqualified.

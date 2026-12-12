# Bloom launchpad feasibility and planning pack

23 October 2026 · Version 1 · Documentation and public-source research only

## Assessment

The approved launchpad has a credible technical path, but no complete eight-network implementation has been demonstrated. Existing wallet, messaging, pool and routing services can cover substantial components. Bloom still needs its own orchestration, supply reconciliation, protected-liquidity controls, fee/reward accounting and recovery behavior. Those integrations and controls are the critical work, not the token-creation form.

Recommend a **hybrid architecture**: reuse qualified infrastructure and liquidity protocols, implement a small reviewed set of Bloom-specific financial contracts and accounting services, and qualify the complete workflow on every target network. This is a recommendation for planning, not provider selection or implementation authorization.

## Read in this order

1. [Network and provider feasibility](01_NETWORKS_AND_PROVIDERS.md): eight-network matrix, alternatives, evidence limitations and vendor questions.
2. [Architecture and authority boundaries](02_ARCHITECTURE.md): what Bloom owns, what it integrates, supply and recovery design.
3. [Economics, costs and numerical conflicts](03_ECONOMICS_AND_COSTS.md): provisional fee reconciliation, infrastructure scenarios and spending boundaries.
4. [Delivery sequence and acceptance](04_DELIVERY_AND_ACCEPTANCE.md): effort ranges, dependencies, evidence gates and tests.
5. [Risk register and owner decisions](05_RISKS_AND_OWNER_DECISIONS.md): grouped consequential choices, with recommendations and alternatives.
6. [Preservation and engineering handoff](06_HANDOFF.md): exact next work, document authority and versioned handoff instructions.
7. [Source register](07_SOURCES.md): primary pages read, retrieval limits and unresolved conflicts.

The [approved decision ledger](../LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) remains the product authority. This pack advances its four preparation packages; it does not silently close engineering, security, commercial or legal qualification gaps.

## Most consequential findings

- **Eight networks remain the target.** Solana and Robinhood retain the highest day-one depth priority. Official documentation now describes Robinhood and Arc mainnet infrastructure; earlier testnet-only assumptions would be stale. This is documentation evidence, not an independent chain-health or deployment test. See sources S01–S02.
- **Funding and new-token transport are separate.** A bridge that moves USDC does not automatically move a token just created by a Bloom user. The architecture must deliberately support both, plus remote buys and sells before graduation.
- **Quote assets differ.** Circle's registry lists native USDC on six of the eight targets; Robinhood and BNB require separately qualified alternatives. Circle's BNB CCTP entry is USYC-only. Do not label a bridged asset native USDC. Sources S03–S04.
- **A venue can change the economics.** Meteora documents a migration deduction from both liquidity sides. Pool fees and provider shares also differ from Bloom's illustrative 0.12% LP and service-fee assumptions. Preserve net reserves and the total supply budget when recalculating; do not silently reduce them. Sources S09–S11.
- **Protected liquidity and later migration need a precise contract design.** Irretrievably burning a position can prevent the approved migration capability; unrestricted operator withdrawal would violate protection. Neither is an acceptable shortcut.
- **Stock rewards are a distinct delivery dependency.** Their ambition remains approved, but instrument rights, provider access, regions and release timing remain open. A crypto reward ledger is not a brokerage account.

## What is ready, and what is not

| Ready now | Still needs evidence or a decision |
| --- | --- |
| Approved product scope and provisional numerical baseline | Final contract/provider combination and exact deployed versions |
| Document-based provider shortlist | Per-direction, per-asset routes and actual recovery tests |
| Proposed modular architecture and acceptance inventory | Security/authority design approval and independent review |
| Transparent cost formulas and delivery ranges | Actual workload, vendor terms, staffing and budget |
| Local versioned pack, mirror and checksum preservation | Correct remote repository reconciliation and verified commit |

No chain is marked production-qualified in this pack. No RPC state calls, live quote requests, signatures, accounts, deployments, installations, paid experiments, donations or transfers were performed. All new architecture, schedules and budgets are proposed. AstraSol and CONTROL were not accessed or changed; Bloom planning received full attention. The broad model experiment remains deferred until representative integrated workflows exist.

## Recommended next discussion

Review **architecture and control boundaries** together: existing services plus narrowly scoped Bloom contracts; one canonical supply; and constrained liquidity/messaging administration. Then validate the fee-inclusive templates against the chosen candidate protocols. There is no need to restart the long series of minor policy decisions.

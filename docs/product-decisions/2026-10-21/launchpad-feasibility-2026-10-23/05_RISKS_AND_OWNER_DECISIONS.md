# Risk register and consequential owner decisions

23 October 2026. Findings and recommendations, not new approvals. Product choices already settled stay settled. Small operational settings should be resolved in their workstream and surfaced only when they change user rights, scope, economics or material risk.

## Risks and closure evidence

| ID | Finding / impact | Proposed response and closure evidence | Accountable function / gate |
| --- | --- | --- | --- |
| R01 | Chain listing mistaken for complete launch support | Exact asset/provider/template matrix and LP-03/04 receipts | Integrator; architecture/integration |
| R02 | Fresh-token mint/bridge mismatch or duplicate supply | Canonical supply design, pinned permissions, adversarial reconciliation | Contract specialists; before contract selection |
| R03 | Immutable lock prevents approved migration, or controller can steal LP | Inspect position rights; enforce constrained destinations and principal preservation | Contract/security owner; before financial implementation |
| R04 | Provider fees break 25k net reserve or 80/20 inventory | Fee-inclusive model and actual venue configuration; revise provisional values explicitly | Economics/contract owner; before template freeze |
| R05 | Uncollected external trades counted as Bloom revenue | Separate protocol-enforced versus interface fees; revenue sensitivity | Commercial/backend owner; budget |
| R06 | Missing native USDC on Robinhood/BNB | Exact issuer/representation and fixed-quote alternative qualification | Integrator; per-network launch config |
| R07 | HyperEVM swap coverage mistaken for primary-pool capability | Identify compatible pool creation/deployment and license | EVM specialist; Stage A |
| R08 | Missing representative test transport, especially Robinhood/HyperEVM | Local proofs plus explicit remaining mainnet qualification plan | Integrator/security; integration gate |
| R09 | Arc native/ERC-20 denomination or source-mode confusion | Exact interface/decimals tests; resolve Circle/aggregator fast-mode terminology | EVM/backend owner; integration gate |
| R10 | Stale index/reorg/bridge escrow creates false holder rewards | Finalized balance intervals, reproducible proofs, correction/double-claim tests | Accounting owner; payout gate |
| R11 | Signature/streaming costs erase small-trade contribution | Measure usage, obtain commercial terms, model failures and margins | Commercial/operations; budget |
| R12 | Charity/stock payout promised without access or eligibility | Written provider flow and region/instrument matrix; receipt/rejection behavior | Legal/commercial; release boundary |
| R13 | Admin compromise or broad emergency powers defeats user control | Narrow roles, independent approvals, immutable constraints and recovery drills | Security/owner; authority approval |
| R14 | Cross-chain timeout leads to refund plus later fill | Idempotent intent/receipt ledger and protocol-specific terminal states | Backend/security; LP-13 |
| R15 | Never-expiring curves create unlimited indexing/storage cost | Demand-aware event processing, retention/replay plan and transparent inactive views, preserving access | Backend/operations; load test |
| R16 | Same-computer mirror mistaken for durable remote history | Reconcile real repo, documentation branch/commit/PR and remote hash | Integrator; engineering handoff |
| R17 | Full milestone quietly reduced by staged build | Trace all approved requirements; incomplete rows remain open | Integrator/owner; milestone acceptance |

## Four grouped owner choices

These are prepared for discussion, not automatically selected. Detailed recommendations live in the linked pack documents.

### 1. Architecture approach — recommended next

**Option 1:** Use an existing launchpad's complete mechanics. Lowest custom work, but may require changing approved economics, liquidity rights and coverage.

**Option 2 — recommended:** Existing infrastructure/AMMs/transports plus narrowly scoped Bloom contracts, orchestration and accounting. Keep the approved experience and qualify each component against it. This balances reuse with necessary control; it still requires independent review.

**Option 3:** Mostly custom bridge, market and wallet infrastructure. Maximum flexibility, substantially greater risk, cost and maintenance.

Approval of Option 2 would select a design approach only. It would not select vendors, sign contracts, authorize implementation or permit spending. Changing this later becomes expensive once financial contracts and token families exist.

### 2. Supply and administrative trust

Compare canonical fixed-supply original plus backed representations against direct burn/mint across chains. Recommend qualifying the canonical model first for compatibility with fixed-supply launch venues, while retaining direct burn/mint if exact evidence makes it preferable.

Pair that with a concrete authority map: who may change peers/verifiers, pause affected routes, release upgrades or migrate protected positions. Recommend constrained, independently approved administration with no general principal withdrawal. Exact quorum/delays need the actual design and available operators, not a speculative policy questionnaire.

The owner must approve material trust and recovery trade-offs before contracts embody them. No unrestricted operator custody or creator inflation is inferred from existing product approval.

### 3. Economic template and provider trade-offs

Choose whether to preserve provisional numerical settings exactly through more custom work, or preserve the agreed economic principles while revising numbers to qualified venue costs. **Recommend the latter:** net usable reserves, honest all-in charges and one supply budget take priority over copying an illustrative 0.12% LP rate or retaining incompatible 80/20 gross allocations.

Bring the fee-inclusive alternatives before choosing exact parameters. No fee increase, supply change, provider charge pass-through or subsidy is approved by this recommendation. Revisit wallet commercial terms and small-trade contribution before finalizing a budget.

### 4. Stock-reward release boundary and delivery authorization

The full stock-reward ambition remains in the product. Alternatives are to require a qualified stock-delivery path in the first completed launchpad milestone, or explicitly stage that optional destination while retaining crypto/charity distributions and the long-term commitment. **Recommend staging stock delivery only if provider qualification cannot meet the milestone**, with explicit owner approval; it cannot be silently omitted or replaced with a mislabeled token.

After architecture and budget are concrete, separately authorize the initial engineering tranche, responsible people, permissible environments and spending cap. Preserve the full eight-network launchpad milestone regardless of internal sequencing. This pack itself does not authorize that tranche.

## What can be resolved without another product decision

Read-only contract/configuration comparisons, exact source/version checks, cost arithmetic, draft interface/state diagrams, reproducible test inventories and documentation reconciliation can proceed within the current planning scope. Numerical operating details such as batching frequency should be proposed during their implementation stage unless they change rights or significant costs.

Do not reopen the choice of fast standard launches, optional AI, broad network target, one token family, zero-team default, protected core, no inactivity sweep or creator-controlled share routing. The open questions concern how to deliver those choices faithfully.

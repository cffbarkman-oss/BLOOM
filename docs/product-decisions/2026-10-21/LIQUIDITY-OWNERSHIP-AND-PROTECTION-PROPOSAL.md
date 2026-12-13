# Liquidity ownership, withdrawal protection and migration — owner decision proposal

23 October 2026. Owner approved Option 2: protected core liquidity, constrained migration, separate fee rights and disclosed additional-LP rights. Product planning only; no deployment, custody change, liquidity lock, transaction, implementation or spending.

## Current status reconciliation — 23 October 2026

See the [consolidated launchpad readiness review](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) for current approval, provisional-setting and dependency status. Earlier alternatives, recommendations and dated pending references below are retained as history; they do not reopen a subsequently approved choice. This pointer does not finalize provisional numbers or authorize implementation.

## Approved basis

[Funding Option 2](LAUNCH-FUNDING-AND-QUOTE-ASSETS-PROPOSAL.md) is approved. Preserve the [primary market with optional funded local pools](MULTICHAIN-LIQUIDITY-AND-GRADUATION-PROPOSAL.md), one global token, both liquidity paths and provisional numerical baseline. Core launch liquidity must be protected from unilateral creator withdrawal; exact control/lock policy was explicitly open. Creator freedom and warning-first admission do not silently cancel the previously agreed standard-template constraints. This proposal establishes a template offered to creators, not an exception committee for ordinary launches.

## What ownership means here

Distinguish operational control of the LP token/position, entitlement to trading fees, ability to withdraw its underlying assets, and any legal/beneficial ownership classification. The contract controller is not automatically a creator or Bloom treasury asset. Legal classification and contractual roles remain separately unresolved; no DAO, token-holder redemption claim or charitable ownership is invented.

Core launch position: the actual position created using the reserved graduation inventory and accumulated reserves, or the expressly committed core position of the direct-funded template. It is not every position or all funds ever added to the same pool. Additional LP positions can have separate rights. Token holders remain free to trade through executable markets; LP withdrawal controls do not lock all holders' tokens.

## Options

1. Permanent immovable core lock: use a validated mechanism that permanently prevents redemption/removal and also prevents moving that position to a new venue. Strong simple constraint but can strand liquidity in an obsolete or impaired pool. Fee access depends on implementation; do not assume destroying LP tokens retains a fee claim. Permanent does not mean risk-free or constant reserve value.
2. Protected core position with constrained migration (recommended): no discretionary payout of core assets to creator, Bloom treasury or an individual; no automatic unlock date. A reviewed controller can move core assets only through restricted procedures to qualified replacement liquidity or a restricted recovery state. Fee rights remain separate. This is a managed protection policy, not an immovable burn or proven universal contract mechanism.
3. Disclosed timed core lock: creator/funder can withdraw after an agreed term, with schedule, rights and future depth loss clearly visible. Makes capital recoverable for funders but introduces a known potential liquidity cliff. Choosing it would replace the recommended no-personal-withdrawal core model for that template. No lock duration is invented here; third-party LPs may already have different rights independently of this choice.

## Approved Option 2 direction

### Core position and capital commitment

Hold the core LP position in a qualified restricted contract or equivalent reviewed mechanism, rather than giving its unrestricted withdrawal credential to the creator or Bloom operator. Neither one creator nor one Bloom administrator should be able to withdraw or transfer that credential to themselves. The policy has no scheduled personal unlock. Any required controllers, upgrade paths and allowances must be included in the actual authority analysis; multisig alone is not proof of immutable protection.

For the standard direct-funded template, require the supplying creator/partner to expressly agree before committing their capital that the core position is protected under these terms. Do not suggest they can reclaim it later because they funded it, and do not silently seize or convert existing wallet holdings into protected liquidity. Routine creation remains automated once an authorized supported template is selected. Alternative timed-lock templates can be considered separately, not silently enabled as a warning-only bypass of this approved-template choice.

For curve graduation, reserve funding comes from trading under the disclosed curve policy, not an unearned creator grant. Do not give the creator the ability to cash out the entire launch position as project revenue. No particular legal beneficiary, governance token or distribution on dissolution is selected by this proposal.

### Fees versus principal

Fee collection may distribute only the amounts attributable to earned fees under the separately approved economics and actual venue mechanics. The final allocation among creator, platform, LP-related purposes or reinvestment remains unapproved where the existing fee model is still provisional. No new extra charge or automatic 100% creator fee entitlement.

Some pools separate fee claims; others accrue fees inside position value. Any permitted fee extraction must demonstrate that it does not bypass the principal protection policy, including rounding and accounting effects. Do not promise generic fee collection across every venue before qualification. Transfer of a fee entitlement, if supported and authorized, must not convey principal-withdrawal powers. No lending, pledging or borrowing against protected core assets in the default template.

### Migration boundaries

Allow a documented improvement or necessary repair only to a qualified destination preserving the token family, quote policy and applicable protection rights, with explicit inventory and cost reconciliation. Same-chain replacement and cross-chain relocation have different risks; automatic cross-chain rebalancing is not approved. Changing quote asset, liquidity strategy or user rights is a separate material change, not routine migration authorization.

Require reviewed destination rules, separation of proposal/approval/execution where feasible, independent approval, public notice and a delay for ordinary migration, an auditable onchain record, execution bounds and a verified destination receipt. Exact controller membership, quorum, notice/delay periods and permitted cost amounts remain open. Controllers must be unable to bypass protection through position transfer, broad approvals, upgrade authority, arbitrary external calls, extreme-price swaps, ineffective concentrated ranges or false destinations. Same-token address or nominal asset conservation alone is insufficient evidence of maintained usable liquidity.

Assess quote and token amounts, actual executable depth, pool price/ranges, destination costs and temporary trading interruption. Liquidity value cannot be guaranteed identical because markets move and execution costs exist; avoid promising permanent $25k reserves. Any unavoidable costs need explicit authorized bounds and transparent reconciliation, not hidden treasury deductions. Route residual balances back to the restricted controller rather than personal accounts. Do not count assets as available in both source and destination during migration.

Emergency powers should be narrowly defined and should not become an arbitrary rescue-to-wallet function. They may stop unsafe management actions; any ability to remove assets from a compromised venue requires a separately reviewed path into restricted custody and a recovery/redeployment plan. Do not imply a controller can pause the underlying public market or prevent all losses. Exact emergency permissions must be approved and tested before launch; the proposal does not authorize their use today.

A normal cross-chain expansion is funded by additional capital under the existing decision; do not drain the core primary position simply to advertise more networks. Any proposed relocation of protected core liquidity must meet these stronger migration conditions, not ordinary creator editing permissions.

### Independently added liquidity

Creators, holders and professional providers can add separately identified positions with their own disclosed withdrawal rights. Require explicit opt-in if they choose a protected position; do not automatically lock unrelated capital forever. Their position withdrawals must not unlock the protected core position. Show protected, timed-lock and removable positions separately with actual share/depth methodology and timestamps. A pool containing some protected liquidity cannot be labelled entirely locked.

Secondary pools may include removable third-party positions; show their rights without claiming the token is untradeable or automatically blocking discovery. Protection policy is not a guarantee of project quality, asset value or executable depth. A concentrated position outside the current trading range is not equivalent to active local liquidity.

### Trader presentation

Show controller/mechanism, scope of protected position, whether a personal unlock exists, additional LP rights, fee rights, migration powers, pending moves and evidence freshness. Use a precise label such as 'Core liquidity protected; controlled migration possible' when verified. Do not label this 'permanently burned' or 'rug-proof'.

Trading itself changes reserve composition: users can sell tokens and draw quote assets out under the pool's rules. Protection prevents discretionary LP removal; it does not fix the reserve amount, guarantee a price floor, prevent dumping or prevent a contract exploit. A token can lose almost all value while its LP withdrawal restriction remains intact.

## Source checked 23 October 2026

[Uniswap position ownership explanation](https://support.uniswap.org/hc/en-us/articles/20980786685069-Why-is-liquidity-position-ownership-represented-by-tokens-or-NFTs) states that LP tokens/NFTs represent the liquidity position and their holder can remove liquidity, collect fees and transfer ownership. This supports protecting actual position credentials rather than relying on a dashboard pledge; it does not validate Bloom's future controller. Raydium's older burn-and-earn URL returned 404, so no current implementation or fee-right guarantee is derived from it here.

## Qualification and next decision

Before implementation, qualify chain/venue-specific contracts and all authority paths, fee accounting, destination validation, compromised keys/upgrades, malicious migration parameters, bridge delays, failed redeployment, rounding and partial outcomes. No provider or audited design is selected. If protection cannot be enforced on a required network, report the capability gap; do not replace it with a label promising protection.

Recommend Option 2 as the product policy, retaining exact technical/governance details as unresolved. Next major decision: what happens when a launch never graduates, graduation fails, or a project is abandoned. Define continuing trading, funds and recovery expectations together, rather than inventing guaranteed refunds or a creator withdrawal right through an exception.


## Owner approval

The owner says “Choose Option 2 and discuss incomplete or abandoned launches”. Approve the core protection and constrained migration direction, with exact technical controls, governance settings and legal classification still open. No current funds are locked and no implementation or spending is authorized. [Incomplete or abandoned launches](INCOMPLETE-AND-ABANDONED-LAUNCHES-PROPOSAL.md) is the next pending decision.


## Lifecycle approved with boosting intent; creator economics pending — 23 October 2026

The owner chose [lifecycle Option 2](INCOMPLETE-AND-ABANDONED-LAUNCHES-PROPOSAL.md) with the possibility of boosting eligible trending projects using old inactive liquidity. [Boosting/recycling research](BOOSTING-AND-LIQUIDITY-RECYCLING-PROPOSAL.md) preserves that intent while leaving source rights and exceptions unresolved; inactivity does not itself establish a recoverable unencumbered balance. Pump preview newsletter describes migration-related buybacks/burns, not verified sweeping of unrelated dead pools. [Creator economics](CREATOR-REVENUE-AND-LAUNCH-COSTS-PROPOSAL.md) is pending; existing fee candidates are compared with proposed phase-specific LP treatment, actual-cost setup/graduation and explicitly funded support. No implementation, spending or fund movement.

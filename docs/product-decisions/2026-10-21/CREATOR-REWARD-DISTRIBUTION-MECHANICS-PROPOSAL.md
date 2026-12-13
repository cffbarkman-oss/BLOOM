# Creator reward distributions — owner decision proposal

23 October 2026. Owner approved Option 2: configurable creator-share splits, time-weighted holdings and qualified payout choices; operational numerical defaults remain provisional. Planning only; no purchases, donations, claims, payments, implementation or spending.

## Current status reconciliation — 23 October 2026

See the [consolidated launchpad readiness review](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) for current approval, provisional-setting and dependency status. Earlier alternatives, recommendations and dated pending references below are retained as history; they do not reopen a subsequently approved choice. This pointer does not finalize provisional numbers or authorize implementation.

## Approved scope

[Boosting Option 2](BOOSTING-POLICY-OPTIONS.md) is approved. Creator reward distribution is a separate ledger. The owner has approved optional [creator-share charity/holder destinations](CREATOR-REWARD-DESTINATIONS-PROPOSAL.md), including intended specified token/stock rewards, and provisionally approved the economic package. Only the creator's own reward allocation is redirectable. No extra trading charge, reallocation of LP/core funds, cashback/referrals or support-fund rights is added.

## Options

1. Simple split and snapshot payouts: creator chooses destination percentages; holder share distributed proportionately to eligible balances at one disclosed snapshot in the original quote asset. Easier calculation and fewer conversions, but momentary holdings around a snapshot can capture rewards disproportionate to participation during the period. Does not fulfill the full requested payout-asset ambition on its own.
2. Configurable splits, time-weighted holdings and qualified asset payouts (recommended): retain a transparent division of the creator entitlement; attribute holder rewards by eligible balance over each accounting period; settle economical batches, allowing accrued small claims to carry forward. Quote-asset payouts form the baseline, with explicitly selected qualified tokens and eligible-provider stock distributions. More accounting than a snapshot, but better resistance to momentary snapshot capture and clearer budgets.
3. Creator-programmable reward schemes: additionally permit custom loyalty tiers, multipliers, NFT conditions and broader baskets/rules from launch. More flexibility but substantially greater verification, gaming, cost and disclosure burden. No arbitrary contract scripting or hidden reward changes. This broader mechanics catalog can be considered separately from the standard distribution template.

## Approved Option 2 direction

### Split and changes

Creator chooses creator-retained, verified charity and holder percentages totaling 100% of their creator-reward entitlement. Any destination can receive 0% or 100%; charity/holder rewards are optional, not preselected donations. Require a visible explicit choice before enabling a distribution policy. Named beneficiaries, destination contracts/accounts, rounding and costs must be verifiable. Disclosed creator entitlement may be shared with collaborators only under authorized configuration; no assumption that a collaborator has authority over it.

After trading begins, changes apply only to future periods after advance public notice, not to earned balances or a period already in progress. Exact notice length remains open. If a creator advertises a permanently committed split, that template must actually enforce that commitment; do not show both permanence and an unrestricted edit button. Provider/charity outages cannot justify an unannounced switch back to creator payout.

### Holder attribution

Recommend fixed 24-hour accounting periods using UTC, a provisional operating baseline rather than a promise of daily transfers. For each eligible holder, weight equals the integral of eligible token balance over that period; share equals holder weight divided by total eligible weight. If all balances are constant, this reduces to proportional ownership. If one wallet holds 1,000 tokens for 24 hours and another holds 1,000 for 12 hours, their weights are 24,000 and 12,000 token-hours, giving 2/3 and 1/3 respectively when they are the only eligible holders.

No minimum holding duration or sell penalty: selling stops further balance-based accrual but does not forfeit already accrued rights. No need to still own tokens at payout time to claim previously earned rewards. This rewards balance participation through the accounting period, not tenure bonuses or trading volume. Larger eligible holdings generally earn more; this is not an equal-person social reward or a league score. Splitting a linear holding weight over many wallets does not increase its total, though batching and costs still need Sybil-resistant design.

Recommend publicly verifiable holder balances across the qualified token family, including external wallets where coverage is reliable, without requiring a subscription or high rank. Claiming requires proof of control; account-linked aggregation cannot retroactively create duplicate claims. Exclude burn addresses, unsold curve/pool inventories, reserve/treasury allocations, bridge backing escrow and unvested team inventory. For LP/staking/custodial balances, use reviewed beneficial-owner attribution where available; otherwise disclose that wrapper's exclusion/unsupported coverage instead of rewarding the vault address or inventing its owners. Released tokens and actual creator market purchases follow the same published eligibility rules as other eligible circulating tokens, with known creator affiliations disclosed.

Do not count bridge escrow and destination representation twice. In-flight balances require a published finality and attribution method; no phantom extra token-hours while transferring. Preserve already earned reward claims across transfers. Chain reorgs, incomplete indexing and reconstructed balances must be resolved before a final entitlement is published; show provisional/unknown where necessary. Full coverage of every chain/representation is a qualification obligation, not established by the proposal.

A period with zero eligible holder weight must not silently redirect its holder allocation to Bloom/creator. Recommended behavior is an explicitly disclosed unallocated carry-forward within the holder pool, not a fabricated claim; exact treatment on program termination remains to define. The implementation must bound farming of empty periods and source integrity.

### Asset choice and actual conversion

Default is claimable entitlement denominated in the actually accrued quote asset. Permit a published program preference for a qualified token or qualified stock instrument, with recipient acceptance and provider eligibility before conversion/delivery. Support a disclosed quote-asset claim alternative when the selected instrument cannot be received; do not silently substitute exposure or lock rewards indefinitely awaiting an unavailable broker. No firm launch-date promise for stock capability is introduced: qualification and delivery timing remain open.

To avoid pretending current fee credits are already owned stocks/tokens, show earned quote amount, conversion status, actual acquired units, charges and delivered/claimable units separately. Conversion uses only funded rewards with bounded costs/execution, never a holder's unrelated assets or margin. Specific tokens must pass actual transfer/liquidity checks; creator-related reward assets require clear conflict disclosures. A creator-selected asset is not blanket permission to purchase anything later. No broad wallet approval or autonomous trading mandate is inferred from claiming rewards.

Real shares require a qualified delivery/account structure; tokenized stock exposure needs explicit issuer, custody, redemption and rights descriptions. Do not call all stock-linked tokens shares. Recipient/provider/region suitability and fractional-transfer limitations must be checked. No particular security, brokerage or tokenized provider is selected. Stock-distribution ambitions do not automatically expand the product into a general equity terminal.

### Cadence, costs and small balances

Calculate entitlements by period, aggregate claims and batch conversions/distributions when economical. Daily accounting does not mean buying every reward asset or sending every tiny payout daily. Tiny earned balances carry forward in their original entitlement ledger. Default to user-initiated claims with optional explicit automatic delivery where qualified. A reviewed claim proof/indexing/settlement design must protect external-wallet entitlements; no promise of free gas or worldwide automatic delivery.

Show gross accrued rewards, beneficiary split, processing/conversion/distribution costs, reserved costs versus actual costs and net received. Charge only according to disclosed caps; if an automatic batch would exceed its cost cap, defer it and explain. Users may choose an available claim with its displayed cost. Exact minimum economic batch, user cost cap, claim expiry policy and schedule remain open; no arbitrary small-holder forfeiture or sweep approved. Protect accrued liabilities from support-fund spending. Receipts record actual delivery, not only an intended allocation.

Charity organizations and payout details must be verified through a qualified process. Show gross designated, conversion/processing charges and confirmed net delivery. If a destination fails, retain the allocated funds under the disclosed pending/recovery policy; no automatic creator reclamation or false donation receipt. Exact replacement/termination procedures remain open. Do not promise deductibility or copy competitor disclaimers as a compliance determination.

## Numerical example

Using the provisional 0.03% creator rate, $1m qualifying filled volume accrues $300 gross creator rewards. An illustrative 40% creator / 20% charity / 60% holder split is invalid because it totals 120%. A valid illustrative 40% / 20% / 40% split assigns $120 / $60 / $120 before payout costs. For the 24k/12k token-hour example, a $120 holder allocation assigns $80 and $40 gross before stated costs. These split percentages are examples, not suggested mandatory defaults. Totals, accrual periods, fees and actual delivered units must reconcile.

## Primary sources checked 23 October 2026

[Pump fee page](https://pump.fun/docs/fees) describes creator-fee redirection to holders, payout in the quote asset and distributions net of costs subject to minimums. It establishes a product precedent, not Bloom's thresholds or time-weighting design.

[Alpaca Journals API](https://docs.alpaca.markets/us/docs/funding-via-journals) documents firm-to-user securities transfers and queued/refused/rejected outcomes. It supports separating earned entitlement from provider-confirmed stock delivery; it does not establish Bloom eligibility or a provider contract.

## Recommendation and next major topic

Recommend Option 2: creator-controlled disclosed splits, linear time-weighted holder attribution, quote-based accrual, qualified optional payout assets and economical claims/batches. No promised yield or requirement to keep holding to retain earned rewards. Exact operational numbers and provider mechanisms remain open for implementation planning.

Next consolidate launchpad acceptance and unresolved dependencies in one review: approved experience, provisional numerical economics, remaining technical/provider qualifications, and any major owner choices before implementation planning. Avoid spawning a long chain of minor payout-policy decisions. No implementation approval is implied by accepting this product policy.


## Owner approval

The owner says “Choose Option 2 and review launchpad readiness”. Approve the distribution direction; 24-hour accounting is provisional, example splits are not mandatory defaults, and exact cost/claim/provider settings and stock-delivery timing remain unresolved. See [consolidated launchpad readiness](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md). No implementation or spending.

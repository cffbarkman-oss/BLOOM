# Common launch template specification

This is the common acceptance contract for every shortlisted provider. “Required” expresses approved product protections or a proposed engineering acceptance condition implementing them. New consequential choices, final rates and operating limits remain subject to the explicit open items below. Provider defaults do not override this contract.

## 1. Configuration and authorization

Every candidate version must resolve these fields before a launch can be authorized:

| Field group | Exact required contents |
|---|---|
| Identity | Template ID and version; specification digest; provider/version; chain identity; original and representation role; creation path |
| Deployment | Program/contract addresses; code hashes and verification date/block; proxies and implementation identities; administrators/upgrades; license/usage basis |
| Assets | Original token and quote identities; token programs; decimals; native/wrapped distinction; issuer/backing; extension/transfer-fee behavior |
| Supply | Economic maximum; issued and reserved amounts; curve allocation; pool allocation gross/net; fee-token allocation; vesting; surplus/leftover destinations; burn treatment |
| Price | Curve model, virtual reserves or equivalent segments, endpoint, graduation trigger, integer rounding; or direct-pool initial amounts, range and ratio |
| Fees | Per-phase charge, denominator, input/output basis, collection order, recipients, cashback/referral eligibility, provider/native splits, quote expiry and user ceiling |
| Custody | Trading and fee vaults; protected position holder; allowed calls/destinations; reward liabilities; migration rights; allowance limits |
| Operation | Finality policy; transaction expiry; execution cost ceilings; migration funding reserve; retry/claim/cancel mechanism; pause/resume controls |
| Multichain | Primary market; selected networks; bridge/peer/verifier configuration; shared precision; amount conversion/dust policy; exposure limits; source and destination recovery |
| User authorization | Exact selected configuration digest, creator identity/wallet, authorized amounts/recipient accounts, maximum costs, nonce and expiry |

A change to the authorized networks, supply, allocation, fees, recipients or funding beyond accepted bounds invalidates the old authorization. Retrying an identical unresolved operation must not create another token family or another entitlement. AI may prepare a draft; it cannot authorize publication or spending without the user's applicable permission.

Quick launch shows the preset and optional edits without a mandatory AI conversation or a manual project queue. Optional media, reputation, missing social history and supported risk warnings do not by themselves block an otherwise valid standard launch. Wrong asset identity, insufficient explicitly authorized funding, invalid supply, incompatible rights or an unqualified required mechanism are technical failures with specific explanations.

## 2. Numerical reference inputs

These are **provisional modeling values**, not production settings or a fresh owner price approval:

| Input | Reference | Qualification meaning |
|---|---:|---|
| Economic maximum | 1,000,000,000 tokens | One global maximum across the family; no provider buffer can silently increase it |
| Default team allocation | 0 | Vested team allocation is a required optional variant; size and schedule remain unresolved |
| Curve pool quote target | 25,000 quote units | Only for the illustrative approved-denomination case; net received after specified migration deductions |
| Curve pool token target | 200,000,000 net tokens | Provisional reference; matching gross reserve and curve allocation must be recalculated together |
| Service rate | 0.0060 of stated fee base | Candidate, not a deployed rate |
| Creator rate | 0.0003 | Candidate creator entitlement, with prospective authorized redirection |
| Ecosystem support rate | 0.0005 | Earmarked support allocation, not unrestricted operating revenue |
| Curve total | 0.0068 | No extra fictitious LP charge; native provider fees must be reconciled within or explicitly compared against this hypothesis |
| Cashback levels | 5, 10, 15, 20, 25% of service | Prior pilot sensitivities; no duplicate cashback or subscription/rank conflation |
| Direct referral | 15% after cashback and mandatory provider deductions | Recipient rules and native referrals must reconcile; 20% partner remains a separate sensitivity |
| Graduated pool charge | 0.12% gross comparison point | Not 0.12% guaranteed net LP income; actual provider rate and protocol split require verification |
| Creator purchase | Off, amount 0 | Explicit opt-in only; ordinary purchase accounting, not hidden reserved supply |

If migration deducts a proportional fraction m from both reserves, the analytical reference is gross quote Q/(1−m), gross pool tokens B/(1−m), and sale S−gross pool tokens for zero other allocations. At m=0.002 this gives gross quote 25,050.100200… and gross tokens 200,400,801.603206…. Exact token units cannot be approved by copying these rounded decimal examples. Provider integer math, curve capacity, surplus and allocation compatibility must all pass. No unsafe approximate tolerance replaces supply conservation.

A vested team allocation T and other approved allocation R reduce available inventory; recalculate the curve using S−T−R−gross pool tokens and prove viability. Do not silently reduce core net targets or create a hidden allocation when enabling vesting. Direct pools do not inherit an 80/20 sale split, the curve price or a mandatory 25,000 quote threshold; their explicitly funded amounts/ranges set price and executable depth.

## 3. Accounting rules

Each fee event identifies the transaction, chain/block, exact asset, base quantity, rate, rounding, gross amount, provider deduction, beneficiaries and pending/settled state. Use integer base units and provider-specific rounding. For a fee charged from gross quote input, reserve input = gross input − all input charges; for output charges, compute the receipt after the actual curve/pool output. Never compare these bases as if they were identical.

Keep separate balances for user trading assets, curve reserves, protected LP principal, refundable execution reserves, creator obligations, cashback, referrals, ecosystem support, provider obligations and Bloom's earned revenue. Reconcile amounts per asset before assigning fiat values. Recovered capital does not erase outstanding liabilities. Earned claims survive selling the token where the approved distribution rules require it.

Graduation uses accounted net curve reserves, not raw vault balance, trading volume, market-cap display, unsourced donations or accrued fee liabilities. Unexpected transfers need a defined attribution/return mechanism and cannot give the sender privileged supply or trigger a false milestone. Price continuity compares the final curve marginal price and actual initialized pool price after deductions; actual depth and price impact must also be presented.

No automatic double launchpad/terminal charge. Provider-native creator/referral fees either implement the corresponding entitlement or are explicitly reconciled; they are not added under the same label twice. Net LP income, compounding and claimable LP fees remain distinct. LP fee income cannot simultaneously fund operating revenue and liquidity reinvestment. If other LPs enter, Bloom cannot assume it owns their fees.

A reward settlement design must bind entitlements to verified funded events, correct indexing errors before final settlement, prevent replay/double claims and restrict destinations. Proof/root correction windows, approvers and numerical limits remain open. Neither an editable administrator spreadsheet nor arbitrary replacement of a payout root satisfies the protection requirement. Charity/holder/token reward distributions use only the authorized creator share; no new stock-provider capability is assumed.

## 4. Lifecycle and failure behavior

| State | Entry evidence | Permitted next action and failure treatment |
|---|---|---|
| Draft | User selections, no transaction | Validate, edit, discard |
| Authorized | Signed/bound plan with expiry and ceilings | Submit only matching operations; changed economic plan needs new authority |
| Submitted or uncertain | Transaction identifier and chain | Reconcile before retry; timeout alone is not failure or refund authority |
| Token created, market unavailable | Confirmed token identity, missing qualified market completion | Show actual state; resume authorized setup or recover only demonstrably uncommitted funds |
| Curve trading | Qualified live curve, balances and authorities confirmed | Quote and trade; monitor threshold and per-operation protections |
| Curve complete, graduation pending | Provider completion/threshold evidence | Stop inappropriate curve trading; execute authorized graduation; preserve fees/claims; expose delays |
| Pool trading | Destination pool and protected position verified | Route trading; no duplicate graduation; reconcile final accounts |
| Affected operation paused | Actual pause scope and incident record | Preserve unaffected services where possible; resumption after remedy review, not blind timer expiry |
| Recovery pending | Stage-specific recovery right identified | Complete, cancel or claim once; reconcile cross-chain outcomes before crediting/refunding |

For the final curve buy, the reference requirement is an exact executable quote tied to remaining capacity: accept only a supported partial fill with disclosed receipt/refund or reject before spending beyond the user's authority. If a provider instead permits crossing its threshold and distributes surplus, characterize that actual behavior and return any material rights/economic difference for review. Do not promise a refund that its program cannot enforce. Test trades just below, at and above the endpoint in smallest units, including concurrent transactions and exact-out orders.

A creator abandoning the project does not authorize seizure of reserves, forced expiry or a guaranteed original-price refund. A functioning approved market continues under its disclosed terms. Setup recovery must distinguish refundable uncommitted assets from irreversible network charges and already committed market capital.

## 5. Protected positions and administration

The core position holder must permit fee collection to authorized recipients without a general withdrawal, transfer, approval or arbitrary-call escape hatch. Supply limits, earned rights and delegated-user limits survive role changes, proxies, registries, bridge-peer edits and maintenance. Broad routine operational control remains available outside those protected boundaries.

Same-chain core migration binds source position, exact destination code/assets, minimum amounts, cost ceiling, expiry and successor control rights. Prefer atomic exit-and-redeposit. If a provider requires intermediate steps, its proposed escrow and failure recovery require explicit review before qualification; no interval may give an operator personal control of principal. Spot valuation alone cannot establish preserved value. Cross-chain movement of an entire protected core pool is outside the approved initial mechanism.

Native permanent locks must be tested for actual migration compatibility. Moving only an unlocked remainder does not fulfill a promise to migrate the whole core. Required native lock percentages and vesting periods are provider constraints, not permission to allow personal withdrawals. A mismatch becomes a documented fit failure or owner trade-off; the specification never weakens the protection silently.

Emergency actions pause only the necessary mechanism where possible, do not redirect assets, mint rescue supply or expand authority. Provider upgrade powers remain disclosed dependencies. Exact keys, independence, notice periods, quorums and cost bounds are unresolved release fields; routine interface maintenance does not inherit all financial-change approval requirements.

## 6. Multichain behavior

One selected primary market serves the launch; selected remote networks support qualified buy, receive, sell and return journeys. Optional local pools require separate funding. Choosing all networks does not split the same initial liquidity eight ways or multiply supply.

The first qualification pattern is a canonical fixed-supply original with locked backing and remote representations. Reconcile original units, escrow backing, representations and in-flight claims without double counting. No represented unit exists without authorized backing; a return cannot both release backing and leave a spendable representation. Define shared decimals, rounding and recoverable dust without free minting. Exclude backing and its representation from duplicate holder-reward credit.

Track each network separately as requested, authorized, submitted, confirmed, ready, failed or uncertain. Show partial completion truthfully. Resuming a failed destination reuses the same family and authorization where valid; do not redeploy an independent original supply. Delayed or duplicate messages, reorganizations, provider outages and missing destination gas must not produce both a payout and a refund. Unknown settlement stays pending.

All eight hosts and both creation paths remain required. The optional vested-team variant must work with the same supply and cross-chain protections. Unsupported mandatory combinations are milestone gaps, not silently disabled options.

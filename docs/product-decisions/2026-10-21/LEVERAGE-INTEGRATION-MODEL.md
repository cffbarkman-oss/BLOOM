# Proposed Bloom leverage integration model

22 October 2026. Owner endorsed the prior recommended direction and requested development of the model after fee comparison. The owner now explicitly approves investigating both separate collateral for admitted memecoin positions and optional shared collateral where genuinely supported. This remains a developed proposal, not a selected provider, approved numerical limit, contract or implementation authorization. The earlier launchpad 0.10% Bloom allocation has been rejected as too low; its replacement fee model remains proposed. No accounts, deposits, APIs with credentials, paid access or live trades.

## Plain language explanation

The proposal is that the user trades inside Bloom while an existing qualified trading venue supplies the leveraged markets and handles margin/liquidation. Bloom supplies the interface, research, AI controls, reporting and a separately disclosed service charge. This avoids initially building a new lending pool and liquidation engine, but does not eliminate Bloom's responsibilities or the user's venue risk. No partner is selected.

There are two distinct experiences. In isolated margin, the user explicitly assigns a limited amount to one position; the intended design is that other unpledged holdings do not back that position. For illustration, assigning $200 at 2× creates $400 exposure. A 10% price move creates roughly $40 profit or loss before costs, or 20% of the assigned margin. Losses can cause forced closure before all margin is exhausted. Exact protections depend on venue terms and cannot be promised from this example. The amounts and leverage are not approved limits.

In shared collateral mode, several explicitly pledged eligible assets collectively support positions. A venue may count $1,000 of stablecoins at $950 and $1,000 of another eligible asset at $700, giving $1,650 of recognized collateral, not $1,650 of free money or automatically withdrawable borrowing. Those values illustrate risk weighting only. A fall in collateral value and trading losses can both cause liquidation, potentially selling pledged holdings. The user can retain an eligible token at entry but is not promised never to sell it.

The owner's original idea is closest to the second experience: approved tokens from supported chains collectively support longs/shorts without selling the holdings first. That requires a provider or financing arrangement that actually accepts each asset and chain representation. A unified Bloom screen alone cannot create that credit. If ETH or a memecoin is unsupported collateral, Bloom cannot silently swap it to USDC and claim it delivered the same promise. Show the gap and obtain a separate choice for any conversion or financing alternative.

Recommended direction remains qualified venue integration, with isolated margin for admitted memecoin markets and opt-in shared collateral where verified. Neither arbitrary new-token leverage nor every-token collateral is established as feasible. The original broader ambition remains open; any required launch-scope change needs explicit owner agreement. Spot cashback and fee proposals do not automatically apply to derivatives.

## Product promise and explicit limits

One Bloom profile can provide a unified view of balances, collateral, positions and obligations. Eligible assets may secure leveraged positions without an immediate sale. Only explicitly pledged, settled assets count; unrelated wallets and paper balances do not. Forced liquidation remains possible. Region, market, source chain, settlement asset and provider eligibility govern what can actually be enabled.

A unified profile is not proof of a single universal margin pool. Multiple independent venues retain separate margin unless a specifically reviewed financing arrangement provides real fungibility. Bloom must not lend against displayed balances, invent credit against in-transit deposits, or silently use a second wallet to rescue a position.

## Recommended structure to develop

- **Bloom interface and account:** common profile, asset identity, research, portfolio view, cost preview and user intent; show exactly where each balance and obligation resides.
- **Qualified venue execution:** use existing market/liquidation infrastructure where suitable. Bloom does not initially become a bespoke lender, counterparty pool or insurer merely by connecting an API.
- **Two explicit margin experiences:** isolated margin for qualified memecoin positions; opt-in cross/portfolio margin for supported stronger collateral and approved positions. Whether both can meet the required launch standard is a qualification result, not an assumed capability.
- **Separate user and platform controls:** manual/AI permissions can narrow the qualified envelope, never widen asset, regional or venue limits. Full AI authority still means authority within enforceable boundaries.
- **Provider-independent product contracts:** normalize balances, available/committed collateral, obligations, positions, orders, events and execution evidence; retain venue-specific behavior rather than pretend identical mechanics.

## Two concrete reference candidates, neither selected

| Candidate | Verified public capability | Fit and remaining gap |
| --- | --- | --- |
| Hyperliquid | Order-book perpetuals, user-approved builder fees and eligible-asset portfolio margin with caps/qualification conditions [1–3] | Worth evaluating for broad eligible perp exposure and portfolio margin. Documentation does not establish arbitrary ETH/SOL/memecoin collateral or universal five-chain funding. Exact listed markets, regional rights, wallet delegation and account eligibility need verification. |
| GMX | Crypto perpetuals, flexible market-supported collateral and GMX Account deposits from specified source chains into Arbitrum settlement [4,5] | Useful reference for cross-chain funding and collateral-preserving workflows. Account aggregation is not automatically whole-portfolio cross-margin. The reviewed matrix lists Ethereum/Base/BNB routes, not proof of Solana/Robinhood funding parity. |

GMX's reviewed funding model settles GMX Account trades on Arbitrum; source-chain deposits and settlement location are distinct. Choosing it would require an explicit backend chain/route decision, not silently expand Bloom's approved user-facing chain list. Hyperliquid likewise adds its own execution environment to any integration design. Neither is approved merely because an API or public fee page exists.

No provider has passed independent technical, commercial, security or jurisdictional qualification in this work. Both are references to compare, not an endorsement or exhaustive market shortlist. If neither satisfies the collateral promise, present the gap and alternatives before compromising that promise or building a new lender.

## User journey and operational responsibilities

1. **Eligibility:** determine supported jurisdiction/customer/product combination. Legal professional status is distinct from payment tier and community rank. Show unavailable products honestly without hiding existing positions or needed exit information.
2. **Choose margin mode and commitment:** explain isolated versus cross-margin consequences, select the assets and amounts to pledge, and show which other holdings cannot be touched. The user approves account/contract permissions; joining Bloom or connecting a wallet is insufficient.
3. **Fund:** display source asset and chain, destination custody/settlement arrangement, conversion or wrapping, expected fees/time and recoverability. A promise to preserve the asset means no undisclosed swap. If preservation is unsupported, show that route as unavailable or request a separately authorized alternative.
4. **Settle and reconcile:** pending funds remain separate from usable collateral. Confirm the deposit once, track failures/reorgs, and keep a reconciled ledger. Show wallet value, weighted collateral, used margin, debt/interest, unrealized P&L and withdrawable amount as different figures.
5. **Preview a position:** show asset, long/short, notional, posted margin, effective leverage, applicable fee stack, funding/borrow costs, sensitivity to price changes, estimated liquidation conditions and relevant collateral exposure. Cross-margin liquidation is portfolio-dependent, not a guaranteed fixed price.
6. **Execute manually or within an AI mandate:** allow new exposure only when venue and Bloom constraints pass. Reserve commitments across concurrent bots/orders. Confirm actual fills, partial fills, cancels and rejected orders; distinguish requested from executed amounts.
7. **Manage:** support mandate-authorized adding/reducing, staged exits, full closes and collateral adjustments. Each action is based on evidence, risk and the user's objective; no holding-duration or turnover target. Transfer reserved collateral only under existing permissions.
8. **Exit and withdraw:** release only genuinely available collateral after settlement. Show fees and any bridge/venue delay. User withdrawal is a legitimate outcome. Do not guarantee synchronous rollback of multiple-chain actions.

## Market admission and collateral treatment

Develop a per-market specification containing contract/underlying identity, pricing sources, venue, collateral, margin mode, depth-at-size, short/long availability, funding/borrow behavior and stress outcomes. 'Supported memecoin' is a result of this check, not every listed ticker.

Recommend isolated, stronger-asset-funded margin for qualified liquid memecoins. Maintain zero collateral credit for thin/new memecoins initially; allowing a leveraged market does not require accepting that token as security. Assess stablecoins by backing, redemption, freeze/depeg and liquidity behavior, not the stablecoin label alone. Correlated collateral and position exposure must be stressed together.

Numeric weights, leverage ceilings, open-interest caps, concentration caps and buffers must follow venue constraints and tested market behavior. The previous example of 95%/70% collateral weights was illustrative, not a chosen table. Unsupported exposure cannot be authorized by a user's willingness to take risk.

## Failure handling and loss responsibility

| Trigger | Proposed Bloom behavior | Dependency to verify |
| --- | --- | --- |
| Missing/stale price or major feed disagreement | Stop new risk from Bloom; show degraded evidence and preserve supported reduction paths | Venue mark/oracle and liquidation actions can continue independently; do not promise immunity |
| Deposit delayed or failed | Keep pending credit unusable; reconcile destination and any refund | Route-specific finality, recovery and bridge limits |
| Venue unavailable | Stop blind retries/new exposure; reconcile outstanding orders before resubmission | Cancel/exit access and delegated-key recovery; no guarantee the venue can execute |
| Collateral depeg or sharp correlated move | Re-evaluate margin and reduce exposure only within preauthorized controls | Protocol liquidation may precede Bloom automation |
| User revokes AI | Prevent future delegated signatures and reconcile existing orders/positions | Revocation does not cancel an already broadcast transaction or erase liquidation risk |
| Liquidation leaves a deficit | Apply disclosed venue/liability arrangements; report actual losses | Identify margin, backstop, insurance, auto-deleveraging and any Bloom indemnity before launch |

A venue integration reduces the scope Bloom operates; it does not automatically remove legal liability or financial guarantees that contracts could impose. Do not fund a backstop, guarantee balances, or accept broad indemnities implicitly. No use of unrelated customer balances to cover losses. Independent security and accounting review remains required before any real-value use.

## Leverage pricing candidates — separate from spot

For comparison only, consider Bloom interface fees of 0.005%, 0.010% and 0.015% of filled derivative notional, on each chargeable fill. A 0.010% central case matches Axiom's published interface charge [6], but this is not a selected Bloom rate. No fee on an unfilled order should be assumed apart from actual disclosed network/venue costs; confirm each provider's rules.

Hyperliquid's standard base venue tier lists 0.045% taker and 0.015% maker fees [2]. Adding the illustrative central interface fee yields 0.055% taker or 0.025% maker, before other costs and discounts. On a $10,000 entry and $10,000 exit both at that taker tier, fees total $11, including $2 Bloom gross. With $1,000 initial margin, that equals 1.1% of initial margin before funding, interest and market movement. Do not assume every memecoin/HIP-3 market shares the base schedule.

GMX generally quotes 0.04%/0.06% crypto position fees depending on whether a trade improves market balance, with additional funding, borrowing and execution costs [5]. Do not automatically add the same builder charge there; commercial and technical fee integration must be confirmed.

Long-term profitability remains unproven. Count filled eligible notional and net subscription contribution; subtract venue/partner charges borne by Bloom, acquisition/rebates, data, support, security, legal operations, capital and expected losses. Funding and borrow interest are not automatically Bloom income. The preceding LEVERAGED-MEMECOINS-RESEARCH.md contains transparent illustrative break-even cases, not a revenue forecast.

## Qualification gates and implementation deliverables

Before provider selection, obtain read-only evidence for: supported jurisdictions/client classes; exact product and collateral matrix; market depth, liquidation/backstop behavior; fees and commercial obligations; audit/incident and operational evidence; wallet/recovery/delegation support; APIs and data rights; source-chain settlement coverage; independent exit and failure paths. Review actual market configurations, not marketing leverage maximums.

Before live release: offline/paper replay and authorized test environments, settlement reconciliation, duplicate-event/order resilience, fee accounting, partial fills, crossed mandates, depegs, price gaps, chain halts, revoked keys and failures during liquidation. No live adversarial testing or paid calls authorized. Existing broad manual/AI/paper launch commitments remain; paper must not invent reliable fills or guaranteed exits.

First build deliverables once authorized: provider adapters against a written contract; margin-account UI with truthful states; deterministic permission checks outside the model; reconciled event/accounting records; representative paper behavior and scenario tests. This document itself does not authorize those builds.

## Decisions still needed

Choose the concrete provider/route and launch market coverage after qualification; resolve which collateral-preserving workflows are deliverable; set numerical limits and interface pricing; confirm jurisdictional partners and liability/capital boundary. Do not reopen previously approved full mandate autonomy merely because a venue integration is used. Any required change to the approved launch scope must be presented explicitly.

## Sources checked 22 October 2026

1. [Hyperliquid portfolio margin](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin)
2. [Hyperliquid fees](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees)
3. [Hyperliquid builder codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)
4. [GMX account and multichain funding](https://docs.gmx.io/docs/trading/overview/)
5. [GMX fees](https://docs.gmx.io/docs/trading/fees/)
6. [Axiom perpetuals](https://docs.axiom.trade/perpetuals/deposit)

## Owner supplied reference and research direction

The owner supplied 10x.gg as inspiration and approved investigation of both margin experiences. See [TENX-LEVERAGE-REFERENCE-REVIEW.md](TENX-LEVERAGE-REFERENCE-REVIEW.md). Its public explanation closely matches the shared, risk-weighted collateral ambition, but its terms introduce pool-linked payout caps, deferred payouts and broad jurisdiction exclusions. These are evaluation issues, not adopted Bloom policies. No evidence yet establishes that it is a suitable integratable partner, or that its reserve claims reconcile all liabilities.

## Pending launch collateral policy

See [LAUNCH-COLLATERAL-OPTIONS.md](LAUNCH-COLLATERAL-OPTIONS.md) for three asset-category options and the proposed selected-stablecoin/major-asset package. Owner choice is pending. Qualification must include small-account accessibility; current Hyperliquid portfolio-margin conditions are not evidence of universal access.

## Updated collateral direction and pending counterparty choice

The owner selected Option 2 plus a small repeatedly approved established-token/memecoin collateral tier, subject to feasibility research. This supersedes the earlier pending-category status. See [COLLATERAL-AND-COUNTERPARTY-RESEARCH.md](COLLATERAL-AND-COUNTERPARTY-RESEARCH.md). External execution and external collateral financing must both be verified; routing trades externally while Bloom lends against unsupported tokens leaves credit exposure with Bloom. No guarantee of profit or safety, provider selection or capital deployment follows from the owner choice.

## Owner approval of external execution and financing first

22 October 2026: the owner explicitly selects external execution and collateral financing first as Bloom's preferred launch approach. Qualify the execution venue and actual collateral funding separately. Bloom does not automatically fund a pool, lend against unsupported collateral, guarantee partner losses or accept first-loss obligations. Any Bloom-funded or hybrid arrangement requires a separate decision. Preserve the approved expanded collateral planning scope and both margin experiences; specific providers, assets, contractual terms, numerical settings and live deliverability remain unresolved. No implementation or spending authorized.

## Provider comparison available

22 October 2026: [LEVERAGE-PROVIDER-COMPARISON.md](LEVERAGE-PROVIDER-COMPARISON.md) compares seven candidates/references and recommends bounded qualification priorities. It distinguishes pledged collateral from input-token conversion, shared venue margin from separate lending, and published capability from validated operation. No provider, reduced launch scope or centralized-custody exception has been selected. The owner's request to continue using chat credits does not constitute a specified provider-payment or trading budget.

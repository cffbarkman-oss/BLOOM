# Wallets, permissions and execution

## Implementation comparison and selection rule

Compare Privy and Turnkey on the same recovery, export, device, delegated-signing and cost cases. Privy is the first integration candidate because the account/wallet experience is central; Turnkey is the mandatory matched alternative. **No supplier award is made before this comparison.** A cheap signature is insufficient if user exit or policy control fails. The approved compare-both decision is preserved.

Primary sign-in candidates: passkey, Apple, Google, verified email and external-wallet challenge. Email/social entry authenticates a profile; it does not automatically authorize withdrawals or substitute for an independent recovery factor. Linking requires current account authentication and proof of the new credential/wallet. Never merge accounts by matching an email string alone.

For embedded wallets, the user controls root authority. Bloom operators cannot collectively reconstruct a user key or bypass the mandate. Require two demonstrably independent exit/control paths, including a qualified offline recovery kit and a second device/hardware method. Multiple buttons backed by the same unavailable vendor are not independent paths. Test every supported chain and an actual vendor-outage recovery drill before claims.

This matters because Turnkey documents that root quorum bypasses policies; Privy's policy capabilities also depend on the actual owner/quorum configuration. Exact deployment must demonstrate user control and enforce scope on every signing path, not just the normal UI. [Turnkey](https://docs.turnkey.com/features/policies/overview); [Privy](https://docs.privy.io/security/wallet-infrastructure/policy-and-controls). Generic key export is not proof of provider-independent recovery.

## Concrete session/recovery details selected for the pilot

Manual fast sessions: one explicitly enrolled device, an eight-hour maximum default, editable from 15 minutes to 24 hours; five-minute mobile and fifteen-minute desktop inactivity lock. Unlock can use the device factor without changing the authority envelope. Each session records chain/assets/actions, per-order/aggregate spend and expiry. No withdrawal, arbitrary contract approval, new recipient, recovery change or root-policy change inherits the fast-trading scope.

Always-on automation is a separate standing mandate with disclosed validity and budgets; closing the app or an expired manual session does not silently cancel it. Recovery, compromise or root change pauses new delegated risk until the user reviews grants. Protective actions continue only under an already authorized, technically valid policy; never promise they will always succeed.

New-device enrollment requires a trusted factor and notices to existing trusted channels. A recovery-created credential has a 24-hour restriction on newly enabling withdrawals/new recipients or expanding authority. A proven existing uncompromised control path retains the user's independent exit; the restriction cannot trap funds under Bloom's exclusive control. A second independent strong factor can satisfy an exception after verification; support staff cannot waive wallet cryptography. A second credential secured by the same compromised email is not independent.

One primary profile; merge only after proof of both accounts, conflict review and a user preview. Financial histories remain immutable and attributed, competition entries cannot duplicate, and points are recomputed without double awards. The profile-wallet association stays private by default. Optional encrypted-message backups use a separate user-controlled recovery secret and client encryption; losing all keys can mean losing history. Wallet recovery is not message decryption.

Fiat candidates are partner-operated on/off ramps, compared on US-state admission, account ownership, chargeback responsibility, fees and settlement. No named provider is awarded from marketing coverage. Bloom does not float reversable card deposits into irreversible leveraged trades.

## Execution topology

Select provider-first routing, chain-specific adapters, measured independent fallbacks and regional execution workers. Build Bloom's orchestration/permissions/accounting layer, not a new bridge now. For Solana, compare Jupiter managed execution with raw-instruction building plus qualified sending; these share upstreams and cannot by themselves count as two independent routers. For EVM chains compare exact supported 0x/Uniswap/chain-native routes; generic EVM compatibility is not actual pool coverage. [Jupiter order/execute](https://developers.jup.ag/docs/swap/order-and-execute), [build](https://developers.jup.ag/docs/swap/build), [0x fees](https://docs.0x.org/evm/0x-swap-api/guides/monetize-your-app-using-swap).

Cross-chain: compare ordinary provider-financed Relay fills, Across and LI.FI's actual underlying routes. Distinguish aggregator from bridge and shared underwriters. **Do not select Relay Fast Fill using Bloom's collateral:** its published design exposes the app's balance to origin-deposit failure, contrary to the current external-risk-first direction. [Relay Fast Fill](https://docs.relay.link/features/fast-fill). Own bridging would add security and liquidity obligations without demonstrated speed benefit.

Every route needs contract/address/version, chain mainnet status, tokens, venue depth, permission model, US eligibility, fee disclosure, MEV behavior, source-finality policy and recovery tests. Robinhood/Arc/Ink/HyperEVM targets remain obligations even where current qualification is incomplete. Earlier chain research is not a present production readiness certificate.

## Speed and reliability contract

Keep the owner's sub-half-second ambition. Instrument separate clocks: user intent accepted; signed/submitted; included or provider fill; destination assets spendable; economic settlement/finality. A UI acknowledgement or cross-chain promise is never displayed as settled money.

Selected pilot targets: local confirmation UI p95 <=100ms; same-chain eligible fast-route intent-to-provider acceptance p95 <=500ms; separately measure actual inclusion/fill p50/p95/p99 with the <=500ms ambition retained as an unproven target. Cross-chain destination spendability is benchmarked against direct matched provider baselines and the same ambition; no invented universal finality deadline. If measured physical network behavior cannot meet a public claim, return the claim/experience tradeoff to the owner rather than redefine the clock.

Target <0.1% unexpected failed admitted executions per qualified cohort, including paid-provider failures and retries that end in failure. Report user cancellations, valid protective refusals, stale quotes and incomplete results separately, plus the all-intent completion rate; do not exclude failures to beautify results. Around 2,995 independent zero-failure observations are needed for a one-sided 95% upper bound below 0.1%; correlations and route changes require more careful assessment. The earlier small qualification budget does not pay for proof across all eight chains and actions.

## Orders, copy and advanced actions

Retain the earlier approved execution limits and mandate allocations in their source documents. Manual protected defaults use those class-specific slippage/impact/cost profiles; users can edit within legally/provider-permitted bounds after seeing consequences. Show quoted minimum received, all fees and protection level. Never silently fall back from private/protected sending to public routing.

Market-cap triggers use the explicitly selected circulating or fully diluted supply basis, with observed supply and price timestamp. Percentage triggers save the reference price/time; edits and rebases cannot silently reset it. Confirm a trigger on two consecutive qualified observations spanning at least one chain update; user can select a labelled faster single-observation mode. Execution then requotes under the order's price/fee limits; trigger detection does not guarantee a fill.

One editor supports the approved linked/laddered orders, buy/sell sequences, trailing/percentage/market-cap conditions, expiry, OCO and bracket relationships where the provider can enforce them. Default expiry: good until cancelled for standing limits; market intents use the provider quote deadline. Child orders never exceed confirmed parent fills. Partial-fill default: keep the unfilled portion until stated expiry, reserve only remaining authorized funds, and expose cancel races. No duplicate retry unless transaction state is reconciled.

Unlimited order creation remains the product aim; there is no hidden paid queue priority. Use event-indexed triggers, deduplication and fair per-account scheduling. Before acceptance, show resource overload rather than pretend orders are monitored. Pilot tests: 10,000 dormant orders per account and 100,000 concurrent watched orders overall, then scale until the measured capacity envelope is known. These are test sizes, not approved permanent customer caps.

Copy defaults: proportional sizing, 10% cash reserve, at most 20% of copy allocation in one source unless user edits, and skip if expected transaction charges exceed 1% of trade value. Quote impact/slippage policies still apply. Source signal older than 5 seconds needs a new price check; after 30 seconds default skip new entry, while exits and longer-horizon strategies use their explicit policy. Public-chain discovery never implies consent to reveal a private profile link. Incomplete source history is visible; discovery needs 30 observed days for a performance-qualified label, with newer sources visible as unqualified.

Gas default: user-funded, preview reserve for two ordinary exits per active chain using measured fee estimates. Never spend a reserve without the relevant authority. Subsidies require their own funded campaign and cap.

## Leverage and US-first implications

Keep external execution/financing, isolated memecoin exposure and genuinely provider-supported optional shared collateral. No synthetic Bloom guarantee or offset across incompatible venues. A unified dashboard is not common collateral. Preserve the provider-permitted leverage range subject to Bloom checks, rather than inventing a universal leverage cap.

Add Coinbase's eligible-US futures API path as a **US qualification candidate**, with Kraken's US offering as a comparison requiring verification of the exact US API/product/entity. The Coinbase documentation distinguishes US futures from non-US Global Derivatives. Neither proves support for Bloom's selected memecoins, token collateral, third-party discretionary management or commercial distribution. Prior non-US venue shortlists do not become US awards. [Coinbase API](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/overview).

Market/collateral admission must be named, reviewed and reproducible: oracle quality, stressed depth, liquidation capacity, concentration, provider losses, custody, legal region and exit behavior. Start assessment with provider-approved USD/stablecoin collateral, then majors and separately approved established tokens/memecoins; no arbitrary coin count and no guarantee of safety. Liquidation triggers use the provider's margin model, with previewed top-up/reduction actions and explicitly authorized cost/asset limits. Never improvise a cross-chain rescue relying on unconfirmed collateral.

Lending/staking/LP contracts need action-level review and authorized exits; preserve approved allocations and do not substitute yield farms automatically. Exact US availability, market lists, haircuts and agreements remain qualification facts, not numbers this document can honestly invent.

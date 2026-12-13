# Multi-chain token model — owner decision proposal

23 October 2026. Owner approved Option 2: one economic token across selected networks with a declared global supply policy. Research and documentation only; no token issuance, deployment, provider procurement, bridge operation or spending.

## Current status reconciliation — 23 October 2026

See the [consolidated launchpad readiness review](LAUNCHPAD-READINESS-REVIEW-2026-10-23.md) for current approval, provisional-setting and dependency status. Earlier alternatives, recommendations and dated pending references below are retained as history; they do not reopen a subsequently approved choice. This pointer does not finalize provisional numbers or authorize implementation.

## Approved foundation

[Creator studio Option 2](LAUNCHPAD-CREATION-EXPERIENCE-PROPOSAL.md) is approved. Creators may choose one, several or all qualified launch networks, with visual customization before separately reviewed token mechanics. Trading-network coverage does not automatically qualify token creation/transfers. Bitcoin remains conditional and future Bloom requires a separate blockchain. This proposal decides asset identity/supply relationships, not launch timing or any particular protocol.

## Options

1. Independent chain-specific tokens. Each chain receives a distinct token with its own supply policy, liquidity and market. A common project may link them, but equal tickers/branding do not create one-to-one transferability. Simpler separation from bridge dependency for issuance, but fragments holder understanding and creates several separate economic assets. Switching to unified identity later could require a migration/exchange arrangement, not just a UI toggle.
2. One economic token across selected chains. Canonical chain deployments share a declared global supply policy, with qualified one-to-one transfers conserving units across the authorized system. Recommended. Unifies project identity and intended token interchangeability, but adds cross-chain verification, authority and recovery risks. It does not unify pool liquidity or guarantee equal market prices.
3. Offer both launch models from the outset. Creators explicitly choose independent or shared-supply assets. Maximum flexibility, but two accounting/security/education flows and more potential confusion. A future extension remains possible; neither option can masquerade as the other under one ambiguous badge.

## Approved Option 2 rules

### Identity and supply

Display one verified project/token family with exact per-chain contract identifiers, supported transfer routes and current states. A copied name/ticker does not enter the family. Each deployed contract must be part of a reviewed registry and correctly configured counterpart set. Official project identity still requires its own evidence.

Declare global supply policy, allocation and relevant mint/admin powers. Selecting additional chains must not silently multiply supply. A fixed supply versus a reviewed issuance schedule is still a separate token-template choice; transfers alone cannot create additional economic units. Initial allocation across chains may differ, within the single declared policy.

Illustration only: a fixed 1,000-token example initially places 600 on Solana and 400 on Robinhood Chain. After a completed transfer of 50 units from Solana to Robinhood, the allocation is 550 and 450, not 600 and 450. This assumes qualified routes and no token-denominated fee for simplicity; it is neither a supply recommendation nor evidence these deployments/routes are supported today. During transfer show pending units explicitly rather than crediting spendable balances twice.

Supply reconciliation must distinguish directly issued units, escrow backing, remote representations, circulating/locked balances, authorized issuance/burns and pending messages. Do not blindly sum every contract's totalSupply or count locked backing plus its representation as two economic tokens. Holder and market-cap displays need a published methodology; no unqualified global market cap when reliable pricing/supply is missing.

### Transfer design remains to select

Potential implementations include source burn/destination mint or locking canonical tokens and issuing/unlocking backed representations. Their security, rights, mint authority, escrow concentration and recovery properties differ. A friendly same-token interface must disclose the actual representation/trust model rather than hide it. No vendor or architecture is selected by Option 2.

Provider selection must validate every required chain and route, contract and verifier configuration, permissions, precision conversion, reconciliation, upgrades, rate limits and recovery. A protocol claiming a global supply invariant does not establish that Bloom's deployment is safe. Restrict mint/unlock authority to qualified verified transfers and any separately disclosed issuance policy. Retained mint powers must be described accurately; do not advertise all mint authority revoked while a bridge still needs issuance authority.

### Liquidity and prices

One economic token does not mean one liquidity pool. Each supported trading venue needs actual funded liquidity and its own execution evidence. Price differences may persist because of liquidity, costs, delays or transfer interruptions; no identical-price or guaranteed-arbitrage claim. More networks can fragment a fixed liquidity budget and add costs, so do not present adding chains as automatically improving holders' outcomes.

Show chain-specific price, depth, fees and availability. A consolidated portfolio can group valid representations while retaining balances and route-dependent valuations by chain. Do not add per-chain market caps each calculated using the full global supply. Do not confuse token conversion at a unit ratio with guaranteed fiat value or full immediate redemption.

### Launch, expansion and interruptions

Let creators select the desired qualified networks and approve a coherent allocation/funding plan. Display per-chain deployment, liquidity and transfer-readiness status independently. Partial deployment is not a fully operational multi-chain launch; immutable completed actions cannot be universally rolled back. Exact activation sequencing and whether trading starts before every selected chain is ready remain to decide.

Later network expansion requires qualified deployment/peering, approved authority, verified supply accounting and explicit disclosure. It is not permission to increase global issuance or duplicate vested allocations. Existing transfers retain traceable state across upgrades or recovery.

A paused/failed route is marked unavailable. Track pending transfers and show what has been debited, credited, queued or failed; never blindly repeat a mint or promise instant refunds when the underlying design cannot provide them. Any retry/recovery must reconcile message delivery and balances. Keep transfer health separate from local market availability; evaluate affected trading and warnings without claiming every local pool must halt or remains safe. Provider failover must not create competing unbacked representations or bypass trust approvals.

### Creator and trader experience

The creation review identifies the global policy, chain allocation, transfer mechanism, fees, admin powers and pending support limitations. Users see which asset they hold and what moving it requires. Community hubs may share project identity while retaining per-chain channels/data. Evidence labels remain neutral; a Bloom launch and a cross-chain token badge are not endorsements.

Preserve user wallet control and explicit bridge/AI permissions. Holding a token, joining a hub or launching on multiple networks does not authorize automatically transferring a user's assets. A shared-supply design does not commit Bloom treasury liquidity, guarantees or insurance. Exact liability and legal terms need separate review.

## Primary-source evidence checked 23 October 2026

- [LayerZero OFT reference](https://docs.layerzero.network/v2/concepts/technical-reference/oft-reference) describes a global-supply token design using paired deployments and source debit/destination credit, with burn/mint or lock/unlock mechanisms. It also identifies cross-VM precision and configuration requirements. These are design capabilities, not a Bloom implementation audit.
- [Wormhole NTT transfer flow](https://wormhole.com/docs/products/token-transfers/native-token-transfers/concepts/transfer-flow/) documents locking/burning flows and queued transfers at rate limits. This supports comparing alternative mechanics and honest pending states, not selecting a provider.
- [Pangea documentation](https://www.pangea.trade/app/docs) was reopened as the owner's reference. This proposal does not adopt its supply, fees, security configuration or launch sequencing without separate review.

## Open choices and next decision

Initial supply and issuance powers; architecture/provider; supported routes; decimal/fee accounting; admin/upgrades; liquidity ownership and funding; deployment/activation order; recovery and final pricing remain open. Validate invariants under duplicate/out-of-order messages, interrupted transfers, changes of authority and partial launches. No live experiment or deployment is authorized.

Recommend next major decision: launch liquidity and price formation, including who supplies initial capital, whether launches use pools or a launch curve, distribution across selected networks, liquidity control and any graduation path. Compare these jointly before choosing numerical fees or supply settings.


## Owner approval and next decision

The owner says “Choose Option 2 and discuss launch liquidity”. Approve the shared-token model and proposed transparency/transfer rules. Specific supply policy, providers, mechanics and networks remain open. [Launch liquidity and price formation](LAUNCH-LIQUIDITY-AND-PRICE-FORMATION-PROPOSAL.md) is pending. No deployment or spending.


## Launch liquidity approved; token allocation pending — 23 October 2026

[Liquidity Option 2](LAUNCH-LIQUIDITY-AND-PRICE-FORMATION-PROPOSAL.md) is approved, superseding pending path-choice wording. [Token allocation and authorities](TOKEN-SUPPLY-ALLOCATION-AND-AUTHORITIES-PROPOSAL.md) is pending, with reviewed customizable templates recommended. Numerical supply, distribution, release and authority settings remain open. No implementation or spending.

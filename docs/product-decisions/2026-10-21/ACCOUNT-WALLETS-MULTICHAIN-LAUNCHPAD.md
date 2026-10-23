# Owner decision — unified profile, automatic Bloom wallet and selectable multichain launches

Recorded 21 October 2026 in Bloom - Prompts. Supersedes the pending identity choice in ACCOUNT-PROFILE-WALLET-PROPOSAL.md: the owner selected a modified persistent-account model with an automatically supplied Bloom wallet, not merely optional wallet creation. This is a local documentation record. No wallets, keys, chain deployments, accounts, paid calls or product implementation were created.

## Confirmed account and wallet experience

Every account connects to a stable profile containing sign-in, friendships and progression. Flexible sign-in and the previously proposed privacy, ownership, permission and recovery boundaries are accepted.

Each account automatically receives a Bloom wallet with an address for each supported blockchain. This is the desired built-in multichain experience; pump.fun and Axiom are user-provided UX references, not evidence that their custody or implementation has been reviewed or adopted.

Users can additionally connect existing wallets such as Phantom, MetaMask and Solflare, subject to supported networks and verified integrations. Those connections remain associated with the same profile. Watching a public address is distinct from proving ownership.

Paper trading has a separate virtual wallet, under the same profile, which users can fill with simulated balances such as USDC, SOL, ETH or other supported virtual assets. These balances are not real funds, real token issuance, or automatically spendable on-chain. Paper/manual/AI result attribution and the independent progression tracks remain visible. Practice refill/reset rules and eligibility for ranked-paper results still need specification; refill permission is not authorization for score farming.

Account access, wallet linking, holder eligibility, manual signing and AI mandates remain separate permissions. Login or automatic wallet provisioning does not automatically authorize autonomous trading. Users may grant broad AI authority inside their explicit guidelines without per-trade approval. Public profile association is private by default unless selected, while blockchain activity itself remains public. Recovering an account does not by itself recover an externally controlled wallet.

## Important unresolved wallet implementation choices

Automatic provisioning describes the product experience. The owner subsequently approved Option 2: user-controlled Bloom wallets with assisted recovery and separately authorized autonomous trading. See WALLET-CONTROL-RECOVERY-PROPOSAL.md for the approved product rules and retained alternatives. The provider, technical custody/key architecture, exact export and recovery mechanisms, supported chain rollout, creation/gas costs, address lifecycle, session/delegation mechanisms and failure handling remain open. An address per supported network does not imply funds or permissions are interchangeable across networks or require all address strings to be different. No universal every-chain support or immediate rollout is promised.

## Confirmed launchpad direction

Creators should be able to select one supported blockchain, two, or all supported blockchains for a launch. Preserve the broader ability to choose a subset rather than imposing a fixed all-chain launch. Requested network ambitions: Solana; Robinhood Chain; Ethereum; BNB/BSC; Base; the future Bloom blockchain; and Bitcoin if feasible. The launchpad remains its own planned product area; this addition does not move it into the first intelligence/trading/social milestone by implication.

Earlier direction remains visual customization first, reviewed token mechanics later. No supply allocation, mint authority, bridge, launch fees, liquidity model, identical cross-chain pricing, token transfer mechanics or chain rollout schedule is selected by this message.

Normalize BNB/BSC as BNB Smart Chain (BSC) for the initial network list, with BNB the native asset. Do not count BNB and BSC as two independent deployments absent a different named BNB ecosystem network. Interpret Robinhood as Robinhood Chain, not a brokerage integration. Bitcoin feasibility remains explicit; future Bloom depends on a separately established blockchain.

## Pangea reference — public documentation checked this turn

Pangea documents a token launch across five networks: Ethereum, Base, Robinhood Chain, BSC and Solana. It describes an OFT-based multichain token and separate pools. Its documented workflow launches on all five at once. Bloom's owner specifically requests selectable networks, which is an additional product requirement rather than an exact copy of that documented workflow. Pangea's claims and architecture are not independently audited by reading its documentation.

Reference: https://www.pangea.trade/app/docs
Chain-name reference: https://www.bnbchain.org/en/bnb-smart-chain
Robinhood Chain reference: https://robinhood.com/us/en/support/articles/robinhood-chain-testnet/

## Recommendations, not newly approved mechanics

- Present one wallet area with clear per-network assets/balances, connected external wallets and a visually distinct paper mode under the stable profile.
- The wallet control/recovery product model is now approved as Option 2; evaluate providers and technical recovery/delegation mechanisms against its requirements before implementation.
- Treat multichain launches as a unified creator workflow, with explicit token identity, supply accounting, chain-specific status and partial-failure handling. Clarify later whether assets are transferable representations of one token or independent chain-specific tokens. The Pangea analogy suggests interest in the former, but does not approve a bridge or supply formula.
- Do not promise identical prices or atomic all-chain completion. Source design, gas, liquidity and bridging need feasibility, security and economics review before implementation.

## Still open

Wallet control/recovery implementation details and supported-network release sequence; permission mechanisms; paper competition/refill accounting; launchpad timing and selected-network economics; token relationship across chains; global/per-chain supply and liquidity; bridge trust and failure/recovery; Bitcoin implementation route; future Bloom chain design. Maintain these as open, without silently filling them from competitor examples.

## Subsequent owner approval — 21 October 2026

The owner approved user control with assisted recovery and the proposed Option 2 rules. User ownership, a tested exit path, stronger verification for sensitive actions, separately revocable AI mandates, and reconfirmation of automation after security recovery are now confirmed direction. Exact recovery factors, provider selection and numerical limits remain open. No implementation or spending is authorized by this approval.

## Subsequent owner approval — multichain launch, 21 October 2026

The owner selected Option 3 with research, wallets, manual trading, AI trading and paper trading required at launch on every network in that option: Solana, Ethereum, Base and BNB Smart Chain. Initial deepest capabilities and knowledge focus on Solana and Ethereum, with a top-of-market quality target to validate. Base and BNB Smart Chain must offer all five capabilities from launch and advance toward equivalent depth. See LAUNCH-BLOCKCHAIN-ASSET-COVERAGE-PROPOSAL.md for the current decision and superseded alternatives. This settles the initial wallet network set; exact providers, integrations, assets, strategies and measurable release gates remain open. Robinhood Chain, native Bitcoin execution and future Bloom remain separate expansion decisions. No implementation or spending authorized.

## Owner correction — Robinhood Chain included at launch, 21 October 2026

The owner clarified: “No, robinhood chain will also be on the same level a BNB smart chain and Base, even from launch”. This supersedes the preceding interpretation that Robinhood Chain remained an expansion decision. The confirmed launch set is Solana, Ethereum, Base, BNB Smart Chain and Robinhood Chain. All five require research, wallets, manual trading, AI trading and paper trading at launch. Solana and Ethereum receive the deepest initial capabilities and knowledge; Robinhood Chain launches at the same capability/depth tier as Base and BNB Smart Chain and advances toward the same long-term quality ambition. User control, assisted recovery and permission standards apply equally. Native Bitcoin execution and the future Bloom chain remain separate. No implementation, provider selection or spending authorized by this correction.


## Creator workflow proposal — 23 October 2026

[Launchpad creation options](LAUNCHPAD-CREATION-EXPERIENCE-PROPOSAL.md) are pending. Preserve selection of one/several/all qualified launch networks, visual customization first and reviewed mechanics later. The eight-network trading target and Solana/Robinhood intelligence priority do not establish launchpad deployment support; supply relationship, qualified networks, timing, liquidity and fees remain separate. No implementation, deployment or spending.


## Creator studio approved; multi-chain token relationship pending — 23 October 2026

[Creator studio Option 2](LAUNCHPAD-CREATION-EXPERIENCE-PROPOSAL.md) is approved, superseding pending workflow wording. [Multi-chain token options](MULTICHAIN-TOKEN-MODEL-PROPOSAL.md) are pending; one economic token with a declared global supply policy is recommended. Transfer mechanics, providers, launchpad network qualification, liquidity, numerical settings and launch timing remain open. No implementation or spending.

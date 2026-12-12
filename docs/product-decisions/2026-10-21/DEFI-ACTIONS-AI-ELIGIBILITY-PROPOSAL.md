# Owner decision — DeFi actions and AI eligibility

Prepared 21 October 2026; approved 22 October 2026 (Europe/Stockholm). Status: Option 2 approved, including all proposed rules and action coverage. Owner statement: “I choose option 2: broad AI autonomy with explicit permissions, and I also completely agree with all the rules and the action coverage you proposed.” Documentation only; no implementation, paid calls, providers selected or other-chat messages.

## Existing scope

Solana and Ethereum have an approved comprehensive DeFi launch scope including staking, lending/borrowing, liquidity management, derivatives and cross-protocol automation, incorporating deep intelligence, manual execution, AI, paper trading and all prior rules. Base, BNB Smart Chain and Robinhood Chain retain research, wallets, manual trading, AI trading and paper trading at their approved initial depth. Exact advanced product parity across all five networks is not implied.

AI already may choose among approved strategies and reallocate capital within an overall mandate without per-trade approval. User-controlled wallets, assisted recovery, revocable delegation and separation from account login remain approved. This decision does not reconstruct or replace the earlier strategy menu or seven templates; reconcile their exact text before implementation.

## Historical options for permission design

1. Selective autonomy: autonomous spot/staking/supply workflows; borrowing, derivatives and complex liquidity changes normally prepared for user confirmation. This would deliberately constrain autonomy for those categories and requires an explicit owner choice; it is not an inferred existing restriction.
2. Broad autonomy with explicit category permissions (selected): all approved DeFi categories may be delegated, including borrowing and derivatives, when the user enables them within a clearly specified mandate. Each category includes meaningful permissions for entry, management and exit. Users can enable all supported categories in one guided setup with a clear review; no repeated per-trade permission. Global limits and category-specific boundaries enforced outside the model. Risk reduction uses permissions reserved at mandate setup, not a new blanket authority.
3. Broad portfolio permission package: one explicit approval includes all listed supported DeFi categories under overall limits, with optional exclusions and less granular setup. Still bounded by supported integrations, named strategies and existing ownership boundaries. Requires especially clear disclosure that borrowing, leverage, liquidity provision and locking funds are included. New unlisted activity categories or widened exposure still require renewed permission. Offers simpler setup but less explicit distinction of consequences.

## Approved action coverage

All rows below are approved manual and AI-eligible action coverage on specifically supported products/venues, with corresponding paper workflows required for the covered launch products. Specific integrations, instruments and composed strategies remain open; approval of a category does not approve every protocol or grant user permission automatically. Paper simulation is not a guarantee of live behavior. Each category must have qualified integrations; arbitrary protocol calls are not supported by default.

| Category | Manual and AI-eligible actions | AI mandate boundaries |
| --- | --- | --- |
| Spot trading | Buy/sell/swap; supported conditional orders and staged trades; rebalance | Assets, markets, capital/exposure, order behavior and execution costs |
| Staking | Stake/delegate; supported liquid-staking entry; claim/reinvest; initiate unstaking/redemption | Eligible forms/providers, allocation, lock/exit conditions and liquid reserve; no validator operation or restaking automatically implied |
| Lending/supplying | Supply assets to supported markets; withdraw; claim/reinvest income | Approved assets/protocols, concentration and withdrawal availability; supply permission alone does not permit collateralized debt |
| Borrowing | Enable approved collateral; borrow; repay; add/remove collateral where permitted | Explicit debt permission; debt ceilings, liquidation buffer, collateral eligibility and permitted use of borrowed funds |
| Liquidity provision | Add/remove liquidity; choose and adjust supported ranges; collect/reinvest fees | Approved pairs/pools, range discretion, capital and inventory exposure, rebalancing costs |
| Derivatives | Open/increase/reduce/close supported positions; adjust margin; hedge | Explicit product, long/short, leverage/margin and collateral permissions; exact products remain open; perpetuals are a candidate, not an approved universal derivative type |
| Cross-protocol strategies | Combine already authorized actions and reallocate between approved protocols | Composition must satisfy the whole mandate; borrowed-fund deployment, leverage loops and cross-chain transfers are not implied by isolated permissions |

## Approved permission and behavior rules

- One mandate can enable all supported categories after clear user review. Users retain the ability to delegate broad discretion without approving every transaction. No platform-selected numerical caps are introduced in this decision; values remain separate.
- Global allocation/debt/exposure limits apply across the mandate; category or venue limits do not each authorize spending the whole budget. Account for pending orders, committed collateral, locked funds and fees when checking available capital.
- Enforce permissions outside the model; outputs and retrieved content cannot expand permissions. New assets/protocols follow the approved eligibility rule, not silent self-authorization. Exact permission architecture remains unselected.
- Supply-only permission cannot become borrowing. Permission to borrow and stake separately does not automatically permit leveraged staking or recursive borrowing. Composed strategies must be explicitly eligible; an approved combination can then run autonomously.
- Include permission to reduce/close approved positions, cancel unfilled orders, repay from allocated reserves and return available funds to the user's designated wallet when possible. Do not draw from unrelated wallets or create new debt to rescue a position without explicit authority. Closing, repayment and collateral changes can fail, incur losses or become impossible; do not promise rescue.
- Pause new exposure, halt all future delegated signing and close positions are distinct controls. A pause may preserve explicitly permitted position-management actions; full revocation prevents future delegated signatures and cannot simultaneously promise automatic exits. Already submitted transactions and protocol liquidation remain outside the pause's reversal power.
- Cross-protocol actions on a supported chain are not permission for bridging or cross-chain leverage. Under the approved launch permission model, cross-chain bridging remains a separate decision. Protocol transfers to authorized contracts are allowed within scope; arbitrary withdrawals, key export, recovery changes and privilege escalation are not.
- Display fees, interest, funding, rewards, position effects, exit conditions and estimated results; separate facts from uncertain models. Explain why the AI acted, what permission it used, and the resulting position, including failures and partial completion. A profitable result is not proof the decision followed its mandate.
- Product coverage includes a realistic paper counterpart for chosen supported live workflows: interest, funding, liquidity/price impact, LP inventory changes, liquidation, fees and redemption waits as applicable. Unsupported or approximate mechanics must be labeled; no invented fills or risk-free default outcomes. Missing reliable simulation is a disclosed readiness gap to resolve, not silent paper coverage.
- Qualification requires supported token/protocol identity, action simulation or appropriate validation, state reconciliation, enforceable permissions, cost accounting, monitoring and known failure/exit behavior. Source contract or protocol changes trigger reassessment of affected routes. None of this promises absence of smart-contract risk or liquidation.

## Why the distinctions matter

Aave describes debt health and liquidation eligibility changing with collateral/debt values; supply permission and borrowing permission therefore have materially different consequences. Ethereum staking withdrawals can involve queues, and liquid/pooled staking withdrawal behavior varies by provider; allocations are not always immediately available. These examples inform permission design, not vendor selection or investment recommendations.

https://aave.com/help/borrowing/liquidations
https://ethereum.org/staking/withdrawals/
https://ethereum.org/staking/pools/

## Still open

Supported protocols and per-network product/action inventory; exact derivatives/staking forms; approved strategy composition; numerical limits and eligibility tests; monitoring and failure details; paper fidelity and quantitative release gates. Previous strategy/template commitments must be recovered and reconciled before narrowing them or implementing. No spending or implementation authorized.

## Subsequent owner direction — 22 October 2026

The owner selected full cross-chain strategy orchestration in FUNDING-CROSS-CHAIN-TRANSFERS-PROPOSAL.md, while requesting parts of the Option 2 funding experience. This supersedes the earlier exclusion of cross-chain orchestration from selected product scope. Explicit permissions and composed-strategy eligibility still apply; exact routes and strategy combinations are not automatically approved, and implementation/spending remain unauthorized.

## Subsequent leverage investigation — 22 October 2026

The owner requested investigation of leveraged memecoin trading and one account funded from supported chains with risk-weighted multi-asset collateral. This is research authorization, not approval of a native margin engine, arbitrary collateral or numerical leverage. See [LEVERAGED-MEMECOINS-RESEARCH.md](LEVERAGED-MEMECOINS-RESEARCH.md) and [LEVERAGE-ACCESS-REGIONS.md](LEVERAGE-ACCESS-REGIONS.md). Existing derivatives category approval remains; vendor, instruments, collateral, jurisdictions, capital and liability boundaries are unresolved.

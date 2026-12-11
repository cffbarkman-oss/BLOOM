# Competition accounts and outside funding

22 October 2026. Owner-approved product direction: dedicated competition accounts and the proposed funding, isolation and user-control rules. No implementation or spending.

## Approved context

Unlimited paper practice remains separate from approved fixed seasonal paper league capital and developer-configurable tournament accounts. Tournaments may have different published amounts and denominations, including 10, 1,000 or 10,000; equal-capital events give all entrants the same conditions. The official live leagues use approved open-capital participation and net cash profit; no common starting bankroll applies. Dedicated fixed-capital account rules govern the separate equal-capital live tournaments. See [live-league capital](LIVE-LEAGUE-STARTING-CAPITAL-PROPOSAL.md).

## Approved experience

A Competition account appears under the user's existing profile for each event or season. No extra sign-in. For paper it is a separate virtual ledger, not a new on-chain wallet. For live fixed-capital events, use dedicated user-controlled on-chain accounts or genuinely isolated provider subaccounts, potentially several chain addresses represented as one event account. The specific custody/permission implementation requires validation and is not chosen here.

At enrollment, declare the denomination, exact qualifying starting equity, timing, permitted venues/assets/financing and gas policy. Admit the account only after reconciling settled funds, fees and all existing positions/liabilities. Standard fixed-start events begin without imported positions. Freeze initial eligible capital at the start; profits may increase usable equity, losses reduce it. No additional external collateral, margin support, fee funding or restarts unless the event explicitly permits it. Allowed event borrowing/leverage remains governed by the published rules and its liabilities count.

## Receiving is different from qualifying

An ordinary public-chain wallet cannot reliably refuse every incoming transfer. Solana standard token transfers require the source authority's signature, not the recipient's approval. Ethereum also has transfer paths that cannot be prevented merely by rejecting normal payable calls. A fresh address or a hidden deposit button is not sufficient enforcement.

Unsolicited deposits, dust and unrelated airdrops do not qualify as event capital or profit and must not cause automatic disqualification: rivals could otherwise sabotage entrants. Approved strategy proceeds, sale settlements, rewards and reconciled internal cross-chain movements are different from outside funding. Define their treatment up front.

Enforce an eligible-capital ledger at the execution and collateral boundaries, using verified permission controls or a provider that can genuinely isolate the event account. Extra funds must not increase spending, collateral, borrowing power or available gas subsidy. Subtracting a deposit from final PnL alone is inadequate: its subsequent gains could still give an advantage. Where a user can trade outside Bloom using their own keys, monitor the complete account and invalidate deliberate boundary violations under published rules; do not claim an ordinary wallet prevents these actions.

If an incoming transfer cannot yet be classified or isolation fails, mark results provisional and stop new competitive exposure through Bloom while preserving risk-reducing exits. Reconcile before certification. Do not confiscate or automatically return unsolicited assets; return/sweep actions can incur fees or unsafe interactions. Supported exclusion/recovery methods need chain-specific review.

Example: start with 1,000 USDC, legitimately reach 1,100, then receive an unsolicited 500. Eligible equity stays 1,100, not 1,600; the extra 500 cannot finance an eligible position. The complete wallet still truthfully shows all owned assets. One event budget spans all its networks; transfers between registered event accounts are not new grants or profits.

## Control, costs and alternatives

Preserve user control with an exit/withdrawal path. Leaving a fixed-capital contest may end competitive eligibility under its rules but does not forfeit ownership of funds. Fund custody and open-position constraints must be clear before entry. No indefinite lock merely for ranking integrity.

Live trades and transfers incur actual network/provider fees. Include gas in starting resources or publish an equal, bounded sponsorship mechanism with consistent score treatment; arbitrary outside gas support is a loophole. A $10 live event might be viable only on selected low-cost routes, while paper events can simulate it and reveal the effect of costs. No particular minimum or sponsorship is approved.

Tracking a user's ordinary mixed wallet is simpler but weak for strict equal-capital prizes. Dedicated isolated accounts plus complete accounting are approved product direction. A bespoke universal competition vault might enforce more constraints but creates substantial contract, custody and multichain complexity; it is not automatically selected. Provider collateral sharing must be disabled across event/non-event accounts or that provider route is unsuitable for this format.

## Sources checked 22 October 2026

- [Solana token transfers](https://solana.com/docs/tokens/basics/transfer-tokens): source owner or delegate signs.
- [Ethereum accounts](https://ethereum.org/developers/docs/accounts): account and wallet distinctions.
- [EIP-6780](https://eips.ethereum.org/EIPS/eip-6780): Ether transfer through SELFDESTRUCT persists; do not design around a guarantee that rejecting ordinary deposits blocks all incoming funds.

The owner approves the product controls above. These are requirements, not verified Bloom capabilities. Specific providers, custody/permission implementation, detailed entry/exit procedures and sponsorship settings remain open. This approval does not impose a starting-capital cap on the official live leagues or authorize implementation, wallet creation, funding or spending.

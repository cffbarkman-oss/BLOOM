# Funding execution and recovery — grouped owner decision

23 October 2026. The owner selected funding-asset Option 2. The execution/recovery proposal below remains unapproved. Documentation and public-source research only; no implementation, spending or transactions.

## Confirmed basis

Owner: “Choose Option 2 and discuss funding execution and recovery”. This approves the [stablecoin-first asset shortlist](LAUNCH-FUNDING-ASSET-COMPARISON.md) for qualification: USDC on six networks, USDG as Robinhood's candidate, a separately qualified BNB stablecoin, flexible payments and reviewed native/major reserve alternatives. BNB's exact asset, providers, numerical presets and live route acceptance remain open. Earlier shortlist pending statements are historical.

Candidate A remains provisional: 11% Solana DBC native LP lock for 25 hours, 89% initially native-unlocked but controller-protected. Every protected position remains unavailable for private withdrawal. All eight networks and both launch paths remain required. Preserve the [approved incomplete-launch lifecycle](INCOMPLETE-AND-ABANDONED-LAUNCHES-PROPOSAL.md), existing user-control/mandate boundaries and fixed quote asset through ordinary graduation.

## Options

1. **Guided manual recovery.** Bloom displays status and prepares the next supported action; users authorize recovery steps individually. Strong visible control, but more interruptions and support burden. Existing autonomous-trading permissions are not removed; this is the funding workflow default.
2. **Managed execution within explicit limits — recommended.** Bloom tracks every step, resumes eligible work and performs bounded recovery under the user's original authorization or an existing compatible mandate. New asset/network/recipient exposure or higher limits requires additional authorization. One simple progress view with inspectable details.
3. **Broader automatic recovery mandate.** Users can additionally authorize alternative route/provider sets, return conversions and repeated attempts within aggregate bounds before starting. Less intervention, but more permission complexity, variable costs and provider qualification. It still cannot reverse irreversible transactions or bypass asset protections. It does not authorize Bloom-financed advances, guarantees or insurance.

Option 2 is the recommended default. The broader previously approved AI autonomy remains available within its explicit mandate; do not impose a fresh click on every step it already authorizes. This proposal defines funding behavior, not reduced AI strategy scope.

## Proposed Option 2 experience

### Before execution

Show source asset/network and amount; destination launch and exact quote asset; expected and minimum net delivery; the minimum required for the requested launch action; conversion/bridge/provider costs; Bloom charges; estimated gas and enforceable spend limits; quote validity; expected duration; permitted provider/route set; and recovery destination. Explain any nonrefundable incurred costs. Give details on demand while keeping the normal flow brief.

Offer the best qualified route for the user's chosen balance of speed and total cost. Same-chain direct payment is the first comparison baseline, not an unmeasured claim that it is always cheapest. Prefer a single atomic same-chain operation where qualified; otherwise expose independently completed steps. Never present multiple cross-chain transactions as universally atomic.

Bind approval to amount, asset identities, chain, recipient, minimum receipt, expiry, allowed route set and aggregate costs, including retries/recovery. Gas estimates are not guarantees. Do not use fresh allowances as new spending authority. Avoid duplicated Bloom fees on conversion legs; fee collection must match completed services and the approved economics.

### Normal completion

One visible sequence: awaiting approval, submitted, settling, funds received, launch action executing, complete. Show action-needed, recovery-in-progress and unresolved-incident states when appropriate. Persist progress across device/browser closure; mobile and web share the same operation record. Success requires the correct final asset, amount, recipient and launch outcome, not just a source-chain transaction or provider success flag.

Credit actual eligible received funds once. Pending transfers are not spendable reserves. Existing launch targets and protected reserves cannot be altered to make an underfunded action succeed. Extra received funds stay attributed to the user unless an explicit purchase/liquidity amount authorizes their use.

### Expiry, delays and retries

If a quote expires before submission, refresh it. Proceed only if a valid existing authorization covers the refreshed terms; otherwise request approval. After submission, quote expiry is not a cancellation. Track the existing operation and its actual settlement rights.

A provider outage, missing status or elapsed estimate is not proof of transaction failure. Reconcile chain receipts, provider state and balances before any resend. Retry only an uncompleted step when duplicate execution/spending is prevented. Use an aggregate retry budget and bounded automatic attempts, then escalate to a visible recovery case with a named operational owner and next update. Exact time windows depend on the qualified route; no blanket five-minute refund promise.

Notifications should report material delay, required action and verified recovery under existing privacy preferences. A time limit on automated polling must not erase or silently close an unresolved asset claim.

### Partial execution

If bridging succeeds but a destination swap or launch action fails, identify the actual asset, amount, network and controlling address. Prefer a user-controlled destination or a qualified recoverable execution contract with verified ownership claims; exact custody implementation remains to qualify. Never pool recoverable balances into Bloom operating funds.

Offer supported choices: resume within permission and remaining cost budget, keep/claim the received asset, or obtain a new conversion/return quote. A return transfer is a new transaction with potential costs and price changes. Additional money, changed minimums or new recipients require approval outside the existing mandate. A failed optional purchase does not mean a successfully deployed token was never created.

If some selected launch networks complete and others do not, preserve completed state, show partial completion and recovery for missing parts. Do not duplicate deployment or silently redefine an eight-network plan as complete on one network. Healthy markets may remain usable under the previously approved activation rules.

### Refunds, fees and responsibility

Return or make claimable unused recoverable funds to their verified entitled owner through a supported path. Disclose the actual return asset and network; returning the original asset/amount is not universally possible. Distinguish unused allowances, reversible/unused fees, executed provider services, gas spent and conversion proceeds. Release unused reserved balances; reverse or credit unearned Bloom charges where technically possible. Do not promise refund of all third-party costs.

A completed market trade that falls in value is not a failed-delivery refund. Bloom operational errors need documented investigation, correction and a separate remediation decision; this proposal neither waives applicable obligations nor grants an unlimited compensation guarantee. Pricing of support, subsidies, reimbursement caps and insurance remain separate economics/legal work. Do not use protected project liquidity or other users' funds to cover recovery deficits.

### Issuer, bridge and chain incidents

Stop new funding through the affected route or asset where the evidence warrants it; narrow the intervention to the affected exposure. Preserve tracking and recovery for transfers already in progress. Keep unrelated qualified routes and markets available where possible. Do not mislabel an outage or unavailable evidence as proven loss.

A depeg, issuer freeze or exploited bridge does not authorize automatic conversion of existing protected reserves, substitution of another stablecoin at parity, or rewriting launch protections. Existing-position actions require the preapproved incident/contract rules and valid authority. Record actual shortfalls or inaccessible funds; a terminal incident must have explicit unresolved/claim status and escalation, not fabricated recovery. Detailed provider-specific recovery procedures are required before real-money enablement.

## Illustrative journey

A creator pays Base USDC for a Robinhood USDG launch. Bloom presents the qualified route, costs, minimum USDG and approved recovery destination. If the transfer arrives but the final conversion fails, Bloom reports the actual received asset and location. It can resume within authorization and cost limits, or offer claim/keep/return choices. It does not debit Base USDC again merely because the route status is delayed, claim the launch is funded with USDG before it is, or promise the original dollar value back.

## Current primary evidence and limits

[Circle finality documentation](https://developers.circle.com/cctp/concepts/finality-and-block-confirmations) distinguishes faster attestations from stronger-finality standard transfers, with chain-dependent timing and a Fast Transfer allowance. Published attestation averages are not end-to-end launch timing guarantees. No timings were benchmarked here.

[LI.FI status documentation](https://docs.li.fi/introduction/user-flows-and-examples/status-tracking) distinguishes partial deliveries, refunds, pending and unknown outcomes. Its success flag does not establish receipt of the exact estimated amount; actual delivery must be reconciled. These examples justify inspecting completed steps and balances. LI.FI is evidence for design constraints, not a selected or fully qualified Bloom provider. No provider call, wallet or transaction was executed.

## Grouped acceptance evidence before live use

Verify exact-quote payment, conversion, cross-chain success, quote expiry before/after submission, fee/minimum breaches, source reversion, delayed status, replaced transactions, duplicate callbacks/retries, insufficient destination gas, correct intermediate-asset claims, refund receipts, provider/chain outage, issuer freeze/depeg handling, partial multichain completion and revoked/expired mandates. Confirm atomicity where claimed, otherwise reconcile each step. Include device disconnect/reconnect and aggregate retry spending. No cases were executed in this planning turn.

## Next substantive step

After this choice, prepare one consolidated first-build authorization package: the proposed first end-to-end delivery, web/mobile outputs, real versus simulated boundaries, dependencies/critical path, acceptance criteria, effort/cost ranges and unresolved provider/security gates. Preserve the full launch vision while sequencing work. Do not start implementation without explicit authorization, and do not turn this recovery policy into another chain of minor owner decisions.

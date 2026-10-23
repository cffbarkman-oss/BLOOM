# Execution quality — priorities, presets and user controls

23 October 2026. Owner approved Option 2: adaptive execution within explicit user limits, with Balanced, Fast, Price-focused and Custom presets. No implementation, trading, paid testing, procurement or spending.

## Approved foundation

Bloom prioritizes trader outcomes and fast, advanced trading. [Cloud automation](ALWAYS-ON-AUTOMATION-PROPOSAL.md) is approved, as is the [unified control center](AUTOMATION-CONTROL-CENTER-PROPOSAL.md), now including configurable panels, saved layouts and custom control groups. [Copy allocation](COPY-ALLOCATION-AND-EXECUTION-PROPOSAL.md) is user-controlled with paid dynamic management under explicit mandates. All eight network targets and Solana/Robinhood highest-depth ambition remain. Quotes, fills and benchmarks are not yet validated Bloom capabilities.

## Options

1. Speed-first default. Among eligible routes satisfying the user's limits, prioritize shortest credible execution time and timely inclusion. Strong for time-sensitive trading, but may accept higher authorized costs or worse quoted price. Does not bypass checks or caps.
2. Adaptive execution within explicit user bounds. Compare expected net result, credible timing, route reliability and market conditions within the selected instruction, deadline and hard limits. Offer Fast, Balanced, Price-focused and Custom presets. Recommended; Balanced/adaptive is the default. It does not mean deliberately slow execution or a promise of globally optimal results.
3. Price-and-cost-first default. Prefer the strongest net quote and tighter pricing conditions, accepting greater likelihood of waiting or not filling when appropriate to the order. Useful for patient entries but less suitable as a universal default for urgent exits or short-lived opportunities. Waiting beyond a user's deadline is never implicit.

All options preserve mandatory checks and user-authorized scope. The difference is the default ranking objective; users retain advanced controls. Exact numeric presets require evidence and owner review.

## Approved Option 2 direction

### Evaluate the user's result

Compare executable eligible quotes using token amounts and a consistent valuation basis where needed, after relevant swap/venue, Bloom, provider, network/priority and bridge costs. Display expected output, enforceable minimum received where supported, estimated timing and cost components. Avoid counting price impact or an already-deducted fee twice. Distinguish estimates, quote guarantees and genuinely enforceable transaction bounds. Costs paid in another token and failed-attempt fees remain visible. Estimated rewards/cashback are separate from immediate execution proceeds unless actually credited.

Recommend no route preference that worsens the user's chosen objective solely to increase Bloom compensation. Show material routing conflicts/incentives; unchanged approved fee modeling is not a new fee decision. Ranking evaluates user outcomes within known routes, not every possible market or a guarantee of profit.

### Presets and advanced controls

- Balanced/adaptive: seek a strong net result with prompt execution inside the chosen timing and risk boundaries; adapt routing and allowed fee bids using conventional execution logic, not an LLM per tick.
- Fast: prioritize timely execution among eligible routes, allowing only the fee budget and price tolerance explicitly set by the user. Higher spending is not automatic permission.
- Price-focused: prioritize net quote quality and pricing discipline; disclose a lower fill likelihood or longer expected execution where supported. This does not convert a market instruction into an indefinitely resting order or silently delay it.
- Custom: expose supported route/venue preferences, slippage, price-impact cap, priority/total fee budgets, quote/transaction expiry, retry cost allowance, partial-fill treatment and protected submission preferences. Exact availability is chain/provider dependent.

A global preference supplies defaults; per-order, copy-source or AI-mandate settings may override those defaults within non-overridable account/mandate caps. Show the effective configuration and its origin. No model, preset or retry may expand hard authority or change the approved order type. If constraints cannot all be met, skip/pause/request a change according to the instruction rather than silently weakening them.

### Price discipline and trigger meaning

Slippage is movement from a quote to execution; price impact is the estimated effect of the user's own trade on available liquidity. Display them separately where measurable. Strict limit orders cannot violate their stated price even if that means no fill. Market-cap and percentage thresholds are triggers, not promises of execution at exactly that market cap or percentage. Show the pricing/supply basis and missing evidence; if the required basis cannot be verified, do not fabricate a trigger value.

Protective exits may use a separately preauthorized urgency profile and fee budget, still inside explicit bounds. A stop trigger cannot guarantee a particular fill during a gap or outage. Tight caps may prevent execution; present that trade-off when setting them rather than override them later. Automatic adjustment may operate only inside the previously authorized ranges.

### Submission, routing and recovery

Optimize quote acquisition, validation and submission latency without removing permission, balance, freshness or mandatory integrity checks. Support protected/private transaction submission where a qualified route provides it, explaining cost, latency and protection limitations. No universal MEV-proof claim. Exact providers and fallback settings remain open.

Retry only after reconciling submitted actions, with fresh eligibility/quote checks as appropriate, within expiry and cumulative cost limits. Do not chase an outdated copy signal. Route fallback cannot create a duplicate economic trade or introduce an unauthorized bridge, venue, transfer, signing model or higher risk tier. On cross-chain flows distinguish source acceptance, destination availability and settlement; never advertise source submission speed as completed destination trading.

### Measure and expose actual quality

Provide an execution receipt showing instruction/trigger time, source observation time where relevant, submission, inclusion/confirmation, quoted and actual output, fees, partial fills and reasons for failure or non-execution. Compare with the saved contemporaneous quote or defined decision-time benchmark, not hindsight prices. Label missing benchmarks. Source trader and follower fills remain distinct.

Measure median and tail latency, stale quotes, fill rate, failed/duplicate orders, quoted-versus-realized outcome, total costs and recovery. Segment by chain, trade size, liquidity, congestion, route, order type and device/network path. Include attempted, failed and skipped orders with clear denominators; do not inflate quality by reporting successful fills alone. Confirmed/final states depend on the chain and do not mean the same thing as a click acknowledgement.

Establish per-network targets before acceptance tests; numerical targets and comparative claims require representative evidence. Do not invent a universal sub-second end-to-end promise or claim to beat another product without matched tests. Paper execution models realistic costs, lag and availability; it is not proof of live execution quality. The broad AI model experiment does not certify execution infrastructure.

### Device and plan consistency

Free/paid users share essential execution controls and integrity standards. Payment does not silently buy wider tolerances or force more expensive routing. Genuine external priority costs are disclosed and require an authorized budget. Preserve advanced controls on desktop and mobile with device-appropriate interfaces. No new paid latency tier is approved.

## Evidence checked 23 October 2026

- [LI.FI quote API](https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer) exposes FASTEST/CHEAPEST routing preference, slippage, output/minimum estimates and fee/gas information. This supports explicit route trade-offs, not verified Bloom coverage or a provider selection.
- [Jupiter current Swap API](https://developers.jup.ag/docs/swap) distinguishes managed multi-router execution from customizable routing and documents slippage and fee controls. Managed versus custom paths have different control/cost properties; compatibility with Bloom's caps must be checked. Provider performance claims are not independent benchmarks.
- The older Jupiter Metis send-transaction guide redirects to V1 and explicitly states it is superseded by Swap V2. Do not implement against that older guide merely because it was previously linked. No API calls, quotes or trade benchmarks were run in this research.

## Open settings and next decision

Precise route-ranking methods and numerical presets; provider coverage/control compatibility; default protected-submission fallback; numerical service targets and budgets remain open. Recommend next grouped product decision: AI mandate limits and overrides, covering authorized capital/exposure, loss-response rules and when new user approval is required. Existing broad autonomy remains; the question is its explicit operating envelope, not whether autonomy is allowed.


## Owner approval and next decision

The owner says “Choose Option 2 and discuss AI mandate limits”. Approve adaptive execution and the proposed rules; numerical presets, targets, providers and budgets remain open. [AI mandate limits and overrides](AI-MANDATE-LIMITS-AND-OVERRIDES-PROPOSAL.md) is pending. No implementation or spending.

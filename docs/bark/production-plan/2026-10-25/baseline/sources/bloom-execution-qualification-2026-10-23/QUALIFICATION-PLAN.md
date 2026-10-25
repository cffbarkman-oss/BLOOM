# Bloom execution qualification plan

23 October 2026. Planning package for later execution in Bloom WORKING. No provider benchmark, signing test, account creation, funding or implementation has been performed. The plan preserves the approved eight-network scope and the highest day-one depth targets for Solana and Robinhood.

## Approval recorded

The owner said: “I completely agree and approve. Choose Option 2 and prepare qualification testing”. This approves the positive-price-improvement policy proposed in the [cost and permission review](../bloom-execution-costs-permissions-2026-10-23/REVIEW.md): Bloom takes no additional cut, passes through improvements it controls, and prefers providers that pass them through. A provider-retained improvement route is eligible only with disclosure and qualified evidence of a better net outcome within the user's execution preferences and protections. Unknown counterfactual fills and solver spreads are not represented as money owed to the user or as cashback.

This record supersedes that proposal's pending status. It preserves all earlier architecture, shortlist, wallet, recovery, permissions, fee-model and fallback approvals. It does not approve the new estimates below, final provider procurement or a funded run. Historical reports remain unchanged.

## What qualification must establish

Select routes that deliver the user's intended result at competitive total cost, within the precise authority granted. A provider passes only for a specific network, asset/action class, route mode, wallet/signing configuration and tested version. A chain listing, successful quote or passed simulation does not qualify execution, recovery or leverage.

Keep the existing shortlist: Jupiter managed versus custom construction on Solana; 0x and Uniswap for EVM comparison; Relay and LI.FI for cross-chain comparison, with Across as a direct comparator. Solana 0x and qualified direct venues remain secondary comparisons. Preserve the separate leverage shortlist and optional exchange-backed experience. Qualification does not require integrating every shortlisted product.

## Sequence and proposed effort

| Stage | Work and deliverable | Start condition | Planning estimate |
|---|---|---|---|
| A | Public evidence, approval recovery, test specification and budget assumptions | Authorized planning | This package prepared; provider terms must be refreshed before execution |
| B | Account-specific terms and paired unsigned quotes; exact asset and deployment registry | Dedicated Bloom access, confirmed billing, authorized collection tooling | 3–5 working days after access and tooling are ready |
| C | Transaction decoding, permission boundary tests, simulation and controlled fault tests | Authorized implementation of an isolated test harness; B evidence sufficient for each tested route | 5–10 engineering days initially; integration gaps can extend this |
| D | Small funded canaries, then a proposed maximum 240-action pilot | C passes for the exact route; concrete funded-run preflight approved | 3–7 calendar days across varied conditions, excluding remediation |
| E | Representative reliability and latency campaign, then production observation | Pilot reviewed and production-like execution available; separate budget | Size and duration determined by pilot, claim scope and traffic conditions |

These are workload estimates, not vendor commitments or a promise that launch readiness follows in two weeks. B and C can overlap on independently ready routes. No schedule or integration work is assigned to AstraSol. Use a dedicated Bloom test environment later; exact host/region selection follows latency and cost evidence. The broad AI-model experiment remains separate and deferred until representative integrated workflows exist.

## Coverage and sampling

The accompanying matrix retains Solana, Robinhood, Ethereum, Base, BNB Smart Chain, HyperEVM, Arc and Ink, and all 56 directed cross-chain pairs. Every result is currently **not run**. Validate current network status and exact asset support; do not silently remove an approved launch target when a route is unavailable.

Proposed first quote sweep: eight networks × four asset classes × two directions × four notionals × three observation windows = 768 same-chain comparison situations. Classes are liquid major, stable funding pair, established memecoin and fresh launch; include pre-graduation, migration and graduated states in the fresh-launch cohort where available. Add 56 directed pairs × three funding/action patterns × four notionals × three windows = 2,016 cross-chain situations. Patterns are funding transfer, funding plus purchase, and authorized sell/transfer/rebuy composition.

Total: 2,784 comparison situations. Each requests each eligible candidate independently; this is not a provider-call count. Retry/status/approval queries also consume quotas. Use $10, $100, $1,000 and $10,000 equivalent sizes for unsigned quotes, not a commitment to fund those amounts. Freeze exact assets, token representations, timestamps and valuation sources before collection. Unavailable assets, unsupported modes, no-route responses and restricted accounts remain explicit coverage gaps, not successful tests or silently replaced samples.

Collect at least two comparable providers where qualified options exist. Use the same input amount, permissions, price limits and fee configuration. Request within a predefined short window, rotate request order and log market movement; stale quotes are not compared as if simultaneous. Pre-register the window after instrumentation checks and before scored collection. Do not widen user limits to manufacture route availability. Preserve fee-bearing and fee-free diagnostics separately.

The proposed 240-action pilot comprises 128 same-chain actions (40 Solana, 40 Robinhood, eight on each remaining network) plus two actions on each of 56 cross-chain directions. These are small functional samples, not per-provider reliability proof. Count buys, sells and unwind actions separately; setup approvals, recovery transactions and cancellations add billable events even when not scored as trading actions. Start with 24 canaries selected across qualified route families; stop and review before the remainder. If an exact route lacks approval, coverage or budget, mark it blocked and leave its slot unrun. Do not reallocate it to an easier chain and claim full coverage.

## Measurements and fair comparisons

Record device intent time, authorization start/completion, quote request/response, validation completion, signature, submission, inclusion, fill, spendable destination balance, finality and recovery completion. Use synchronized clocks and monotonic durations where possible, with uncertainty recorded. Present click-to-fill and click-to-spendable funds, plus the component timings. Mobile/web, cold/warm wallet, first approval/reuse, region/connectivity, congestion, order size and market liquidity are separate strata.

Bloom's roughly half-second-or-better ambition remains an execution target. A fast animation, acknowledged request, signature or prefunded destination purchase is not proof of half-second bridging or finality. Report p50, p95, p99, worst cases and sample size; a small pilot cannot support a credible p99 claim in tiny cells. The owner has not yet specified a launch percentile for the half-second target. Bring measured feasibility and a proposed service objective back together; do not silently choose an easier metric.

For every result record gross input, actual output received, separately paid gas/tips, rent/account creation, provider/service/pool costs, price impact, signing costs and recovery costs. Show nominal units and a timestamped common-currency valuation. Separate embedded costs from separately paid costs to avoid double counting. Include accrued cashback/referral liabilities, positive improvement disposition and fixed-plan allocation. A small sample's retained service fee is not operating profit. Preserve the modeled 0.60% spot rate and sensitivities as candidates, not fees for every bridge, stablecoin or leveraged action.

Compare observed quotes and realized results with their actual exposure to market movement. Use randomized/interleaved small fills only after authorization; cannot observe two providers' counterfactual fills for the same trade. Record solver, bridge, liquidity venue, signer and RPC dependencies: two aggregators using the same underlying bridge are not independent redundancy.

## Permission and recovery acceptance

Carry forward all 16 [permission cases](../bloom-execution-costs-permissions-2026-10-23/PERMISSION-CASES.json), expanded in TEST-CASES.json. Each applicable negative case needs a valid positive control, boundary values, replay/concurrency checks where relevant, an expected enforcement layer and captured evidence. Planned configurations include both Privy and Turnkey against seven route modes, without selecting either signer. This yields 224 initial case/configuration slots; unsupported combinations remain unqualified, not passed. External wallets require separate connector tests and cannot inherit embedded-wallet results.

Verify exact chain/token, spender, recipient/refund, nested instructions, router implementation, fee and minimum-output bounds; mandate expiry/revocation; aggregate reservations across manual/copy/AI actions; strict limit prices across refreshed quotes; no unauthorized public fallback; and no duplicate debit after an ambiguous response. Test free/paid account changes and web/mobile using the same underlying permission state. Paper credentials must never authorize a live action. Normal user withdrawal and recovery rights must remain available independently of trading delegates.

Fault tests cover dropped responses before/after submission, reordered/duplicate notifications, provider outage, stale balance, reorganization, source success/destination failure, refund delay, exhausted gas and cancellation races. Perform intentional malicious payloads and failure injection in controlled environments, not against public users or production providers. Testnet/fork success cannot certify mainnet fills, solver capacity, protection or latency.

For each restriction, prove whether enforcement lives in the signer, contract, Bloom reservation ledger or venue. Attempt direct delegated signing that bypasses the UI/Bloom request path to check that signer-level constraints still hold. Do not describe application accounting as hardware-enforced. Fully revoked authority cannot be reused for an emergency exit; distinguish cancellation, pause, revocation and a separately authorized close request.

Any unauthorized signature/action, wrong recipient, duplicate spend or silent permission expansion fails the affected configuration immediately. Preserve evidence, halt its further funded activity, reconcile pending funds and require corrected implementation plus regression verification. A passed simulator does not authorize execution. Independent security review remains necessary before public delegated trading; this packet is not a substitute.

## Provider-specific checks

| Candidate | Decisive qualification check |
|---|---|
| Jupiter | Compare managed and custom net fills, inspect actual fee configuration and fee accounts, and test transaction decoding without altering managed payloads |
| 0x | Verify actual account billing, surplus terms, spender versus execution target, and net-after-fee limits |
| Uniswap | Normalize quote fees, validate current routers/permits and distinguish quote speed from execution speed |
| Relay | Qualify each settlement mode, destination commitment and refund path separately; no Bloom-sponsored advance is implied |
| LI.FI | Enforce permissions at every step and price update; attribute its underlying dependencies |
| Across | Verify exact direct route payload, settlement and recovery rather than inheriting aggregator qualification |
| Signers and external wallets | Revocation, ownership/recovery independence, nested-call validation, signature billing and live versus paper isolation |

Documentation checked today: [Jupiter integrator mechanics](https://developers.jup.ag/docs/swap/order-and-execute); [0x pricing and surplus](https://0x.org/pricing); [Uniswap API requirements and simulation limitations](https://developers.uniswap.org/docs/trading/swapping-api/faqs). Relay's published local verification covers supported protocol.v2 quotes, not deposit-address flows; treat those as distinct cases. [Relay input validation](https://docs.relay.link/references/api/api_core_concepts/input-validation). LI.FI's changed-rate hook must evaluate existing authority, not unconditionally approve a new rate. [LI.FI execution hooks](https://docs.li.fi/sdk/execute-routes).

Leverage remains a separate qualification annex: venue/account/regional eligibility, supported market and collateral, funding/borrow/liquidation economics, mark/oracle behavior, partial fills, reduce-only orders, cancellation, liquidation stress and withdrawal-disabled delegates. Test optional exchange accounts separately. No live leverage test is included in this spot/transfer pilot budget. Funded leverage needs its own loss budget and explicit collateral/position bounds; spot success cannot clear it.

## Reliability evidence and launch gates

Define attempted user intents, pre-execution denials, no-route cases, submitted actions, full/partial fills, on-chain reverts, duplicates, expiries, recovery and still-unknown outcomes separately. Publish both user-intent completion and submitted-action failure rates, by cause and route. Correct safety denials are not unauthorized execution failures, but remain visible in user experience/availability results. Refunds are not completed purchases. Do not hide provider or network failures, censor timed-out attempts as successes, or drop expensive recovery events.

For zero failures in n independent representative trials, the one-sided 95% binomial upper bound is 1 − 0.05^(1/n). At 240 zero-failure trials it is about 1.24%; at 2,995 it is below 0.1%. The latter is a mathematical planning illustration, not a guarantee or an adequate blanket test size for all networks. Derivation uses the exact binomial method described by [NIST](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm), with a one-sided 5% tail rather than a two-sided interval.

Correlated outages, repeated quiet-market trades and changing implementations weaken inference. Pre-register populations, workload weights, windows, endpoints and stopping rules; use fixed planned analysis or valid sequential methods rather than checking until a threshold passes. Failures require the full exact interval and remediation, not resetting the counter. For individual network/route claims, obtain sufficient evidence in those strata and account for multiple claims. Independent chain/provider failures must not disappear inside a pooled good average.

Before live qualification declare: (1) exact supported configuration; (2) all applicable permission and recovery cases passed with evidence; (3) lawful/account eligibility verified; (4) costs and fee accounting reconciled; (5) latency/failure results for that scope; (6) unresolved limitations and recovery support. The pilot can support a candidate ranking and a next-test budget. It cannot authorize public launch or settle the half-second and sub-0.1% claims.

## Proposed budget and funding limits

All amounts are new planning estimates in USD, not approved spend, provider quotes or money required now. Provider subscriptions, taxes, exchange costs and test minimums must fit the same approved envelope or return for revision. Do not purchase every candidate's paid plan to complete a comparison.

| Item | Proposed maximum | Basis |
|---|---:|---|
| B and C account-based quotes, RPC and simulation services | $100 | Combined provisional allowance; no assumption all candidates fit |
| D provider/RPC usage | $80 | Placeholder pending exact billing |
| D signing | $50 | Illustratively 500 billable signatures at $0.10; actual count may be higher |
| D gas, tips, account creation and recovery network fees | $120 | Allowance; Ethereum costs may make this inadequate |
| D swap/bridge charges, spreads and trading losses | $100 | Budget for realized costs, including losses on closing test positions |
| D contingency held for reconciliation and recovery | $100 | Reserved; never automatically used to enlarge exposure |
| Total proposed nonrecoverable spend and loss allowance | **$550** | $100 B/C plus $450 D |
| Separate test principal outstanding | **$500** | Potentially recoverable capital, still fully at risk |
| Maximum proposed combined cash allocation | **$1,050** | Expense allowance plus principal; not expected cost or guaranteed recovery |

Turnkey currently publishes $0.10 per signature on PAYG after 25 free, and a $99 Pro monthly minimum with $0.05 signatures; transaction management has separate pricing. Verify what is billed before selecting a tier. [Turnkey pricing](https://www.turnkey.com/pricing). 0x currently displays a Standard plan price of $1,000 and transaction fees; do not assume the $100 qualification allowance purchases it or that displayed billing cadence is settled. Seek available access/terms later, or leave that candidate blocked. [0x pricing](https://0x.org/pricing).

Proposed pilot limits: at most $25 principal per action, $100 outstanding with a single underlying provider/dependency, $150 aggregate in-flight, and $500 total test capital including assets waiting to be recycled. Mark to market and account conservatively for uncertain recovery. Record all losses once against the loss allowance and never top up a lost principal balance automatically; the initial principal may itself be unrecoverable. Thus $550 is not a guarantee that worst-case total loss cannot exceed it: the entire $1,050 allocation is potentially at risk. No leverage, provider-sponsored credit, borrowing, new liquidity positions or deliberate risky fresh-token purchases are implied. Higher notionals and adversarial token mechanics belong in unsigned quotes/simulation until separately authorized.

Reconcile costs and inventory after each canary batch. Before any action reserve its maximum permissible fees and recovery headroom; stop new exposure if remaining limits cannot cover it. A route whose minimum or gas exceeds the cap remains unrun. A stop must preserve visibility of in-flight transfers and permit only already-authorized recovery inside reserved budgets; escalate rather than silently increase them. At the end cancel remaining orders, revoke test delegates/allowances as appropriate, return recoverable assets and reconcile provider invoices with the ledger.

## Handoff and next product work

WORKING eventually receives this plan, the immutable approval record, coverage matrix, permission scenarios, evidence schema, budget and source hashes. Before running, it must replace placeholders with exact accounts, addresses, token/deployment versions, selected provider plans, test host, action counts, numerical user grants, loss limits and a reviewable run authorization. Secrets stay outside reports and source control. Test evidence should be private, with wallet identifiers minimized in shared summaries.

No recurring monitor or other-chat instruction has been created. The local pack is saved and checksummed, not claimed committed or remotely backed up. Qualification findings that conflict with an approved target return as concrete tradeoffs, not silent scope cuts. While test execution waits for authorized integration and access, the next useful planning review is exact AI mandate and realistic paper-trading acceptance: recover prior strategy/template approvals, then identify only missing consequential specifications.

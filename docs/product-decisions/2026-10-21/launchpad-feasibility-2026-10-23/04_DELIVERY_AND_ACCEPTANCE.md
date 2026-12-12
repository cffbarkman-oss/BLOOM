# Delivery sequence and acceptance evidence

23 October 2026. Proposed engineering plan. Nothing in this document authorizes implementation, accounts, spending or deployment.

## Dependencies and ownership

The full integrated launchpad milestone includes the approved creator experience, both liquidity paths, eight-network coverage, global supply, protected liquidity, fee/reward handling, failure recovery and required shared Bloom integrations. A component demo cannot satisfy that milestone.

Shared dependencies: account/profile identity; user-controlled wallets and recovery; authorization and agent mandates; common asset registry; evidence/status labels; trading execution interfaces; B/project community entry points; notifications; operational observability. Reuse them when available. If they do not exist, add their work explicitly to the master Bloom plan; the estimate below does not pretend to build all Bloom as a side effect.

Proposed responsibility labels are functions to assign, not people already appointed: one accountable Bloom integrator; EVM and Solana contract specialists; backend/accounting owner; web/mobile owner; independent security reviewer; operations owner; legal/commercial reviewer for applicable integrations. No parallel agent work or new team was started.

## Internal sequence

| Stage | Work and exit evidence | Dependency / authorization |
| --- | --- | --- |
| A. Architecture qualification | Pin compatible venue/transport candidates, inspect exact contracts/licenses/configuration, resolve source conflicts, produce authority map and fee-inclusive template model | Documentation/read-only analysis may continue; product/control choices before binding architecture |
| B. Local contract and accounting proof | Integer arithmetic, global supply, fee buckets, graduation, position controller and recovery fixtures | Separate authorization for implementation; no network deployment implied |
| C. Representative integration | Native Solana and EVM primary paths, direct pool, remote buy/sell/receive, wallet recovery and interruption handling | Test-environment/accounts authorization; match exact supported providers |
| D. Complete eight-network matrix | Extend each primary-host and remote path; model and test chain-specific differences and absence of testnet routes | No simulated network counted as real; any mainnet test separately authorized and funded |
| E. Full product integration | Desktop/mobile quick and full studio, warnings, communities, notifications, claims, boost accounting, operational visibility | Shared Bloom interfaces available; unresolved stock delivery boundary explicitly decided |
| F. Independent review and release qualification | Security findings resolved, economics approved, reproducible evidence, incident/recovery drill, provider/access checks and workload validation | Review budget and qualified reviewers; public release requires separate owner authorization |

Solana/Robinhood receive early attention for their depth target. HyperEVM primary venue, Robinhood/HyperEVM test-route limitations and Arc asset semantics are investigated in Stage A, not left until the final week. Stages are a dependency plan; stage completion is not permission to shrink the final scope.

## Effort estimate

These are analyst estimates based on this scope and its unresolved integrations, not a team commitment. One person-week means a focused week's work; concurrent work is not free effort.

| Workstream | Person-weeks | Major uncertainty |
| --- | ---: | --- |
| Exact architecture, contract compatibility and numerical model | 4–6 | Provider terms/configuration and policy compatibility |
| EVM/Solana contracts, adapters and protection logic | 12–22 | Reuse versus custom, bridge authority and migration design |
| Cross-chain routing, orchestration and recovery | 8–16 | Fresh tokens, pre-graduation calls, unsupported test environments |
| Fee/holder/charity/boost accounting and claims | 8–14 | Cross-chain history, corrections and external delivery |
| Desktop/mobile creation and integrated user journeys | 8–14 | Foundation components, visual studio and signing differences |
| Eight-network integration, adverse-case QA and remediation | 10–18 | Provider inconsistency, security findings and burst behavior |
| Operations, observability, runbooks and handoff | 4–8 | Ownership, resilience and practical recovery drills |
| **Total** | **54–98** | Does not include the whole Bloom platform |

At three effectively available engineers, the arithmetic lower-bound effort conversion is 18–33 weeks. Dependencies, reviews, provider delays and rework make a **rough 6–12 month planning envelope** more honest for this full scope, assuming shared foundations exist. It is not a release forecast. External securities integration, new foundational Bloom work, major contract rewrites or unresolved access constraints can extend it. Re-estimate after Stage A with concrete staffing and reusable components. AI tooling can help implementation; it cannot establish security acceptance or commercial access by generating code.

Independent audit lead time and remediation are not yet quoted. Identify reviewers and obtain scoped proposals before freezing a deployment date; do not book or pay them through this plan.

## Acceptance matrix

All rows currently **not executed for this pack**. Existing arithmetic illustrations are inputs, not passes for these integrated tests.

| ID | Requirement / test | Passing evidence |
| --- | --- | --- |
| LP-01 | Quick launch and full studio on desktop/mobile; optional AI | Recorded creator journey, explicit settings/costs/authorization, no forced AI or creator purchase |
| LP-02 | Automated admission | Valid speculative project proceeds with supported warnings; invalid template/signature/funding fails with precise reason; no routine human project queue |
| LP-03 | Eight primary hosts × two liquidity paths | Exact deployment and execution evidence for 16 configurations; test/mainnet/simulation labels; all agreed paths covered |
| LP-04 | Remote buy, receive and sell | 56 directed remote-to-primary combinations for eight hosts, with documented route composition; correct assets, min receipt, destination and stage receipts |
| LP-05 | Global supply and authorities | Reconciliation at every mint/lock/burn/unlock/vesting/migration step; replayed messages and unauthorized peers cannot duplicate units |
| LP-06 | Curve economics | Integer, fee-inclusive reference matches actual execution for buys/sells, threshold crossing and dust; virtual reserves never treated as redeemable cash |
| LP-07 | Graduation/direct pool | Net principal, price/depth and all deductions match disclosure; no double migration or trapped unintended leftovers; direct pool independently validated |
| LP-08 | Protected LP | Creator/operator cannot withdraw core; only permitted migration destinations/limits; fees and temporary boost positions separately controlled |
| LP-09 | Trading fee allocation | Gross/net debits, provider, creator, LP, support, rank cashback and referral reconcile; no duplicate terminal charge or unsupported collection assumption |
| LP-10 | Holder rewards | Reproducible weighted balances across chains; sell retains accrued claim; escrow/representation not double counted; external-wallet proof and duplicate-claim prevention |
| LP-11 | Reward delivery | Correct split changes, tiny carry-forward, zero eligible weight, conversion consent/caps, charity receipt and failed-delivery states; stock boundary expressly resolved |
| LP-12 | Boosting | Only funded support/authorized removable assets used; no dormant-core seizure; eligibility evidence and temporary-position accounting |
| LP-13 | Recovery | Worker restart, duplicate callback, expired quote, failed destination call, bridge delay, reorg and RPC disagreement reconcile assets before retry/refund |
| LP-14 | User control | Embedded/external signing, assisted recovery, export/exit where applicable, mandate revocation and no unintended authority from AI suggestions |
| LP-15 | Speed and load | Measured prepare/sign/submit/include/finalize/index/bridge stages, p50/p95/p99 and failure rates by network/size/load; no false universal instant claim |
| LP-16 | Cost and abuse | Usage budget, rate limits, idle-token indexing, spam creation, tiny reward claims and failed-retry amplification tested; affordable paths visible |
| LP-17 | Operational/access release | Named accountable operators, incident drill, independent findings dispositions, exact provider/region/asset eligibility, approved public claims and rollout plan |

For each test, preserve fixture/version, network/block references, provider config, inputs, expected result, actual result, timestamp, evidence location, reviewer and unresolved findings. Never use a mocked receipt as an on-chain receipt.

## Security review scope

Request separate coverage of financial invariants, Solana program authorities, EVM access/upgrades, cross-chain authentication/replay/rate limits, wallet/delegation controls, reward-entitlement correctness and frontend transaction substitution. Include economic attacks and keeper failure, not only common contract vulnerabilities. Inspect provider audit scope/version and outstanding findings; an upstream audit does not cover Bloom adapters or configuration.

Proposed release gate: no unresolved finding capable of unauthorized asset movement, inflation, double payout or unbounded principal loss; independent disposition of other material findings and explicit owner risk acceptance where appropriate. Exact rubric and reviewer appointment remain to approve with the security plan. High traffic, elapsed time or a successful single launch do not establish this gate.

## Timing of research and experiments

**Now:** exact provider/contract feasibility, source/version reconciliation, fee-inclusive math, authority map, data/history availability, license/terms research and handoff preservation. These constrain architecture and should not wait for release.

**After implementation authorization:** local prototypes, fixtures, adapter and wallet tests, representative performance/usage measurement. Use local/synthetic work where it answers the question; identify explicitly where it cannot reproduce a live network.

**Before real funds:** independent review, remediation, production provider/access qualification and owner-approved bounded mainnet checks. No automatic escalation from a free plan to a paid account.

**Broad model experiment:** still later, when representative intelligence and agent workflows exist. Add optional creation assistance, token summaries and transaction explanation to the evaluation cases; the financial execution engine itself should be deterministic and permission-checked. No model run or budget change here.

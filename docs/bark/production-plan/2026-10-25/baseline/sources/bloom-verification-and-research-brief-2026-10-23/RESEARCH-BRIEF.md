# Bloom focused research session

23 October 2026. Recommended session for Bloom - Prompts. Public research and planning artifacts only.

## Recommendation

Run one bounded evidence review combining intelligence coverage, execution latency/reliability and their cost dependencies. Prioritize Solana and Robinhood, while preserving Ethereum, Base, BNB Smart Chain, HyperEVM, Arc and Ink. This adds more value now than repeating the general product vision, selecting models from marketing claims or writing another generic competitor list.

Existing plans already cover data ownership, quality gates, execution candidates, permissions and future testing. The task is to close or precisely expose evidence gaps in those plans, not recreate them. A several-hour session is a reasonable work allocation for the full scope, not a guaranteed duration or a reason to keep researching after the deliverables are complete. Work can run without intermediate owner decisions: record blocked access or tradeoffs and continue independent public research.

GPT-6 Astra supports High reasoning and is described for demanding research and reasoning. That makes the requested configuration reasonable for conflicting evidence and cross-document reconciliation; it is not proof of superior outcomes on this exact task. Select it in the chat's model controls before starting if desired. This brief does not switch the current model. Ordinary Codex usage/credits apply; no external provider spend is authorized and no exact session cost is established. [Official model documentation](https://developers.openai.com/api/docs/models/gpt-6-astra), [model controls](https://learn.chatgpt.com/docs/models).

## Existing work to reuse

- [Consolidated readiness](../bloom-consolidated-readiness-2026-10-23/READINESS-REVIEW.md): grouped gaps and the planning-only hold; later approvals supersede stale pending statuses.
- [Intelligence sources](../bloom-intelligence-data-review-2026-10-23/REVIEW.md) and [acceptance](../bloom-intelligence-acceptance-2026-10-23/ACCEPTANCE-PROPOSAL.md): five areas, evidence, source rights and competitive task testing. Acceptance approval is recorded in [execution architecture](../bloom-execution-architecture-review-2026-10-23/REVIEW.md).
- [Provider comparison](../bloom-execution-provider-comparison-2026-10-23/REVIEW.md), [costs and permissions](../bloom-execution-costs-permissions-2026-10-23/REVIEW.md) and [qualification plan](../bloom-execution-qualification-2026-10-23/QUALIFICATION-PLAN.md): preserve shortlist and planned tests; provider-listed coverage is not qualification.
- [Social specification](../bloom-social-specification-2026-10-23/SOCIAL-SPECIFICATION.md) and [current privacy approval](APPROVAL.md): apply source rights, privacy and data lifecycle to future evaluation inputs.
- Existing model research/evaluation/preflight packs and their later extensions: keep the broad paid experiment at the already-approved integrated-workflow stage with remediation time before release.

## Priority work and concrete outputs

| Priority | Research | Required output and value |
|---|---|---|
| 1 | Exact intelligence coverage and rights | Field-to-source matrix across market, token, wallet, portfolio and social; named source, method, chain, venue/contract, history, freshness, rights, cost basis and gaps. Establish what advanced Solana/Robinhood depth depends on. |
| 2 | Speed and failure bottlenecks | Per-route timing model from user action through signing, submission, actual fill, spendable destination assets and settlement. Identify candidate improvements, costs and evidence needed; do not rename a quick UI acknowledgment as execution. |
| 3 | Missing historical evidence | Inventory data that cannot be reconstructed later, including arrival times, available quotes/depth and evolving social context. Prepare a minimal, costed collection proposal if necessary; do not start collection. |
| 4 | Intelligence and execution error cases | Extend existing case inventories with source-linked examples of misleading ownership/bundle/rug labels, wrong accounting, migration gaps, stale data, permission failures and cross-chain ambiguity. Draft expected evidence and pass/fail criteria, not code or claimed test results. |
| 5 | Economic and operational feasibility | Low/base/high workload scenarios, fixed and variable costs, common upstream dependencies, support and security obligations. Identify viable candidates and unknown quotes without selecting vendors or authorizing contracts. |

Rights must distinguish acquisition, commercial display, caching, derived analytics, AI processing, redistribution/export and deletion. An API subscription or public blockchain does not automatically settle every upstream content right. The aim is a practical candidate shortlist and questions ready for provider qualification, not a legal clearance.

Named venue and contract support matters more than chain logos. Verify new launches, pre-migration and post-migration states, mint/control changes, wallet reconstruction and cross-chain representations. Useful advanced intelligence needs more than an endpoint that returns balances. Keep free and paid outputs truthful and make unsupported evidence explicit.

## Fresh checks supporting this priority

Robinhood's current connection documentation lists mainnet infrastructure and archive access, but that alone cannot establish coverage of each launch venue or the five intelligence areas. An earlier internal note asserted a roughly 500ms backup feed delay; the exact timing was not corroborated in the page retrieved for this brief. Preserve that historical observation as unconfirmed until its source/version is recovered; do not use it as a current timing bound. [Connection documentation](https://docs.robinhood.com/chain/connecting/).

Relay's optional Fast Fill requires app collateral and makes the sponsoring app bear the loss if the origin deposit does not land. The comparison must separate this feature from other Relay paths and from other providers' funding models. App sponsorship is not already approved merely because speed is a goal. [Fast Fill](https://docs.relay.link/features/fast-fill).

Jito's documented transaction submission bypasses RPC preflight simulation. A latency proposal therefore needs an explicit validation and submission path and a cost/failure tradeoff, not a blanket assertion that a faster relay eliminates failures. [Jito submission](https://docs.jito.wtf/lowlatencytxnsend/).

These are provider/standards documentation observations, not Bloom benchmarks or a new provider ranking.

## Speed and reliability research contract

Preserve approximately half-second-or-better actual trading and fewer than one failure per thousand as owner targets. Do not promise universal finality within half a second. Separate same-chain swaps, cross-chain funding, destination fills, final settlement and later strategy actions. Compare mobile/desktop and normal/adverse conditions. Define both median and tail timing, clock provenance, user versus system delays, price impact, total fees and failures.

Examine precomputed routes, scoped session signing, colocated services, fresh state streams, protected submission, deterministic trigger evaluation, funds reservation and qualified liquidity access. These are hypotheses to compare, not approved implementations. LLM reasoning need not sit on the critical path of every numeric limit-order trigger. Test what user costs or permissions each optimization requires.

Compare the existing Jupiter, EVM, Relay/LI.FI/Across and protected-submission candidates; identify correlated underlying suppliers before calling two routes independent. An in-house bridge study must include capital, security, operations and recovery burdens, not just an apparent fee saving. Use lawful public documentation and interface observation; do not copy private code, bypass access or claim reverse engineering can reproduce undisclosed performance.

Reuse the existing statistical plan. A small successful pilot cannot substantiate the below-0.1% failure target. Any future confidence calculation depends on representative trials, dependence, failures and the route population. Public research can improve the test plan but cannot certify latency or reliability.

## What to do now and later

**Now:** public documentation/terms research, evidence reconciliation, delta coverage matrices, timing/dependency analysis, workload calculations, evaluation cases, a costed shortlist and owner-ready decisions.

**Before dependent live integration:** qualify source access/rights, obtain exact commercial terms, measure small representative samples and arrange any irrecoverable prospective data collection under explicit bounded access/spend approval. No automatic collector, account creation or vendor message follows from this brief.

**During authorized implementation:** measure prototypes, actual wallet permissions, router/signing/recovery behavior and privacy enforcement. Research alone cannot close these gates.

**After representative integrated workflows exist:** run the broad model/routing experiment on the approved corpus with privacy eligibility, realistic tools and time for fixes. Preserve the prior decision to defer it; neither launch-preparation urgency nor this session authorizes spending.

## Deliverables and completion

Save a concise executive review, evidence ledger with dated direct citations and exact claim limits, delta matrix against prior plans, route timing/dependency comparison, workload cost scenarios, an early-data proposal if justified, and a prioritized next-action register. Each action is approved direction, recovered wording, research qualification or a genuinely new owner decision.

For material claims record source/date, provider claim versus direct observation versus inference, supported scope, conflicting evidence, missing access and the next verification needed. Do not invent sample data, provider quotes or passed tests. Do not pad a case count with duplicate paraphrases or re-open settled product choices.

Finish when these outputs are reviewable or the remaining gaps require paid/private access, live measurements or an owner choice. Complete independent research despite individual blockers. Summarize which unknowns were resolved, which remain and the one most consequential next choice. Save files and integrity checks locally; do not imply Git or remote backup unless performed and authorized. Preserve AstraSol separation and existing sources.

The session excludes application code, scaffolding, installations, services, collectors, simulations/benchmarks, wallet signatures, accounts, transactions, paid API calls, vendor contacts, deployments, repository changes and cross-chat messaging. Document creation and arithmetic for research are allowed. No background schedule or perpetual monitoring is proposed.

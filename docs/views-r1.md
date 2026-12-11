# Release 1 read models

This is a **synthetic-only, read-only** API scaffold for [UI-SPEC §2–3](frontier/UI-SPEC.md)
(R1-01 through R1-10). It is not a browser/session or public publication
contract, legal approval, source qualification, financial authority, or UI.
Real-data collection and transport remain blocked on F14/Q05 and the
applicable S01–S19 decisions in the spec. Existing launchpad contracts
remain unchanged.

All view routes are GET, require a verified read key and an explicit
account-bound `launchpad:read` grant, require exactly one `mode` matching
the bound account, and reject read bodies and unrecognized query fields.
The host must opt in to synthetic scoped reads; there is no real-data
fallback. Record-supplied synthetic labels must be retained. The response
requires top-level `synthetic: true` and is private and no-store; no browser
credential storage, account/beneficiary selectors, public routes, events push, recovery, consent, or payout is
introduced. Scope includes account, mode and event partition. Existing
route-level budgets and shared errors apply. A host without the view
configuration responds with 501 `not_implemented` after authentication;
401/403 block private access. The API paths below are transport paths for
synthetic review, **not** browser navigation routes. Private receipt, case,
beneficiary and account IDs must not be put in navigation URLs.

## Common DTO contract and states

| Field / spec requirement | Source or unavailable |
| --- | --- |
| Screen identifier and mode | Stable screen ID from route, mode from authenticated account binding (never query override). |
| Synthetic/source/environment distinction | Only synthetic source records; `synthetic: true` is not provider qualification or an indication of real funds in any mode. Qualified environment/cluster not established by account mode. |
| State | Named display state, distinct from the data's recorded domain status; partial/missing sources and frontier gaps are not success. |
| Loading / refreshing | Fixture-only loading state, no placeholder prices, balances or safety facts. Same-scope refresh handling is a consumer responsibility. |
| Observed empty | Only expressly observed authorized empty collections; no inferred absence of other records, rights, risk, or liabilities. An empty singleton screen fixture represents no returned record plus unknown fields, not evidence of nonexistence. |
| Partial / unknown / unavailable | Evidence state and source coverage preserved; missing/unavailable fields have explicit status. Never fill missing with zero, false or safe. |
| Stale / source provenance | Original source and observation time retained; `freshness: "not-established"` unless a stale state is expressly shown. No freshness threshold or clock-derived approval. |
| Blocked / frontier-pending | Effects blocked independently of evidence/state. Frontier-shaped fields use `{ "status": "frontier-pending", "item": "Fnn" }`; no default fee, receipt amount, cost, claimable amount or execution. |
| Error / invalid response / not found | Sanitized transport error envelope and request reference on actual errors, not raw service reasons or private payload. Error-state fixture represents a consumer panel, not an actual successful report of a transport failure. |
| Offline / rate limits / access scope | Shared HTTP and host contracts, not newly inferred domain state. No offline mutations, implicit retries, private caches, or automatic scope restoration. No grant by evidence, action label or mode. |
| Policy / eligibility / disclosure | Unavailable unless a reviewed policy/record source exists; no eligibility inference from account mode, visibility, or read authorization. Required project regions (identity, warnings, authority, fees) remain identifiable even with missing data. A failed optional source panel retains independently authorized known panels. |
| Money / counters | No amount aggregation, rounding, reserve, cost, allocation, fee, claim, migration, or settlement calculations. Monetary gaps are explicit frontier-pending objects; any allowed exact recorded amount carries string base units, asset/chain identity and decimals, never a floating-point approximation. |
| Mutation waiting / outcome unknown / reconciliation | Only recorded evidence may describe a milestone; no disposition inference from absence, finality alone, support status or transport success. No mutations through views and no new effect IDs or authority. |

All fixtures are in [`docs/fixtures/r1/`](fixtures/r1/) and carry
`"synthetic": true`. Each screen has fixtures for loading, empty, partial,
stale, blocked, error and frontier-pending (70 screen-state fixtures), plus
one observed discovery fixture (71 files in all), named
`r1-NN.<state>.synthetic.json`. Observations do not authorize an effect.
The fixtures use the wire schema (not domain repository snapshots); timestamps are fixed
synthetic observations, not current provider times. Example screen states
do not by themselves qualify a backend as supporting the corresponding
operation. The stale quote/account shell fixtures do not assert a prior quote
or wallet observation whose time was never established. Empty singleton shell
fixtures do not fabricate a record to prove absence. Offline, auth,
rate-limit and transport error behaviors remain separate from a screen's
data DTO.

## R1-01 — Discovery

GET `/v1/views/r1/discovery`: existing discovery filters, explicit
`commitment=confirmed|finalized` required. Sort, group, program, chain,
limit and cursor follow the scoped discovery contract; never merge
commitment tracks.

| Spec field | Source or unavailable |
| --- | --- |
| Stable project ID; stage | Account-scoped projection `data.projects.evidence.value.items[].id` and `facts.stage`. Stage is an observation, not authorization. |
| Chain/token address; curve ID/program; pool address/program | `facts.tokenId`, `curveId`, `curveProgramId`, `poolId`, `poolProgramId`; each retains its own evidence instead of ticker or fabricated identity. |
| Migration time, last observed activity | `facts.migrationTime`, `facts.lastObservedActivity`; never inferred from list fetch time. |
| Group New / Near graduation / Graduated / Unknown | Domain row `interpretation.group`; no recomputation or implication of settlement. |
| Commitment; coverage; source and age | Separate track and existing row/outer evidence. Freshness threshold unavailable (S09). |
| Page, next cursor | Scoped discovery query page; no inferred total or exhaustive population. |
| Name/symbol/metadata, prices/volume, safety or LP protections | Unavailable: omitted by reviewed discovery contract; no N detail calls, legacy substitutes, or risk assertion. `pricesAndVolume` remains pending F1. |

## R1-02 — Studio draft and preview

GET `/v1/views/r1/studio/:projectId`. Existing draft read only.

| Spec field | Source or unavailable |
| --- | --- |
| Project ID; name, symbol, description; chain; template | Existing `readDraft` → `data.draft.evidence.value` and identity. These are stored requests, not observed minted identity or issued supply. |
| Path kind (curve/direct pool) | Stored draft configuration. Not current venue or route availability. |
| Supply requested, team allocations, vesting, ecosystem share | Stored configuration is not issued inventory or approved policy. Team schedule kind and supplied duration metadata retained; `supply.fixedSupply`, `supply.team.allocationBps` and `supply.ecosystemBps` pending (F1/F5). No inferred sold/remaining or unlock amounts. |
| Warnings, authority, fees, required disclosures | Unavailable/pending: full `ProjectConfiguration` disclosure and observed authority adapter not in reduced draft wire view (S04/S17); fee terms F3. Required regions must remain visible. |
| Creator-buy setting, LP control, final-fill, net pool target, actual backing, direct-pool liquidity requirement, reserves | Unavailable or frontier pending (F1/F2/F3/F7/F8); no arithmetic from requested amounts or planning settings. |
| Content, media, links, layout, template preview, draft validation/field constraints | Only stored allowlisted identity content from read service; richer editing, publication, media/links, layout and policy validation unavailable (S04/S13/S17). Recorded validation is not authorization. |
| Eligibility, policy versions/binding, edit/save/review controls | Unavailable or blocked pending F14 and qualified F3. No save/update/list-my-drafts/publish or reviewed field-error endpoint added. |

## R1-03 — Project detail and curve terminal

GET `/v1/views/r1/project/:projectId`. The required draft read establishes
the scoped view; a failing optional lifecycle source does not suppress the
draft/disclosure regions.

| Spec field | Source or unavailable |
| --- | --- |
| Stable identity, chain, name/symbol/description, path/template | Reduced `readDraft` evidence; stored identity claims, not canonical mint/pool identity proof. |
| Recorded lifecycle/stage, confirmation and finality | Existing `readLifecycle` → `data.lifecycle.evidence` observations; no derived stage from trades or elapsed time. |
| Token/curve/pool attachments, actual program; migration time | Unavailable where the project-specific read does not expose a reviewed binding. Discovery facts belong to a separate commitment-specific list (R1-01). |
| Warnings, authority and fees | Unavailable/pending; full disclosures, authority observation, policy and fees not established (F3/F9/F11/F14). |
| Chart, trade history and activity timeline; current price | Unavailable: no qualified project-bound chart/trade read or evidence window in scoped launchpad ports (S09/S15). Never use legacy chart to infer stage. |
| Evidence, holders, risk, creator statements | Unavailable absent reviewed project-bound evidence source; no safety or authenticity verdict. |
| Fixed/sold/team/remaining gross inventory, net pool token/quote, actual backing vs virtual pricing, progress numerator/denominator, terminal price | Frontier pending F1/F2/F7/F8. No balance or threshold calculation. |
| Lock, protection/controller, pause and venue availability | Unavailable/pending (F7/F11); no safety assertion from stored path or lifecycle. |
| Quote, spendable balances, trade intent / permissible actions | Frontier pending F3/F9 and eligibility F14. No trade, sign or route selection. |

## R1-04 — Immutable quote review

GET `/v1/views/r1/quote-review/:projectId`. Quote review remains pending
end to end. A stored reduced quote, even if available elsewhere, does not
supply a consent-grade snapshot; no quote or hash reconstruction.

| Spec field | Source or unavailable |
| --- | --- |
| Action, route identity/kind, denomination, payer/account/source, request binding, intent and requested quantity | Unavailable/pending F3: complete authoritative immutable review missing, no partial preview promoted to consent. |
| Expected and positive minimum net spendable receipt (per leg/recipient/asset), maximum gross debit (per payer/source/asset) | Frontier pending F3. |
| Waterfall (service, creator, restricted support, venue/LP, provider, gas, bridge, spread/impact, financing) | Each frontier pending F3; never zero, hidden or invented fee. |
| Actual, conditional/predicted, potential/capped expenses, fee bearer, recoverable reserve; creation gas/liquidity/minimum/graduation funding | Frontier pending F3/F4. No subtotal/total, anticipated or actual charge inferred. |
| Original/remaining aggregate retry cap, max attempts, expiry UTC/freshness, last-valid height, cancellation/recovery | Pending/unavailable: full F3 binding and F4 disposition absent. No client clock or retry authorization. |
| Quote reference/hash, terms/disclosure/policy revisions, risk wording/consent state | Pending/unavailable F3/F14. Unreviewed wording from spec is not approval; no consent/authorizing action. |

## R1-05 — Activity, receipt and reconciliation detail

GET `/v1/views/r1/activity/:projectId`. Receipt listing uses the scoped
receipt page, not a generic legacy order or wallet lookup. Receipt and
lifecycle panels fail independently; an unavailable optional source does not
erase another authorized observation.

| Spec field | Source or unavailable |
| --- | --- |
| Claim-receipt ID, kind, recorded time and synthetic flag; page/cursor | Account/beneficiary/project-filtered `listReceipts` → `data.receipts.evidence.value.items` through existing receipt wire view. IDs are scoped references, not a request to pay or sign. |
| Receipt amount, spent/unused reserve, quoted terms, actual per-source debit, incurred fees | Pending F3/F4/F5; no receipt totals or actual spend implied. |
| Request/authorization/submission/confirmation/finality/reconciliation references/time | Existing reduced lifecycle has limited state and confirmation/finality observations where supplied. Attempt-specific records and binding, consensus/reconciliation disposition unavailable (F4/F9/F10). |
| Transfer legs (source debit, in-transit, destination spendability), discharge, outstanding obligations, ownership and control | Frontier pending F4/F10; no proof inferred from a recorded receipt. |
| Event/incident/hold generations, source/destination, prior disposition, cancellation/no exposure, full attempt history, review actions | Unavailable pending reviewed private attempt/read contract (S17). No retry shortcut or effect release. |

## R1-06 — Lifecycle / graduation / migration

GET `/v1/views/r1/lifecycle/:projectId`.

| Spec field | Source or unavailable |
| --- | --- |
| Lifecycle state and step ID; actual stage; confirmation; finality | Existing scoped lifecycle `data.lifecycle.evidence.value.state`, `step.stepId`, `actualStage`, `confirmation`, `finality`; independent evidence, not mutual entailment. |
| Chain/path/supply; migration time and observed pool identity, planned vs actual successor | Reduced draft/discovery ports contain only scoped subset; no reviewed binding for remaining facts. Unavailable where omitted, no successor inference. |
| Curve state, actual/net/gross reserves, final-fill, graduation threshold/progress, terminal/initial price and parity witnesses | Frontier pending F1/F2/F7/F8; no curve maths or progress from stage. |
| LP locks, controlled/burned principal, pause and circuit breaker, ownership, action rights, tranches | Frontier pending F7/F8/F11 and S01/S17; no provider guarantee or approved timers. |
| Amounts spent, unused reserves; source debit/in transit/destination spendability and control | Frontier pending F4/F8/F10; no settlement or amount from lifecycle state. |
| Reconciliation, event history/time/expiry and actual readiness | Unavailable pending qualified F4/F8/F10 records and F14 authority. Future review/action labels are not executed transitions. |

## R1-07 — Claims and receipts

GET `/v1/views/r1/claims/:projectId`. Claimability and payout remain
pending end to end. Record presence, if returned, describes the
beneficiary/project-specific historical scope, never rights exhaustively.
Status facts and receipt pages are independent panels; a failed optional read
remains unavailable, not an empty entitlement.

| Spec field | Source or unavailable |
| --- | --- |
| Journal/receipt record IDs, kind, recorded time, record-level synthetic marker and paging | Existing `readClaimStatus` and `listReceipts` → `data.claimStatus` and `data.receipts` safe record-presence views, scoped by account, project and beneficiary. No fact means unknown; receipt-only authorized empty page is not zero due. |
| Claim amount and charge, exact per-asset funded entitlement and payout/receipt amount | Frontier pending F5/F10/F3. No total/net/split/carry/eligibility from record presence. |
| Fund classes, creator/team/share/holder policy, accrual periods, split direction, carry, native asset owed, threshold/batch, beneficiary instructions, conversion | Unavailable/pending F5/Q03; existing reduced status lacks qualified entitlement ledger and instruction view. No assumed planning policy. |
| Claim request and consumption state, receipt discharge, reconciliation and actual settlement | Unavailable/pending F4/F5/F10; no money authority or inferred delivery. |
| Eligibility, split/request/redeem buttons, review and independent exit | Pending/blocked F3/F5/F9/F14. No payout route, retroactive rights change or mode cross-aggregation. |

## R1-08 — Account / session

GET `/v1/views/r1/account`.

| Spec field | Source or unavailable |
| --- | --- |
| Bound mode and read binding | Existing verified bearer identity/account binding; `data.binding` and `grant`. Not wallet proof, session sign-in, or custody. No key, account ID, event ID, principal or beneficiary in the DTO. |
| Browser session/account list, mode change, grants beyond read access, principal/provider/capabilities, explicit environment/chain and identity visibility policy | Unavailable (F9, S02/S16); no legacy wallet lookup, address inference or default cluster. |
| Wallet proof and proof freshness, pending attempt references | Unavailable/pending F9/F4; no connected proof from a read credential. |
| Qualified per-asset balance, transaction approval, recovery/exit | Frontier pending F9; no wallet bridge, signing or recovery implemented. No forfeiture or recovery guarantee. |

## R1-09 — Announcements and chat

GET `/v1/views/r1/community/:projectId`. Separate from global social
or direct messaging, synthetic pull only.

| Spec field | Source or unavailable |
| --- | --- |
| Project identity, announcements/chat, post ID/kind, typed content and created time, author role | Existing local viewer/project-scoped community pull queries → `data.snapshot` when explicitly configured; link labels remain inert text (unapproved destinations not returned). Suppressed originals and private principals never exposed. |
| Origin, verification, statement and endorsement; X reference | Allowlisted recorded attribution only; identity verification unavailable pending Q04/Q09. No X API, remote preview or implied endorsement. Private author identity and unapproved link destinations omitted; synthetic X attribution may contain post ID and claimed handle as unverified data. |
| Active/reversed moderation, role/ground/time/reason, reversal; appeal pending/decided, outcome/reason/time | Only viewer-authorized moderation and appeal trail in `data.snapshot`; sensitive actor IDs and hidden originals omitted, scoped synthetic reasons only. No authority via recorded decision. |
| Feed cursor/paging, unread state, permissions, report/appeal composer, moderation controls, affected-user/author attribution | Feed contains bounded metadata-only events including visibility-change refresh markers; cursor transport, unread data, permissions and mutations unavailable (S18/Q04/Q06). No push or visibility-gap repair from invented content. |
| Reputation, verified performance, subscription, mute/block preferences | Not joined into feed; unavailable, privacy/scope review pending. No safety, payment authority or public preferences. |

## R1-10 — Support inbox

GET `/v1/views/r1/support`. Explicit synthetic account-scoped support
read when configured. No individual case URL selectors, case creation,
replies, notification transport, or payment approvals.

| Spec field | Source or unavailable |
| --- | --- |
| Case ID/category/status, summary, opened/updated time, financial impact, version; history entries ID/role/time/type | Existing synthetic support scoped read port → `data.snapshot.evidence.value.items` and `history`; allowlisted detached observations. Requester-only open-entry binding and all-history synthetic validation; no blanket inbox or staff view. No status inference by clock or payment. |
| Subject/reference links (quote, consent, receipt, reconciliation, claim, moderation, account, evidence), corrections, compensation, payment states and resolution | Scoped synthetic case/history metadata only; reference kinds with unavailable state (no resolved IDs), correction kinds, compensation record presence, payment record state, scoped resolution summary; private payload, actor IDs and unverified links omitted. Proposed/approved/executed records do not establish settled payment. |
| Compliance flag, SLA target and response clock, intended notifications | Explicit flag records and notification intent with delivery unknown. Response targets and transport unavailable; no guaranteed response, policy clearance or delivery inference. |
| Payment amount, actual compensation/receipt and settlement, outstanding obligations | Frontier pending F15/F4. Imported payment records do not implement approval/execution or prove reconciliation. |
| Case creation/reply/attachment, role-separated review or payment controls, reopen/appeal/recovery | Unavailable: scoped mutation, retention, secret intake, role separation and recovery transport need review (F9/F14/F15; S02/S05/S06/S18). No automatic retry or release of independent rights. |

## Qualification boundary

The views contain only scoped, allowlisted source facts and explicit
limitations; all real effects remain disabled. The [frontier
registry](frontier-todos.md) tracks F-item stubs and TODO tests. The
[OpenAPI document](openapi.json) is the wire contract. Existing
[launchpad](api-launchpad.md), [projection](projection.md),
[community](community.md), [support](support.md), [evidence](evidence.md)
and [ledger](ledger.md) contracts are the source of domain semantics.
F12 UI, F13 independent security review, F14 counsel/owner scope approval,
source qualification, finality and money-path implementation, and G9
release approval remain separate and open.

## Web preview

In the test profile the 10 release-one routes supply the Night Orchard screens.
The preview forwards only loopback GET reads and checks the synthetic flag,
scenario, request identity, execution profile and payload digest before the
generated client validates the response. Select a discovery row to bind
project-scoped views. The host supplies its synthetic paper workspace for
studio, quote review and activity. A failed read withholds the record.
Creation, trade, claim and recovery inspections grant no spending authority.

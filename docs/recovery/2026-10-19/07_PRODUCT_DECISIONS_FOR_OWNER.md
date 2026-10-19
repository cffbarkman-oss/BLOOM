# BLOOM PRODUCT DECISIONS FOR OWNER

19 October 2026. A consolidated decision register for Charles. No answers are required to finish this documentation assignment. Recommendations/defaults below are proposals, not approvals; a delegated default does not override the current no-spend/no-deploy/no-feature authority limits. Source IDs refer to the [historical source index](09_HISTORICAL_SOURCE_INDEX.md).

## Decisions that do not need to be asked again

AstraSol has absolute priority. Repositories, services, databases and agent workflows remain isolated. No duplicate AstraSol intelligence engines. Start with Solana token intelligence; launchpad is late. The long-term audience is everyone in memecoins, with progressive disclosure. Product quality should be exceptional and playful. Token summaries and warnings stay visible; evidence opens by click/tap. Preserve approved token section order, plain ungraded placeholder, five prototype risk flags and honest missing-data semantics. Premium page-aware Assistant and eventual paid automation are intended capabilities, not priced implementations. The existing free token AI summary is not silently paywalled. The Assistant never executes, signs or activates automation. No source/engine is presumed ready. Current work authorizes documentation only.

These are established directions (H01–H26 in Document 2). The owner need not reapprove them. This register asks about implementation consequences still unresolved.

## P0 — Foundational decisions before the first implementation plan

### D01 — Define the first genuinely useful live product

**Decision:** Which live information must the initial Solana token experience reliably answer? **Why:** This fixes scope, source validation and what “MVP” means. **Options:** identity/market only with explicit gaps; identity + useful market + named supported risk observations; or require a broader wallet/developer/AI launch set. **Recommendation:** the second, with evidence drill-down and honest unavailable deep sections, conditional on actual validated sources. **Trade-offs:** smaller breadth but a useful trust-centered job; broader launch promises increase dependency delay. **Previous position:** token nucleus and market/risk-first sequence confirmed; exact live scope explicitly U in R05. **Urgency:** before live integration or app acceptance specification. **Delegated default:** draft that limited field/coverage matrix; do not integrate or claim launch readiness yet.

### D02 — Define launch readiness and AstraSol dependency

**Decision:** What relevant AstraSol capabilities and Bloom integration/operations must be proven before public launch? **Why:** “After AstraSol is ready” is approved direction but not measurable acceptance. **Options:** wait for an undefined whole-system completion; require a named validated subset plus Bloom gates; require all long-term engines. **Recommendation:** a named validated relevant subset, preserving the already approved launch-after-readiness intent. **Trade-offs:** clarity without implying every future capability is ready; owner must choose what “relevant” includes. **Previous:** C02b/R04 §5.1, readiness criteria explicitly missing. **Urgency:** before any public commitment and before deciding D01 is launchable. **Default:** no public launch until named source and Bloom gates pass; prototypes remain review artifacts.

### D03 — Choose the authorized initial data path and rights

**Decision:** Which validated provider/shared output supplies each D01 field, and what storage/display/export rights apply? **Why:** Technical availability is insufficient without correctness and licensing. **Options:** consume an approved stable Astra Intelligence interface; approve a tightly scoped non-duplicative provider adapter through the agreed domain owner; stay mock/unavailable. **Recommendation:** first route where ready, second only with explicit ownership/source authorization. **Trade-offs:** dependency delay versus extra provider and duplication risk. **Previous:** no specific live provider/source/timing approved (R05). **Urgency:** before any live integration. **Default:** mock/unavailable until a source matrix names owner, rights, validation, limits and failure states. No independent market/risk engine.

### D04 — Assign shared-interface governance and capacity

**Decision:** Who approves the shared contract, validates versions, allocates quotas and handles failures? **Why:** Bloom must not impose changes/load on AstraSol. **Options:** AstraSol-owned published output contract; jointly negotiated capability contract under CONTROL; future independently owned layer. **Recommendation:** negotiate one stable read-only capability at a time, with the capability owner authoritative over source semantics and CONTROL over priority/integration. **Trade-offs:** slower than direct database access, but preserves isolation and traceability. **Previous:** shared-contract ownership explicitly U; second-consumer/stability rule already settled. **Urgency:** before consuming any shared output. **Default:** no shared credentials/DB/queue; versioned consumer contract and hard quota first.

### D05 — Choose the first application implementation shape

**Decision:** Select a minimal web/server/persistence approach for the approved slice. **Why:** There is no application framework to continue. **Options:** a single full-stack TypeScript web app; separate frontend/small API; more specialized services. **Recommendation:** one modular application with a bounded worker when needed; candidate React/TypeScript and relational product storage, subject to actual hosting/streaming needs. **Trade-offs:** simple operations and shared types versus fewer independent scaling boundaries. **Previous:** no stack/package manager/runtime selected beyond static Python checks. **Urgency:** before scaffolding, which requires a separate task. **Default:** write a small architecture decision record comparing the first two; install nothing until approved.

### D06 — Set an implementation/data experiment budget

**Decision:** What later monthly/source/query/spend ceilings and stop behavior are acceptable? **Why:** Data/social/AI usage and free traffic can dominate economics. **Options:** zero spend with mock/free licensed limits; fixed capped experiment budget; growth budget tied to usage/revenue. **Recommendation:** keep zero spend for planning; choose a small capped experiment only after D01–D03. **Trade-offs:** constrained coverage versus uncontrolled cost; shared capacity also has opportunity cost. **Previous:** explicit no spending now; no future budget recovered. **Urgency:** before paid procurement, not for this package. **Default:** $0 authorized incremental purchasing; no auto-upgrade/top-up and no borrowed AstraSol allocation.

### D07 — Select a validation cohort and success test

**Decision:** Who validates the initial job, and what would prove it useful? **Why:** “Everyone” is a valid ultimate audience but too broad for one first usability/value study. **Options:** casual newcomers; recurring Solana token researchers/active traders; institutional/quant buyers. **Recommendation:** recurring researchers/traders, with some novice comprehension testing. **Trade-offs:** measurable repeated job versus later broader recruitment; no permanent exclusion of beginners. **Previous:** broad audience and high quality already confirmed; no launch cohort selected. **Urgency:** before freezing acceptance/monetization claims. **Default:** design a small consented research study around time to supported understanding, uncertainty recognition and return use; no outreach sent by this assignment.

## P1 — Decisions before the relevant feature/stage

### D08 — Final visual identity and design system

**Decision:** Approve/refine the existing petal/wordmark, dark violet/teal direction, type, icons and motion. **Why:** Current artifacts are proposals, not final brand assets. **Options:** refine current concept; develop a distinct alternative; defer full brand with a constrained temporary system. **Recommendation:** compare/refine current concept against legibility and professional/playful intent. **Trade-offs:** reuse useful work versus avoiding premature lock-in. **Previous:** exceptional quality/fun/colorful approved; final visuals unapproved. **Urgency:** before production UI standardization. **Default:** retain artifacts, label direction provisional, review current Assistant and token states together.

### D09 — Product navigation and advanced density

**Decision:** Approve the terminal's primary destinations and how advanced workspaces coexist with the default overview. **Why:** Many modules can create navigation clutter. **Options:** entity/research-led navigation; tool-by-tool menu; separate beginner/pro apps. **Recommendation:** connected entity/research navigation with progressive density. **Trade-offs:** requires coherent context handling but avoids fragmented tools. **Previous:** token order/disclosure settled; full navigation not decided. **Urgency:** before screens beyond token nucleus. **Default:** prototype the proposed Markets/Explore/Intelligence/Research/My workspace structure without adding real routes yet.

### D10 — What the intended coin grade measures

**Decision:** Define the purpose and validation of a future 1–100 assessment. **Why:** A number creates expectations the data may not support. **Options:** keep no grade; research-completeness rubric; a clearly defined token-characteristic assessment; other owner-defined objective. **Recommendation:** retain placeholder while evaluating whether a grade improves comprehension; independent risk flags remain. **Trade-offs:** less apparent simplicity but avoids false precision/safety inference. **Previous:** grade ambition confirmed, formula/purpose U; aggregate safety score forbidden. **Urgency:** before any displayed score or AI grade. **Default:** exact “Not rated — methodology pending”; no invented numbers or profit predictions.

### D11 — Source-match applicability and method

**Decision:** Whether this check is meaningful for supported Solana token/program types, and which registry/build/proof qualifies. **Why:** A reproducible program build is not token safety or creator trust. **Options:** keep unavailable; define a narrowly applicable reproducibility check; replace with another explicitly reviewed program fact. **Recommendation:** determine applicability and source evidence before field semantics. **Trade-offs:** more precise but less universal. **Previous:** exact definition-pending placeholder approved; method U. **Urgency:** before presenting any match result. **Default:** “Unavailable — definition pending,” never confirmed/not-confirmed/clean.

### D12 — Developer-history engine ownership

**Decision:** Which owner designs/validates the underlying developer capability? **Why:** Bloom owns the profile UX, not automatically the engine. **Options:** dedicated shared capability; component under existing risk/identity owner; explicitly approved Bloom-owned new engine if genuinely non-overlapping. **Recommendation:** resolve with capability owners under CONTROL, based on actual second-consumer need. **Trade-offs:** coordination cost versus duplicate attribution/history. **Previous:** immature/shared-candidate framing, ownership U. **Urgency:** before engine implementation, not before UI specification. **Default:** consumer spec and mocks only; no engine in Bloom.

### D13 — Developer attribution and outcome definitions

**Decision:** Which roles/links count, how confidence is evaluated, and whether outcomes/activity classifications are displayed. **Why:** Address connection and clean history are different claims. **Options:** directly observed role facts only; additionally validated attributed links; later outcome rubric. **Recommendation:** facts first, attributed links with evidence and correction path later. **Trade-offs:** lower coverage versus fewer unsupported allegations. **Previous:** factual last observed activity approved; no ≥30d or abandoned rule. **Urgency:** before real developer output. **Default:** type/time/coverage and attribution confidence separately; no outcome score or inactivity inference.

### D14 — Bundle/insider engine ownership and claim standard

**Decision:** Assign engine ownership and define what bundle/coordination/insider labels can assert. **Why:** Timing/common funding can falsely imply shared control. **Options:** facet of existing risk/wallet capability; new shared engine; standalone only with explicit non-overlap authorization. **Recommendation:** evidence-first typed relationships and independent validation before strong labels. **Trade-offs:** fewer dramatic detections versus credible false-positive control. **Previous:** broad capability approved; ownership/method U. **Urgency:** before detector code or real reputational claims. **Default:** mock/unavailable; distinguish direct bundle record, coordination hypothesis and insider allegation.

### D15 — Packaging, quotas and exact prices

**Decision:** What is free/paid beyond already recorded boundaries, and what usage/price is offered? **Why:** Unit cost and competitive value vary sharply. **Options:** free plus research subscription; professional/team tiers; usage/API plans; future transaction model. **Recommendation:** subscription-led research with capped costly usage; test price rather than declare it. **Trade-offs:** predictable revenue versus free-user cost and expectation management. **Previous:** premium Assistant/paid automation intended; full business model promised but not recovered; free summary preserved. **Urgency:** before entitlement/billing implementation or offer. **Default:** no price/trial/plan promise; use Document 6 scenarios for review only.

### D16 — AI service ownership, quality and cost

**Decision:** Which approved shared capability/model path supplies research, what it may do and what limits apply? **Why:** Chat UI is not reliable research infrastructure. **Options:** shared reasoning interface when validated; separately authorized non-duplicative arrangement; postpone live AI. **Recommendation:** reuse validated shared output, evidence and abstention gates before feature breadth. **Trade-offs:** dependency/latency versus duplicate cost and hallucination exposure. **Previous:** AI domain AstraSol-owned; Assistant read-only boundary settled. **Urgency:** before model/retrieval integration. **Default:** synthetic illustration or unavailable, no model tools with execution/activation authority.

### D17 — Historical-comparison method and dataset

**Decision:** What “started like this” means and what data qualifies. **Why:** Similarity without point-in-time criteria is hindsight storytelling. **Options:** user-defined filters; transparent preset windows/features; later validated similarity model. **Recommendation:** editable transparent criteria first. **Trade-offs:** less magical interface versus reproducible comparison. **Previous:** comparison intent, disclose criteria/coverage, return fewer matches approved; exact method U. **Urgency:** before live comparables. **Default:** state period/features/tolerances/source; include failed assets where covered; no padded ten-result list or forecast.

### D18 — Account identity and wallet connectivity

**Decision:** Choose login/recovery and whether wallet-based identity is ever necessary. **Why:** Accounts enable private saved research; connecting wallets adds security/friction. **Options:** conventional/passkey identity provider; optional wallet login; mandatory wallet login. **Recommendation:** maintained identity provider with public-address research requiring no wallet connection. **Trade-offs:** easier broad access versus later additional identity modes. **Previous:** accounts contemplated; no method approved; no signing authorized now. **Urgency:** before personalization. **Default:** anonymous read-only research where licensed; no real wallet connection or ownership assertion from imported address.

### D19 — Privacy, retention and collaboration ownership

**Decision:** Set retention/deletion, private address labels, AI history and team-sharing policies. **Why:** Account-linked public addresses/private research can be sensitive. **Options:** minimal retention; user-controlled history; team-governed retention with explicit roles. **Recommendation:** minimize by default, explicit private history controls and rights-aware deletion. **Trade-offs:** fewer retained research conveniences versus privacy/source obligations. **Previous:** isolation/private information concerns exist; no full policy recovered. **Urgency:** before storing real user research. **Default:** private by default, no cross-tenant AI retrieval, no unapproved public sharing.

### D20 — Alert triggers, channels and operational promises

**Decision:** Choose initial trigger types, stale behavior, channels, consent and delivery expectations. **Why:** Noisy/late alerts erode trust and can cost money. **Options:** in-app only; later email/push; third-party messaging integrations. **Recommendation:** small reliable in-app set first, external channels explicitly opt-in. **Trade-offs:** lower reach versus lower complexity/spam. **Previous:** alerts intended; no provider/channel/SLA approved. **Urgency:** before alert evaluation/delivery work. **Default:** explicit field/method/version, source-quality gate, dedup/cooldown and trigger evidence; send nothing during this assignment.

### D21 — Portfolio ledger, cost basis and exports

**Decision:** Define supported event types/history, accounting ownership, cost method and export promises. **Why:** Missing transfers/history can fabricate profit. **Options:** holdings only; full read-only ledger with explicit gaps; tax-oriented product later. **Recommendation:** holdings/coverage first, then verified ledger and cost-basis estimates. **Trade-offs:** staged value versus delayed complete P&L. **Previous:** portfolio intent; methods not specified. **Urgency:** before numerical performance claims. **Default:** unknown cost stays unknown; public-address imports only; exports disclose assumptions, no tax certification.

### D22 — Freshness, coverage and evidence acceptance thresholds

**Decision:** Set per-field freshness and validated source-quality/display criteria from observed behavior. **Why:** One stale threshold cannot fit prices, identities and history equally. **Options:** uniform default; field-specific measured budgets; provider-tier policies. **Recommendation:** field-specific limits and explicit source lag/corrections. **Trade-offs:** configuration effort versus truthful timing. **Previous:** thresholds were illustrative, not approved (R06). **Urgency:** before live output/alerts or public speed claims. **Default:** no sub-second promise; render age, reason and quality honestly; preserve N/5 prototype semantics.

### D23 — Roadmap scope and resourcing gates

**Decision:** Adopt/refine the proposed phase order and what gets scheduled in actual spare capacity. **Why:** Existing stage numbers were suggestions and AstraSol priority limits throughput. **Options:** current Phase 0–7 proposal; older Bloom numbering; smaller milestones. **Recommendation:** use acceptance-based phases with a mapping to historical names. **Trade-offs:** more gates, fewer unsupported date promises. **Previous:** original stage granularity U; no completion dates approved. **Urgency:** before task dispatch beyond documentation. **Default:** preserve checkpoints, one bounded task with fresh CONTROL priority; estimates only in focused engineering effort.

### D24 — Operating entity, markets and regulated-service boundaries

**Decision:** Identify target jurisdictions/service model and required professional review. **Why:** Execution, automation, token offerings, advice and data processing have different obligations. **Options:** research-first public product; research plus non-custodial execution; additional automation/launch services later. **Recommendation:** research-first scope, then assess each defined service separately. **Trade-offs:** slower action-feature expansion versus clearer obligations/support. **Previous:** no custody/trading/launch operation authorized now; entity/markets not recovered. **Urgency:** before public launch/legal commitments and before action services. **Default:** no assumptions of exemption, no transactions or customer funds.

### D25 — Chart library, data license and workspace scope

**Decision:** Select charting capability and permitted public/private/paid use. **Why:** Embedding rights and market-data rights differ from consumer subscriptions. **Options:** lightweight library plus selected tools; licensed advanced charting; develop specialist tools later. **Recommendation:** choose the smallest licensed option meeting initial jobs; advanced workspace later. **Trade-offs:** initial feature limits versus cost/maintenance. **Previous:** professional charts desired for design, library U. **Urgency:** before embedding. **Default:** no copied proprietary chart component; prove OHLCV/overlay semantics before adding many chart types.

### D26 — Future manual execution service model

**Decision:** Whether/when to enable execution and its wallet, route, approval, fee and support model. **Why:** It materially changes security/service responsibility. **Options:** research only indefinitely; separate non-custodial manual execution; other custody/delegation model under separate review. **Recommendation:** defer until research value and source reliability are proven; later prefer explicit wallet approval if appropriate. **Trade-offs:** no transaction revenue yet, less exposure/complexity. **Previous:** future trading intent, no live implementation authority. **Urgency:** before execution design becomes code. **Default:** no wallet connection, signing, custody or transaction calls; Assistant remains excluded permanently.

### D27 — Future paid automation access model

**Decision:** Define how a validated AstraSol service could be offered through Bloom without exposing internal operation. **Why:** Intelligence reuse does not authorize trading-service access. **Options:** defer indefinitely; isolated service/access offering; another separately assessed model. **Recommendation:** separate product/security/commercial proposal after AstraSol readiness. **Trade-offs:** delay versus responsible operation/support. **Previous:** intended future paid capability confirmed; packaging/custody/permissions/timing U. **Urgency:** before any automation access work. **Default:** no service connection/activation path, especially through conversation.

## P2 — Decisions that can safely wait

### D28 — Multi-chain expansion order

**Decision:** Which chain, if any, follows Solana. **Why:** Coverage multiplies semantics and costs. **Options:** remain Solana-focused; add one demand-led chain; broad simultaneous coverage. **Recommendation:** one at a time after retention/demand evidence. **Trade-offs:** slower breadth, higher quality. **Previous:** Solana first confirmed; current brief asks broad evaluation, no chain chosen. **Urgency:** after professional core proves value. **Default:** chain-aware contracts now, no new ingestion/chain implementation.

### D29 — Derivatives and options depth

**Decision:** Whether funding/OI/perpetuals/options belong in the first broader expansion. **Why:** Specialist licensing/users may differ from memecoin research. **Options:** contextual perp data; dedicated derivatives workspace; full options toolkit. **Recommendation:** selective perp context if demanded; defer options. **Trade-offs:** limits institutional breadth while avoiding expensive low-use features. **Previous:** current candidate list only. **Urgency:** later segment validation. **Default:** research candidate, no execution or provider purchase.

### D30 — Protocol, governance, flow and macro breadth

**Decision:** Choose which non-memecoin context materially improves research. **Why:** A comprehensive terminal can become incoherent. **Options:** tokenomics/flows first; full protocol fundamentals; broad macro/governance suites. **Recommendation:** selected unlock/flow/context modules tied to actual entity research. **Trade-offs:** less breadth, clearer recurring value. **Previous:** candidates from current brief, no selection. **Urgency:** broader-assets phase. **Default:** retain in vision, prioritize only with demand and rights.

### D31 — Marketplace meaning and neutrality

**Decision:** What Bloom would sell or facilitate. **Why:** Research products, software integrations and token dealing are different businesses. **Options:** curated research/tools; open creator marketplace; financial/token marketplace. **Recommendation:** curated research/integrations only if core users demand them. **Trade-offs:** moderation work versus ecosystem revenue. **Previous:** marketplace intent broad, model U since C01. **Urgency:** before marketplace implementation. **Default:** no seller/payment/funds infrastructure, no paid influence on intelligence labels/ranking.

### D32 — Launch research versus launch operation

**Decision:** Whether Bloom merely studies launches or operates launch infrastructure. **Why:** Operation adds program/funds/security and research conflicts. **Options:** research/monitoring only; vetted partner integrations; operate a launchpad. **Recommendation:** research first; operation requires a separate business case. **Trade-offs:** less transaction capture, stronger focus/neutrality. **Previous:** late-stage vision includes launchpad; operation not mandatory. **Urgency:** last-stage go/no-go. **Default:** no token creation, offering, deployment or funds.

### D33 — Team and institutional packaging

**Decision:** Role model, shared-research features, support and contractual commitments. **Why:** Professional expectations exceed a retail dashboard. **Options:** individual-only; small research teams; enterprise procurement. **Recommendation:** small teams after individual retention. **Trade-offs:** support/security cost versus higher value. **Previous:** current expansion candidate only. **Urgency:** team demand stage. **Default:** design tenancy boundaries now; do not promise SLA/compliance certification.

### D34 — API/data export product

**Decision:** Which data/derived research can be redistributed and priced. **Why:** Display rights do not establish export/resale rights. **Options:** limited licensed reports; private team API; public API subscription. **Recommendation:** start with rights-cleared reproducible exports, API later. **Trade-offs:** constrained programmability versus legal/cost clarity. **Previous:** current candidate; internal contract strategy is not commercial API approval. **Urgency:** before export/API offers. **Default:** no raw redistribution, explicit scope/version/quota and retention rights first.

### D35 — Public roadmap artwork and commitments

**Decision:** Choose original artwork direction once the referenced feel is available and define public commitments. **Why:** Marketing should not invent dates or imitate another brand's work. **Options:** original illustrated map; simpler milestone narrative; defer publication. **Recommendation:** original illustration after scope/brand selection, with gates rather than dates. **Trade-offs:** less speculative excitement, more credible promises. **Previous:** DeGods reference intent confirmed, actual reference missing. **Urgency:** marketing stage. **Default:** retain placeholder; no guessed recreation or public publication.

## Suggested owner review order

Read [Executive Overview](10_EXECUTIVE_OVERVIEW.md), then the full [Product Vision](03_COMPLETE_PRODUCT_VISION.md) and [UX Blueprint](04_COMPLETE_SCREEN_AND_UX_BLUEPRINT.md). Mark capabilities to retain, change, defer or reject. Resolve D01–D07 before commissioning implementation; handle P1 entries only when their stage is being prepared. D08–D35 are not a demand for 28 immediate answers. Delegating routine implementation detail later does not waive material product, budget, source, sharing, trading or launch approvals.

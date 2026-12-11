# BLOOM COMPLETE SCREEN AND UX BLUEPRINT

**Owner revision — 2026-10-19, after the recovery snapshot:** [current owner direction](../../OWNER_DIRECTION_2026-10-19.md) governs the explicit changes below. The original version remains at `0bb590d` (PR #5); reports 01/02/09 and visual/reviewer artifacts are historical and unchanged. Community capability intent is confirmed; detailed layouts/actions remain proposals. Option B considers account/social foundations early. AI access is unresolved, including all formerly premium/free states below. Recommendations remain proposals; no implementation is authorized.

19 October 2026. Written future-product designs for review. Only the existing token-page specification/static artifacts and their recorded structural approvals are historical work. Additional layouts, labels and detailed behaviors are proposals; the owner has now confirmed community capability intent and Option B, not those interface details or implementation. See [historical register](02_HISTORICAL_DECISION_REGISTER.md), [vision](03_COMPLETE_PRODUCT_VISION.md) and [architecture](05_TECHNICAL_ARCHITECTURE.md).

## Common shell and behavior

Desktop has a compact top bar for global token/wallet search, explicit chain selection, recent entities, saved workspace, source-status summary and Ask Bloom. A proposed left rail groups Markets, Explore, Intelligence, Research, Community and My workspace. Community is core intent; navigation/layout remains unapproved. Future Trade/Ecosystem destinations appear only when approved and available. A context strip identifies current entity, time range and live versus historical mode. Deep links retain chain/address and relevant scope; back navigation restores table filters/scroll position.

The default token reading order is historically approved: identity, separate assessment, Market + Risk, Wallet, Developer History, Bundle/Insider, Social, AI Research. Proposed advanced layouts must not make the default token warnings disappear. Summaries remain visible; evidence detail opens by click/tap, with keyboard semantics when implemented. Hover previews can supplement. A right evidence drawer shows the source, event/observation/fetch times, scope, coverage, method, confidence and underlying record. An AI citation opens the exact evidence item rather than an unrelated source homepage.

On mobile, search and context stay accessible; long analytical canvases become focused full-screen views with clear back links. Charts and wide tables can have deliberate horizontal controls inside their own labeled region; the entire app should not require horizontal scrolling. Essential warnings remain next to the affected value. A bottom or overflow navigation keeps the primary research journey reachable. Reflow, text zoom, keyboard, screen-reader names, focus order, reduced motion, long addresses and large numbers require implementation tests; current PNGs prove none of these behaviors.

All screens inherit the following state rules. The entire page need not wait for its slowest section.

| State | Rendered behavior | User action / distinction |
|---|---|---|
| Empty/not requested | Explain the next useful action; no fake metrics | Enter an address, choose a list or select a period. |
| Pending/loading | Skeleton or labeled calculation progress for that section; no invented value | Cancel expensive work or continue reading resolved sections. Timeouts become explicit failures. |
| Available/live | Value, unit, time/scope and source; derived claims labeled | Inspect evidence; no blanket “safe” decoration. |
| Partial | Keep supported fields; show specific exclusions and denominator | Open coverage detail or adjust scope. |
| Unavailable | “Unavailable — reason,” no source/method/coverage capable of answering | Learn what is missing. Do not suggest retry if no capability exists. |
| Unknown | A check ran but cannot resolve the fact; explain ambiguity | Inspect evidence and alternative explanations. Never convert null into false. |
| Stale | Last valid value and age, stale styling and scope; no implied current result | Retry if useful or inspect historical view. Dependent alerts/quotes follow explicit stale rules. |
| Error | Specific failed operation with bounded retry; keep unaffected sections | Retry only failed work. Provider failure is not “token not found.” |
| Unsupported/not applicable | Explain chain/program/pool/metric incompatibility | Choose a supported scope. This is a proposed reason category, not a silent v0.3 schema change. |
| Synthetic/mock | Persistent disclosure plus local mock provenance | Review design only; no trading or live-data inference. |
| Restricted | Explain account entitlement/source-right restriction | Sign in or inspect plan information if appropriate. Essential warnings/known coverage limits stay visible. |

Final colors/type/layout await owner approval. These states require readable words and icons, not color alone. An inferred risk label is distinct from an observation; private user annotations are distinct from provider claims.

## 1. Main dashboard / home

**Purpose and users:** orient a beginner and give a returning trader/researcher a starting point. Anonymous users see search, a limited supported-market overview and explanatory entry points. Signed-in users can restore their saved workspace without requiring a wallet connection.

**Layout and navigation:** top search, compact market/coverage strip, a main activity column, watchlist/alert column and recent research row. A time-range/universe control governs market modules. Cards open Explorer, Token or Research with their filters preserved. An “all cryptocurrency” label is unavailable until actual coverage supports it.

**Panels/charts/tables:** market breadth/activity chart, top movements with liquidity/age, new launches and relevant saved-token changes. Each tile identifies its universe/time/source. A prominent pending/stale source indicator prevents an apparently current dashboard during an outage.

**Filters/actions/interactions:** chain, universe, time window and saved-list selection; add/remove/reorder panels, open a token, start a query or save the workspace. Dragging has an accessible alternative. A novice can open “what this means” without leaving the research flow.

**AI and alerts:** summaries require current supporting evidence; Ask Bloom starts a broader-market question with visible scope. Access and packaging for both remain unresolved. Alert tiles show trigger time and evidence, not an unexplained urgency badge. Dependencies: market/discovery contracts and, for personal modules, account/watchlist/alert services. **Mobile:** search first, then source/coverage notices and selected cards; panel ordering remains user-controlled without hiding essential notices.

## 2. Market explorer

**Purpose/users:** traders and researchers compare a defined asset universe. **Layout/navigation:** full-width sortable table beneath a summary strip, optional heatmap/chart above, and a token preview drawer. Open full token view or send selected rows to a comparison notebook.

**Content:** table columns for asset identity, price/change, market cap/FDV, liquidity, volume, volatility, age and data freshness. Heatmap size/color encodings are explicit. A correlation panel is an optional advanced tab with overlap requirements. Event-calendar view shares the same universe but distinguishes scheduled from confirmed events.

**Filters/actions:** chain, sector/narrative, venue, age, liquidity, volume, coverage and period; column presets, selection, compare, export if licensed and save as a screen. Source selection is visible. Sorting missing values groups them explicitly rather than treating them as zeros.

**AI/alerts:** explain a selected change using available events and state where cause is unknown; draft an alert on a displayed metric. Dependencies: normalized market/history/time series and approved taxonomy. It links to Token, Screener, Chart, Alerts and Research. **Mobile:** concise rows with identity and selected metrics; column picker and detailed row drawer replace a squeezed desktop grid. Stale/partial badges remain in each affected row.

## 3. Token intelligence page

**Purpose/users:** the central “what do we know about this token?” experience for everyone. **Existing historical structure:** identity → plain “Not rated — methodology pending” → Market/Risk → Wallet → Developer → Bundle/Insider → Social → AI Research. This is preserved, not newly proposed.

**Layout/content:** identity includes canonical mint/chain, display metadata, decimals/supply, observed authorities and first-seen scope. Market shows supported price/liquidity/volume/pool age/holder count; expanded evidence can hold price changes. Market cap/FDV and primary-pool placement were unresolved historically. The current five-flag Risk panel includes exact unavailable placeholders for source match and transfer restrictions until methods/integration are approved. Coverage is N/5 for that specific prototype set.

**Interactions:** copy canonical address, inspect source, choose market/pool where supported, open chart, expand evidence and open linked wallet/developer/relationship/social views. All section summaries remain visible. A dedicated risk view opens from the risk panel; it does not replace the warning in the overview. Watchlist/alert/notebook actions are future additions, not current implemented buttons.

**AI:** final synthesis cites the same snapshot and names exclusions. Ask Bloom carries this token and as-of context; access/packaging is unresolved; a docked desktop panel leaves essential facts readable. Alerts target selected field changes. Dependencies include each independent domain contract; missing developer/social analysis must not block identity and market. **Mobile:** one-column approved order; evidence full-screen/drawer with return context; Assistant full-screen with “Back to token.” Trade actions appear only in a later separately authorized version.

## 4. Advanced screener / discovery

**Purpose/users:** active researchers build reproducible candidate sets. **Layout:** discovery presets above a visual filter builder, results table in the main region, coverage/exclusion summary and query explanation alongside. A separate advanced editor may show the same supported expression, not unrestricted backend SQL.

**Panels/charts/tables:** new/trending/migrating feeds, liquidity/momentum mini-charts and rows explaining why each token qualified. Filter groups support AND/OR, periods, units and explicit unknown handling. Counts report candidates excluded for missing fields. Changing a filter previews a query diff and estimated coverage/cost where meaningful.

**Actions:** run, stop, save/version, compare results over time, open Token or Chart, add results to a watchlist, and create a discovery alert. High-cost historical requests can be queued with status and cancellation. No generic “best coins” label replaces the criteria.

**AI/alerts:** Ask Bloom drafts editable conditions and resolves ambiguous terms before running; it cannot substitute unsupported fields. A saved-screen alert has scope/cooldown and points to the triggering query version. Dependencies: validated discovery, history and relevant wallet/social/risk fields; method versions are pinned for historical comparisons. **Mobile:** stepwise filter editor and summarized results; full expression remains inspectable without nesting warnings behind advanced controls.

## 5. Professional chart workspace

**Purpose/users:** active traders and researchers investigate timing, liquidity and events. **Layout:** one or multiple resizable charts, a compact symbol/market picker, indicator/drawing toolbar, overlay legend and optional linked evidence/trades table. Advanced density is opt-in.

**Content:** price/volume charts and supported indicators, pool-appropriate liquidity view, selected-wallet transactions, social/news events, authority changes and AI annotations. Every series names asset/pool/quote currency/source/interval. Gaps stay visible. An overlay's event time can differ from collection time and is inspectable.

**Actions/filters:** choose timeframe/chart type/source/pool, draw, compare, pin crosshair, synchronize chosen panels, save a layout and enter historical replay. Replay freezes the evidence set and shows a persistent mode badge. Indicators display insufficient warm-up/history states. Alerts store the precise series/condition, with stale-data policy.

**AI:** explain selected evidence or draft an annotation with citations; no invented event or price target. Dependencies: licensed chart library, trade/OHLCV/history and overlay domain contracts. Links go to Token, Wallet, Social, Risk and Notebook. **Mobile:** one focused chart at a time, explicit switcher for comparisons, readable legend and an accessible data table. Drawing controls must be tested on touch; no hover-only precision operation.

## 6. Wallet explorer and wallet profile

**Purpose/users:** analysts follow public-address behavior without assuming personal identity. **Layout:** address/chain header, classification and history-coverage panel, holdings/P&L summary, activity chart and paginated transaction/lot tables. A comparison tab can evaluate a cohort with survivorship limitations.

**Filters/content:** date, token, venue, event type, known versus uncertain basis, label source and confidence. Holdings separate priced/unpriced/stale estimates. Activity distinguishes transfers, classified swaps, fees and unsupported events. P&L shows which history/lots/currency/method were used; a label does not turn incomplete history into known returns.

**Actions:** inspect transaction evidence, follow wallet, compare with another address, open holdings' Token views, inspect relationships, add private labels or save a notebook. Imported public addresses remain read-only; adding one does not verify ownership.

**AI/alerts:** explain observed entry/exit patterns with cost/coverage limits; follow alerts name the specific event and role. No “copy this profitable wallet” action is assumed. Dependencies: wallet/history/market contracts and private-user metadata when saved. **Mobile:** summary plus tabs for holdings/activity/performance; wide lot details open individually. Role/attribution uncertainty stays beside labels, and any truncated address has a full accessible/copy view.

## 7. Developer profiles and launch history

**Purpose/users:** understand observed deployment roles and prior events. **Layout:** role/address identity header, attribution/coverage summary, launch timeline and prior-token table, with a relationship panel optional. It must not imply a verified real person where only an address is known.

**Content/filters:** deployment period, launch mechanism, known role, attribution evidence strength, source coverage and factual activity type. Prior tokens show launch facts, authority/liquidity events and last observed activity with timestamp. Summary rollup identifies the most recent event across covered launches; per-token evidence remains available. No unapproved inactivity threshold or clean-history badge.

**Actions:** inspect attributed link, switch observed role, open historical token snapshot, compare launches, save research, report a disputed label and follow future supported events. Links back to Token, Wallet and Relationships preserve time context.

**AI/alerts:** summarize facts versus attribution hypotheses and explain missing outcome coverage; alert on a new attributed deployment or authority event only when method/source supports it. Dependencies: a separately approved developer-history engine/contract, market/history and correction records. **Mobile:** launch cards replace the wide table; attribution and coverage precede outcomes. Identity links and transaction evidence stay one tap away. No assertion that the engine exists today.

## 8. Bundle / insider / manipulation investigation

**Purpose/users:** investigate possible coordination without turning visual proximity into guilt. **Layout:** synchronized launch-time strip, relationship graph, supply/cohort table and evidence drawer. A plain table/list is always an alternative to the graph.

**Content/filters:** chosen snapshot and supply denominator, wallet/role exclusions, time window, edge type, minimum evidence strength, acquisition versus transfer events and direct bundle records where available. Nodes can be wallets, transactions, programs or attributed entities with visually distinct types. Edges say “transfer,” “shared funder” or “timing similarity,” not simply “connected.”

**Actions:** select an interval/cohort, expand a graph neighborhood within a bounded budget, inspect a disputed edge, compare snapshots, export an evidence report if rights allow, and open Token/Wallet/Developer. Filter changes recompute the displayed denominator and preserve the original view in saved research.

**AI/alerts:** explain why a pattern is suspicious and alternative explanations; avoid confirmed insider wording without adequate evidence. Alerts can track a defined cluster/threshold but preserve model version and uncertainty. Dependencies: approved relationship/detection capability, transactions, supply and history. Ownership is unresolved. **Mobile:** start with timeline and ranked evidence/cohort list; graph is a focused optional view, not an unreadable miniature.

## 9. Social intelligence workspace

**Purpose/users:** inspect attention, narratives and source context. **Layout:** mention/sentiment/unique-author charts above a source feed, narrative table and optional influence/promotion graph. Scope identifies token-matching method, source platforms, language and collection window.

**Filters/content:** token/narrative, source, language, time, original versus repost, contract-linked versus ambiguous text match, sponsorship and confidence. The feed links to original content where permitted and distinguishes event/publication/collection time. Mentions can be known while sentiment remains unavailable; charts must not fill missing sentiment with neutral.

**Actions:** inspect matching evidence, mute a source locally, compare attention to market activity, save a narrative, open associated tokens and create an attention alert. A deleted/restricted source follows retention rights; its absence is documented rather than reconstructed by AI.

**AI/alerts:** summarize supported themes and uncertainty, show examples behind cluster labels, explain correlation without asserting price causation. Alert on attention velocity/selected-source mention with deduplication and coverage status. Dependencies: authorized shared social/news contracts and licenses; no scraping assumptions. **Mobile:** charts collapse into selectable small panels and a readable feed; source/time/match badges stay visible.

## 10. AI research workspace / notebooks / comparison

**Purpose/users:** researchers ask cross-entity questions, inspect evidence and save reproducible reasoning. **Layout:** notebook/question list at left, main conversational/report canvas, evidence/claim inspector at right. Current entity set, chain, period and snapshot are always visible. The token Assistant can expand into this workspace with explicit scope transfer.

**Panels/tables:** chat, editable query/criteria preview, comparison table, evidence bibliography, claim-support status and report history. A comparison reports matching criteria, missing variables and actual number of supported matches. A grade request receives the standing placeholder until methodology is approved. Models cannot overwrite factual page values.

**Actions:** ask, narrow question, pin evidence, annotate a hypothesis, rerun against a fresh snapshot, compare report versions, export licensed evidence and share privately under team permissions. New facts do not silently rewrite a saved report. Queries have cost limits/cancellation and explicit unavailable responses.

**AI/alerts:** AI is the main interaction but only read-only research tools are available. Monitoring a thesis creates an explicit user-reviewed alert condition; chat cannot sign/trade/activate automation. Dependencies: permissioned evidence retrieval, approved shared reasoning/history, accounts and source rights. **Mobile:** report/chat full-screen with an evidence tab and context header; citations return to the precise claim after inspection. Private notes never enter another user's retrieval scope.

## 11. Portfolio dashboard

**Purpose/users:** public-address trackers and account users understand holdings/performance. **Layout:** portfolio selector and synchronization/coverage banner, value/exposure summary, return/drawdown chart, holdings and transaction/lot tables. Separate tabs expose deposits/withdrawals, costs, attribution and benchmarks.

**Filters/content:** address group, period, quote currency, strategy/user tags, priced/unknown assets, cost method and benchmark. Charts name return methodology; investment returns exclude external cashflow effects as appropriate. Unpriced positions stay listed and totals disclose valued coverage. Manual basis/ownership corrections are versioned user inputs.

**Actions:** add/remove a public address, privately label/group it, correct a transaction classification with audit trail, inspect lots, compare periods and export data if licensed. Wallet import requires no signing. Token, Wallet and Risk links show the relevant held asset/context.

**AI/alerts:** explain exposure changes using the underlying ledger, identifying unknown basis and missing history. Configure concentration/drawdown/token-event alerts, not automatic transactions. Dependencies: ledger/history/market contracts, user storage and privacy controls. Tax export remains a concept, not a certified return. **Mobile:** coverage and valuation first, holdings as cards, full lot detail on demand. Sync progress must remain visible instead of a complete-looking zero balance.

## 12. Dedicated risk analysis

**Purpose/users:** anyone evaluating what is known, unknown or changed about token-specific risk. **Layout:** entity/snapshot header, independent check groups, coverage summary, change timeline and an evidence table. No aggregate safe/unsafe gauge. Link from the token Risk panel and back without losing the selected snapshot.

**Content/filters:** authorities/program features, supported transfer characteristics, liquidity, concentration, developer/relationship context and suspected manipulation. Every check specifies applicability, source/method/time and limits. Source match remains definition pending and transfer analysis not integrated until separately approved. “Not applicable” is not a passing result.

**Actions:** compare snapshots, inspect on-chain records, view size-specific exit-depth assumptions, save a risk note and create an alert for a specific observable change. Users can filter to unresolved/stale checks while summary counts continue showing the full tracked denominator.

**AI/alerts:** explain independent factors and contradictory evidence without creating a new grade or price opinion. Alerts name what changed and which evidence supports it. Dependencies: validated risk, liquidity, holder and relationship contracts; methods may have different coverage. **Mobile:** warnings/check summaries stay expanded; deeper evidence opens below or full-screen, with no color-only meaning.

## 13. Watchlists, alerts and activity inbox

**Purpose/users:** repeat users monitor research efficiently. **Layout:** list folders, entity table, alert-rule editor and delivery/trigger history. Each rule has a readable condition, universe/entity, method/source, cooldown, time zone, quality/stale policy and channel.

**Filters/actions:** list, entity type, triggered/muted/failed, source quality and time. Add/remove entities, privately annotate, duplicate/version rules, test against a displayed historical sample, pause/resume and manage channel consent. An alert opens both triggering snapshot and current data. A feed gap is not “condition stayed false.”

**AI:** may draft a supported condition for explicit review; it does not activate rules invisibly or send external messages without user channel authorization. Alerts distinguish condition detection, queued delivery and delivered/failed status. Dependencies: accounts, normalized domain events, rule evaluation/outbox and explicit notifications policy. Links to every research screen retain the event's entity/time. **Mobile:** inbox cards and concise rule summaries; edits have a review step showing exact behavior. No notification delivery exists today.

## 14. Future trading terminal and orders

**Purpose/users:** separately authorized users execute a deliberate decision. **Layout:** chart/research workspace, order ticket, positions and order/transaction log. Current token and wallet context remain unambiguous. Research warnings remain visible near the action.

**Fields/filters:** exact input/output assets, amount, route, quote age/expiry, estimated/minimum received, slippage, impact, network/priority/tip/platform costs and supported execution options. History can filter draft, submitted, observed, confirmed/finalized, expired, failed or unknown. A distinct simulation mode never resembles a live-wallet session.

**Actions:** request quote, inspect proposed action, explicitly approve via the selected future wallet model, monitor receipt, reconcile unknown status, and cancel/expire supported orders. Quotes changing materially require a new approval. Limit-order custody/delegation/expiry rules must be settled first. No Assistant instruction can execute or activate automation.

**AI/alerts:** read-only explanation of existing research/fees/status; execution-quality alerts describe actual fills/failures. Dependencies: separate security/legal/owner approval, provider routing, wallet model, reconciliation and operational support. Paid AstraSol automation is a separate service surface/gate, not a side effect of research reuse. **Mobile:** full-screen ticket and explicit review, no obscured fees or accidental chart tap action. This is future design only.

## 15. Marketplace and launch research

**Purpose/users:** discover vetted research/integrations or study launch activity, if these product models are selected. **Marketplace layout:** catalog, author/provider profile, method/rights disclosure, sample evidence and subscription details. Filters cover topic, source coverage, author conflict and product type. Research rank is independent of sponsorship. Actions could save/evaluate/subscribe through a later billing flow, with clear cancellation/refund terms.

**Launch research layout:** upcoming/indexed launches, lifecycle table/timeline, creator/authority/allocation/liquidity facts and historical-cohort comparison. Filters separate scheduled, observed and unverifiable events. Listing is not endorsement. Links open Token, Developer and Relationships. Long-term multi-chain launchpad intent is confirmed, but operating/support scope is open. Visual artwork/branding/token pages/layout customization comes first; reviewed token mechanics follow later through an undefined reviewed offering. No launch or mechanism is implemented here.

**AI/alerts:** explain a research product's methodology or summarize supported launch facts; no performance guarantee. Alerts track observed launch/migration/authority events. Dependencies: selected business model, source rights, moderation/conflict controls and later billing. **Mobile:** product/launch cards with essential risk/rights/sponsorship disclosure before any action. No funds, deployment or launch operation is implemented.

## 16. Account, preferences and data controls

**Purpose/users:** manage the personal research service. **Layout:** profile/security, private address labels, saved-workspace settings, timezone/currency/accessibility, notification permissions, plans/usage, export/deletion and team administration where supported. A login account is separate from a wallet and any later trading authority.

**Actions:** secure sign-in/recovery, session management, privacy controls, address removal, data export/deletion, explicit channel consent and later subscription changes. Team owner/admin/researcher/viewer permissions govern private notebooks and usage; roles require server-side enforcement. Usage presents understandable limits for research requests/alerts/exports without exposing internal engine details in normal product flow.

**AI/alerts:** Assistant can explain settings from documentation but cannot silently alter billing, security, access or trading rights. Security/service notices have clear delivery state. Dependencies: identity provider, account database, access policy, retention/licensing and later billing provider. **Mobile:** a simple settings list with confirmation for consequential user actions; no dense desktop administration table squeezed onto a phone.

## Complete address-paste journey

This sequence designs the fully developed experience. The current repository only illustrates parts of it. Individual stages are capability-dependent and may legitimately return unavailable.

1. **Token identification.** Trim input, identify intended chain, validate syntax, then resolve the address against an approved source. A valid Solana public key can be a wallet, program, token account or mint; syntactic validity is insufficient. Explain invalid input, non-mint address, unsupported program or source error distinctly. Do not automatically choose a same-symbol token. The canonical entity/time context is created only after resolution.
2. **Market data.** Fetch approved market coverage independently. Identify available pools/venues and chosen quote currency. Show supported price/volume/age/holder fields with timestamps; stale cached data is marked. If no indexed pool exists, say no indexed pool in the covered sources, not “worthless.” Other sections may still load.
3. **Liquidity analysis.** Show venue-specific liquidity, depth/impact for an explicitly hypothetical size and coverage. Explain pool/position differences and stale estimates. The existence of liquidity is not a guaranteed exit. A chosen market/pool propagates to chart context.
4. **Wallet intelligence.** Retrieve supported holder/wallet output. Show concentration/trend and evidence-backed labels; do not display “0 flagged wallets” when labeling coverage is absent. A user can open one wallet while retaining the token context.
5. **Holder distribution.** Display owner aggregation, denominator, excluded accounts, snapshot and top-N coverage. A distribution chart has a table equivalent. Relationship-adjusted concentration, if supported, is an explicitly inferred alternate view rather than replacement of raw ownership facts.
6. **Developer intelligence.** Identify observed roles and possible attributed prior launches. Show deployer address/age together, attribution confidence and factual last activity. If unsupported, state unavailable. A high-confidence address link does not establish clean previous outcomes.
7. **Bundle/insider analysis.** Retrieve a versioned approved detector result if one exists. Show direct observations and coordination hypotheses separately, supply snapshot/denominator, confidence meaning and alternative explanations. Graph/timeline opens from a concise summary. With no approved engine, the section remains unavailable rather than simulating a negative result.
8. **Social intelligence.** Retrieve authorized coverage, use explicit mint/context matching and show mention/sentiment fields independently. Source outage, unsupported sentiment and ambiguous ticker matches remain visible. Social attention does not automatically increase an assessment grade.
9. **Risk assessment.** Assemble named supported checks, preserving individual unknown/unavailable/stale/error states. The default prototype flag set has a fixed denominator of five; future sets require a versioned method and owner review. Assessment still says “Not rated — methodology pending” until a separate grade method exists. No overall safe result is inferred.
10. **AI synthesis.** Generate only from a coherent authorized evidence snapshot, after enough supporting data is available or a bounded partial result is appropriate. Cite claims and explain exclusions/conflicts. If supporting evidence changes, mark prior synthesis stale and offer a refresh. A spinner on AI does not block facts already available.
11. **Historical context.** Open lifecycle/events/comparables with explicit period, source start and method. Current developer labels/outcomes cannot silently appear in an as-of comparison. Historical similarity returns only supported matches; gaps/failed assets remain accounted for.
12. **Watchlist and alerts.** Offer save/follow and rule creation after scope/condition/stale behavior are explicit. Anonymous users can be shown a sign-in or selected future local-save path. Actual notifications require explicit channel settings. Saving research records the chosen snapshot and exclusions.
13. **Portfolio or trade actions.** Read-only portfolio research may add a public address without signing. A later enabled Trade action opens a separate quote/approval flow; unsupported accounts/services see a clear unavailable state. The Assistant remains research-only regardless of the unresolved access policy and cannot activate automation. This assignment implements none of those actions.

The result should be a coherent, partially resolvable research page: a person can understand the useful known facts quickly and also see exactly what Bloom could not establish. Completion is measured against supported coverage and correct behavior, not whether every long-term module produced a confident answer.

## 17. Community profiles, publishing, discussions and groups

**Confirmed scope:** trader profiles host posts, thoughts and memes; asset pages connect to discussions; groups can organize around interests, ranks, countries or individual creators. A user need not hold an asset to participate in its discussion. **Proposed UX:** a Community destination links profile, feed, discussion and group views to the asset/research context, with clear author/source labels and reporting controls. Mobile favors readable posts/threads and explicit return-to-asset context. No navigation layout, posting eligibility, message limit or role model is finalized.

Ranks/status/progression are intended, but rank names, progression/maintenance, anti-abuse and benefits remain open. Subscription, community reputation and verified performance need separate labels and explanations; paying cannot automatically confer expertise, trust or performance. Public wallet linking/performance and privacy require separate decisions; an address or self-description is not proof of identity or trading skill.

**Dependencies and boundaries:** Bloom owns account/profile/publishing/group/chat/reputation/moderation UX; approved external social intelligence remains a separate analytical input. Moderation, chat permissions, administrative roles, country-group privacy and retention must be defined before operation. These controls and layouts are documentation proposals, not implemented services. Option B considers the foundations early without requiring this full screen family at first launch. AI's role in community is unselected and cannot bypass moderation, permissions or its research-only execution boundary.

## 18. Later ecosystem surfaces — scope before UI promises

Future launchpad design must support chain-specific feasibility and disclose unsupported functionality across Solana, Ethereum, BNB Chain, Bitcoin and eventually Bloom's blockchain. Visual customization precedes reviewed token mechanics; no tax, transfer restriction, vesting rule or mutable hook is selected. The actual Bloom blockchain and the separate pump.fun marketing token have unresolved purposes/economics/governance/timing and do not imply a working explorer, launch button or treasury flow. No such UI is implemented or promised for the initial release.

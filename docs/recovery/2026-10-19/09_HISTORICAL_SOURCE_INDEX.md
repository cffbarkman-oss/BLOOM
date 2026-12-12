# BLOOM — HISTORICAL SOURCE INDEX

Prepared 19 October 2026, Europe/Stockholm. Repository baseline: `a1eb2d0dbc6944dc354e11ae6f0d1438ecc1097f`. This index identifies evidence actually retrieved. It does not certify that every historical conversation or local file has been recovered.

## How to interpret the package

**H** means an explicit historical user request or decision recovered from a conversation. **D** means a decision recorded in repository documents; where the original user message is missing, that is secondary evidence. **S** means an assistant suggestion, not owner approval. **B** means the current brief requests investigation/design of a capability, not implementation approval. **R** means a new recommendation in this package. **U** means unresolved. A confirmed future ambition is distinct from an approved specification, available engine, authorized implementation, or launch permission.

Existing operating rules and recorded approvals remain in force. These new documents are a review package. They do not rewrite `DECISIONS.md`, approve their own recommendations, or authorize application development.

## Repository evidence

Paths below are relative to `/workspace/BLOOM`. All were inspected at the baseline revision. GitHub links remain private according to existing repository permissions; no sharing settings were changed.

| ID | Source | Evidence and limitations |
|---|---|---|
| R01 | User's uploaded **Pasted text.txt**, received in this chat; Sediment file `file_00000000e70482108370732d670057d2`, 34,332 bytes | Primary authority for this recovery assignment and the broadened crypto-terminal design exercise. Downloaded and read in full. The attachment is outside the repository; this package preserves its scope in summaries rather than publishing a private transcript. |
| R02 | [AGENTS.md](../../../AGENTS.md) | Current Codex instructions, AstraSol priority, isolation, immutable reviews, static-only repository, outstanding approvals. |
| R03 | [CLAUDE.md](../../../CLAUDE.md) | Original durable operating rules, broad vision, non-duplication, no paid services/deployment/trading/signing/key access. References to implementer roles are interpreted through AGENTS.md. |
| R04 | [FOUNDATION.md](../../FOUNDATION.md), especially §§1.1, 4–6 | Charter, approved broad audience, ownership map, proposed stages, launch-after-AstraSol direction, future paid capabilities, provisional adapter strategy. |
| R05 | [DECISIONS.md](../../DECISIONS.md), all dated passes | Recorded approval chronology and corrections. Later explicit reconciliations supersede earlier proposals and findings. |
| R06 | [TOKEN_PAGE_SPEC.md](../../TOKEN_PAGE_SPEC.md), §§4, 6, 8, 11–12 | Token-page fields/states; `ui-contract-v0.3-provisional`; five risk flags; acceptance checklist; premium Assistant and durable no-execution boundary. Documentation, not executable schema. |
| R07 | [TOKEN_PAGE_WIREFRAME.md](../../TOKEN_PAGE_WIREFRAME.md), §§1–8 | Desktop/mobile ASCII layouts, micro-states, three scenarios and supplemental evidence examples. Markdown fixtures, not runtime integrations. |
| R08 | [VISUAL_CONCEPT.md](../../visual-review/VISUAL_CONCEPT.md) and seven HTML/PNG pairs | Proposed dark violet/teal identity, static token and Assistant designs, successive corrections. Earlier prose can describe superseded visuals; current files and latest reconciliation determine delivered state. |
| R09 | [TAB5_VISUAL_REVIEW.md](../../reviews/TAB5_VISUAL_REVIEW.md) | Historical visual review. SHA-256 `599dad714432514c29d08f9b08649e1ef228ef79dcedb32cb91ae7a5fd1c5e7b`; unchanged. Earlier-revision findings are not all current defects. |
| R10 | [TAB6_INTERFACE_REVIEW.md](../../reviews/TAB6_INTERFACE_REVIEW.md) | Historical contract/scenario review. SHA-256 `ea71a9887510f7103d35ac01d738294153a019f04b52d2dfe388ad2b9411cbd0`; unchanged. Reconcile through R05. |
| R11 | [MIGRATION_HANDOFF.md](../../MIGRATION_HANDOFF.md) | Preservation of 23 original files, migration boundaries, missing private transcript continuity, controller acceptance requirements. Local-backup statements are historical reports, not this audit's inspection of that Mac. |
| R12 | [PARALLEL_WORK.md](../../PARALLEL_WORK.md) | Historical one-owner coordination. Its pending Tab 5/6 and uninitialized-Git statements are stale; R02/R05/R11 explicitly reconcile them. Preserved unchanged. |
| R13 | [check-static.py](../../../scripts/check-static.py), [quality.yml](../../../.github/workflows/quality.yml), `.gitignore` | Dependency-free structural validation and GitHub Actions workflow. Does not test product behavior, visual quality, methodology, access control, or live-data correctness. |
| R14 | Local Git object/history and remote refs, inspected 19 October | Seven reachable commits, one local worktree, local branch `work`; remote `main`, `codex/static-workflow-checks`, `migration/codex-handoff`. Remote refs are evidenced by `git ls-remote --heads origin`; no remote branch was changed. |

## Retrieved conversations

These IDs identify supported `read_thread` retrievals. Titles below are the titles returned at retrieval, including the changed title on the original reference. No accessible global full-text conversation-search tool was exposed. Discovery used `list_threads(limit:50)`, relevant project listings, known references, and paginated `read_thread`. The listing returned some unrelated titles; their conversation contents were not intentionally collected for this package.

| ID | Conversation and retrieval scope | Relevant evidence |
|---|---|---|
| C01 | **Memecoin - Questions**, ChatGPT `6aa7b868-2250-83ed-b162-7b6236a40e7f`; five returned turns, no older cursor | Original reference had been titled **Build AI Memecoin Trader**. User turn `cc81938e-2373-430e-bba4-969b73687feb` explicitly proposes “Bloomberg for memecoins (Bloomcoin)” and the combined feature list; turn `ecaab470-8fe8-4296-a9d0-a0617205de37` commissions a separate foundation under AstraSol priority. Initial launchpad/marketplace questions are exploration, not a settled business model. |
| C02 | **Bloom**, Codex/local `01a0f69b-8db2-7a01-9418-d771533f6004`; all 20 returned turns across three pages (8 + 8 + 4), final `hasMore:false` | Strongest primary record of owner product direction, approvals, pasted Claude completion reports, and assistant advice. Read-only retrieval; no messages sent. |
| C02a | C02 user turn `01a0f6a4-5541-7d20-82ce-0326fdb8c50b` | Explicit foundation approval and narrow Bloom 0.1 authorization. Pasted Claude report incorrectly describes a mock-only launchable MVP; subsequent conversation and R05 correct it. |
| C02b | C02 user turn `01a0f6b4-c042-7523-925c-7a6fab1aa8b6` | Explicit “EVERYONE” long-term audience, high-quality/playful design, intended paid automation/chatbot, grades, launch after AstraSol readiness/reuse, illustrated-roadmap reference, promised later business model. |
| C02c | C02 user turn `01a0f6de-8b75-7ac1-9de4-5f5fcce3f9ba` and immediately preceding proposal | Approval of section order, plain assessment placeholder, click/tap evidence, summaries visible/evidence collapsed. |
| C02d | C02 user turn `01a0f79c-77b3-7cc2-8660-640b2a13dec5` | Explicit premium chatbot available across main/token surfaces; historical comparisons and intended 1–100 grade. Specific evidence and no-execution rules are preserved in R05/R06. |
| C02e | C02 review/reconciliation turns and pasted reports | Reports distinguish delivered artifacts, owner approvals, reviewer suggestions, unresolved methods, and superseded defects. A pasted implementer report is evidence of a report, not independent execution proof; current files and checks corroborate delivered artifacts. |
| C03 | **Establish Bloom Foundation**, ChatGPT `6abe1bcd-0ec8-83eb-b2b5-f9fadedadcfd`; two returned turns | Separate foundation request, non-duplication and interface-first strategy. Some long returned messages were truncated, so use R03–R05/C02 for details beyond visible text. |
| C04 | **Set up BLOOM**, Codex/durable `01a15382-322a-7704-b347-3605124c707f`; two returned turns | Environment acceptance report, baseline identity and prior static/browser checks. Current audit independently repeated structural integrity, PNG decoding and bounded HTML rendering. |
| C05 | **Bloom - Questions**, ChatGPT `6ad5e7b7-bb4c-838d-8a3d-a48c0db443bb`; one returned turn | User asks whether REA can help reuse components/understand competitor tools. Assistant's recommendations are suggestions, not permission to copy proprietary code or acquire competitors' datasets. Returned answer was truncated. No REA installation or reverse-engineering task was run. |
| C06 | **Axiom revenue model**, ChatGPT `6ac193d9-c384-83eb-82ef-8db4c84e2595`; two returned turns | User explores terminal economics and blockchain access. Does not approve a Bloom fee model. Historical pricing assertions were checked against current primary sources below. |
| C07 | **CONTROL**, Codex/local `01a0f7d6-406e-7a21-9a49-5f146c55f68d`; latest two turns only | First read failed with connection closure; bounded retry succeeded. Coordination history reports ongoing AstraSol workflow/acceptance work. No fresh Bloom waiting lease established. No controller, source repository, services, terminals, credentials, or reserved resources accessed or changed. This directly commissioned recovery/design assignment is not feature dispatch or ongoing automation. |

An exploratory retrieval of a bundle-related title did not establish a Bloom connection: the returned turns concerned a separate personal token-launch workflow. Those contents are excluded from requirements and are not reproduced here. This prevents treating adjacent crypto activity as Bloom decisions.

## Git and pull-request record

| ID | Revision / record | Finding |
|---|---|---|
| G01 | `36726125f7811258b1bd2ab592b10cd454beed6b`, 1 October | Initial import: 23 preserved original files plus `.gitignore`. Prior Claude revisions are not separate commits in this imported Git history. |
| G02 | `e76b21433fbec843f165f8e12f1a3575d867e029`, `e9f87e1c6dadd84e03c11362f0eeba7c2e640209` | Add/refine Codex operating instructions and migration handoff. |
| G03 | [PR #1](https://github.com/cffbarkman-oss/BLOOM/pull/1), merge `b6d47b1bfc92a6a8ec9fd4f8198eabd6ca975e92` | Preserve migration handoff. Merged state corroborated by local ancestry; connector retrieved description. |
| G04 | `e7d35ecf78ccdaf22cee98b0cc947b31c2e954f9`, `24f8a96146cd51db55b8adeef521e6419b5e48a0` | Add static quality workflow and script. |
| G05 | [PR #2](https://github.com/cffbarkman-oss/BLOOM/pull/2), merge `a1eb2d0dbc6944dc354e11ae6f0d1438ecc1097f` | Static artifact checks. This is the audit baseline. |
| G06 | GitHub connector `github_search_prs`, all state and separately `is:open`, 19 October | Two PR descriptions returned; open query returned none. CLI PR query failed `api.github.com/graphql: Forbidden`. CI execution history and required branch-protection checks were not established; a workflow file is not evidence of enforcement. |

## Current external research

Accessed 19 October 2026. These are vendor documentation/marketing claims, not independent accuracy, latency or security benchmarks. Prices are observations in USD, subject to billing cadence, tax, region, discounts and change. No account or subscription was created. A marketing price does not establish redistribution rights.

| ID | Primary source | Claims used / verification boundary |
|---|---|---|
| W01 | [Bloomberg Terminal](https://professional.bloomberg.com/products/bloomberg-terminal/) | Integrated professional information/workflow reference. No official fixed subscription quote recovered; price unknown here. |
| W02 | [TradingView pricing](https://www.tradingview.com/pricing/), [chart-library introduction](https://www.tradingview.com/charting-library-docs/latest/introduction/), [library comparison](https://www.tradingview.com/free-charting-libraries/) | Charting breadth and licensing distinction. Promotional $12.95 search snippets were not corroborated as a stable base quote; no exact retail price adopted. Advanced Charts' public-use/attribution terms need review for paid/private workspaces. |
| W03 | [DEX Screener API](https://docs.dexscreener.com/api/reference), [API terms](https://docs.dexscreener.com/api/api-terms-and-conditions) | Pair/search/profile/advertising interfaces; documented rate limits vary by endpoint. Free public access does not promise unlimited commercial redistribution or production SLA. |
| W04 | [DEXTools product site](https://info.dextools.io/), [tiers](https://info.dextools.io/discover-all-our-plans-full-defi-power-at-your-fingertips/), [FAQ](https://info.dextools.io/es/faq/is-dextools-free/) | Discovery/analytics tier model. Retrieved pages conflict on dollar pricing ($19.90 versus $100 Standard references); exact current consumer price unresolved. Do not use development/staging API portals as a commercial quote. |
| W05 | [Axiom Pulse](https://docs.axiom.trade/axiom/finding-tokens/pulse), [Trader Scan](https://docs.axiom.trade/trader-scan), [Axiom fees](https://docs.axiom.trade/getting-started/fees/axiom-fees), [Solana fees](https://docs.axiom.trade/getting-started/fees/solana-fees) | Discovery/trader context and fee model. Posted net fee tiers 0.95%–0.75%, with cashback; gas/priority/tips separate. No revenue or predictive-performance assertion adopted. |
| W06 | [GMGN fees](https://docs.gmgn.ai/index/gmgn-fees-settings), [official smart-money guide](https://gmgn.ai/blog/how-to-track-copy-solana-smart-money/), [terms](https://gmgn.ai/static/tos.html) | Wallet-oriented trading workflow; stated 1% platform transaction fee plus network costs. No claim that wallet rankings are validated profitable strategies. |
| W07 | [Birdeye API pricing](https://birdeye.so/data-api/pricing), [consumer Pro](https://birdeye.so/pro) | API plans Lite $39/2.5M CU, Starter $99/8M, Premium $199/20M, Business $499/60M monthly; WebSocket differences. Consumer Pro does not include API access. Older `docs.birdeye.so/docs/pricing` search result was available but direct open returned 404; current primary pricing page used instead. |
| W08 | [Nansen Pro](https://academy.nansen.ai/en/help/articles/9412804-about-nansen-pro) | $49/month annual commitment ($588/year), $69 month-to-month; wallet labels/P&L, alerts, AI credits and fair-use constraints. Analytics depth varies by chain. Main pricing URL failed; official help page succeeded. |
| W09 | [Arkham platform](https://arkm.com/), [official forensic explanation](https://info.arkm.com/research/blockchain-forensics-explained-combatting-illicit-activity) | Entity/address/transfer exploration, Visualizer and alerts. Detailed premium/API price not verified. |
| W10 | [Dune pricing](https://dune.com/pricing), [current pricing FAQs](https://docs.dune.com/learning/how-tos/pricing-faqs), [enterprise](https://dune.com/enterprise) | SQL/research and metered compute/export model. Pricing page returned a thin app shell; current FAQ says post-trial Free is view-only and query/API execution requires paid access. Old free-credit assumptions excluded. Exact base plan price unverified. |
| W11 | [Token Terminal pricing](https://tokenterminal.com/pricing) | Core data free; extracted Pro price $350 with billing toggle not reliably resolved; API/Datashare custom. Treat $350 as displayed reference, not a cadence-verified quote. |
| W12 | [Helius pricing](https://www.helius.dev/pricing) | Free 1M credits/10 RPS; Developer $49/10M; Business $499/100M; Professional $999/200M monthly as displayed. Endpoint credit weights and streaming differ. No purchase or assumption that Bloom can build AstraSol-owned ingestion. |
| W13 | [X API pricing](https://docs.x.com/x-api/getting-started/pricing) | Pay-per-usage; ordinary Post reads displayed at $0.005/resource; separate endpoint prices and monthly caps. Rates in developer console remain authoritative. No social subscription or scraping authorized. |
| W14 | [Jupiter official swap documentation source](https://github.com/jup-ag/docs/blob/main/swap/index.mdx) | Future routing/execution feasibility; current docs describe v2 order/execute and build/submit paths. No SDK, request, transaction or wallet interaction executed. API versions must be rechecked before a future integration. |
| W15 | [ESMA MiCA Article 59](https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica/article-59-authorisation), [Article 62](https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica/article-62-application-authorisation-crypto) | Primary basis for requiring jurisdiction/service-specific assessment before regulated services. Not a legal conclusion about Bloom's eventual classification. EUR-Lex returned insufficient text; ESMA text used. |

## What remains inaccessible or unverified

The current cloud contains the repository and this upload, not the Mac's original Claude transcript/memory archive, original folder, ignored local configuration, or private backup. No raw Claude transcript/export was found in the authorized Bloom tree or empty shared/library upload directories. The handoff mentions `project_bloom_astrasol_relationship.md`, but it is not tracked here. Missing access does not establish data loss. Original pasted attachments referenced by older conversations were not retrievable from their Mac paths in this cloud.

Archived Codex listing returned no entries for this caller/host scope. Archived ChatGPT retrieval explicitly requires a local desktop caller and was unavailable from this cloud task. The active-thread list is bounded to 50 and has no exposed pagination; it is not a full-account inventory. Chat message and tool output truncation can hide details. No claim of exhaustive account search is made.

AstraSol readiness, current internals, datasets, validation results, production state, and reusable API availability were deliberately not audited. Historical maturity descriptions are dated user-supplied context only. CONTROL history is not a fresh dispatch grant. No claim is made that the autonomous controller is absent elsewhere simply because its implementation is not in Bloom.

No external competitor account was exercised, no private UI was inspected, no paid data was fetched, and no competitor's performance or security was independently validated. Commercial licensing, current checkout quotes, and source coverage remain procurement questions for a later approved task.

> **Superseded in part, 7 Dec 2026 17:26 (owner decision):** AstraSol is a separate project and no longer the priority or an ownership boundary for Bark; Bark builds its own intelligence and uses AstraSol only through an approved interface, never on the v1 critical path. The "Bloom is secondary to AstraSol", isolation-as-priority and no-duplication statements below are retired. Active rules: root `AGENTS.md` / `CLAUDE.md` and `docs/bark/context/DECISIONS.md`. Kept as history.

# Bloom Foundation

Status: draft for review. Nothing in this document authorizes implementation beyond documentation. See `DECISIONS.md` for items requiring explicit sign-off.

**Owner revision — 2026-10-19:** [OWNER_DIRECTION_2026-10-19.md](OWNER_DIRECTION_2026-10-19.md) records decisions made after the recovery snapshot at `0bb590d`. Home of DeFi and Option B: Intelligence + Social Foundation are confirmed; detailed stages and first-release scope remain proposals. AI access/packaging is reopened. The original recovery history is preserved in Git and reports 01/02/09; these revisions do not imply earlier approval or new implementation authority.

## 1. Charter

Bloom's ultimate destination is the human-facing **Home of DeFi**, beginning with memecoins on Solana. It brings market, token, wallet, portfolio and social intelligence together with a core community product. It gives a human trader or researcher a place to understand an asset and its evidence before acting, with approachable presentation and deeper tools. AstraSol and Bloom remain sibling products, not a shared codebase. Exceptional or "top of the market" quality is an ambition requiring measurable validation, not a current capability claim.

Bloom does not re-derive intelligence AstraSol already owns. It consumes it later, through an explicit shared layer, once that's authorized. Until then, Bloom's own job is the pieces that are genuinely its own: the human-facing experience, and the intelligence domains AstraSol does not cover (developer reputation, bundle/insider analysis as a human-facing concern, UI/UX, portfolio, marketplace, launchpad).

### 1.1 Audience (confirmed direction, 2026-10-01)

The October 1 broad memecoin audience is retained and expanded by the October 19 direction to people across DeFi/crypto trading experience and account sizes. Experienced traders, beginners, researchers and community members belong in the long-term audience. Initial validation cohort remains open. AI access/packaging and automation service/pricing are unresolved; historical premium assumptions do not select who gets access.

The design response is **progressive disclosure**: an approachable overview up front, with deeper evidence and advanced detail available to those who want it, rather than two separate products or a lowest-common-denominator page. Rapid updates and fast execution are long-term audience expectations to design *toward*, not capabilities Bloom claims or guarantees today — nothing in the current scope performs live trading, custody, or sub-second updates (see `CLAUDE.md` §8).

## 2. Vision (eventual, not current scope)

The long-run surface area includes:

- Discovery
- Market data
- Wallet intelligence
- Developer reputation
- Bundle / insider analysis
- Social context
- AI research assistance
- Risk
- Execution
- Portfolio
- Marketplace
- Launchpad
- Community: trader profiles, publishing, asset discussions, groups, ranks/status and progression
- An actual future Bloom blockchain, with purpose/design/economics/governance/timing unresolved
- A distinct future pump.fun Bloom marketing/community token, with launch/economics/creator-fee policy unresolved

Traditional stock trading is outside current direction; tokenized stocks and other real-world assets are not separately approved. Lending, borrowing, staking, liquidity positions and yield analysis are candidates requiring prioritization, not mandatory features. Earlier ambitions remain unless explicitly superseded in the owner-direction document.

**Confirmed initial sequencing — Option B: Intelligence + Social Foundation:** prioritize exceptional Solana token/market intelligence while considering account, trader-identity and future social architecture from the beginning. The complete social network, ranks, messaging and creator features need not operate before the first useful intelligence launch. Exact first-release features still require approval; this is product strategy, not application-development authorization.

Community belongs to Bloom's own product, separate from AstraSol's social-intelligence engines. Users need not hold an asset to participate in its discussion. Posting permissions, limits, moderation and identity/privacy rules remain open. Community reputation, verified performance and paid subscription are separate concepts; payment does not automatically imply expertise, trust or trading performance. Rank benefits remain undefined.

None of these are being built now. They exist here so that early decisions (contracts, data models, component boundaries) don't accidentally foreclose them.

**Coin grades** are an intended future feature within this vision (part of "risk" / "understandable coin assessment" above) — not ruled out. No scoring formula, numerical grade, or safety guarantee exists or is specified yet; see §4.4 and `docs/TOKEN_PAGE_SPEC.md` §4.2 for the current placeholder treatment.

**AstraSol-powered trading automation** and an **AI research chatbot** remain future capabilities. Earlier paid-automation intent is retained; its service model and subscription, usage, transaction or performance-based pricing remain unresolved. AI access/free-versus-paid packaging is explicitly reopened, with no replacement policy selected (see §4.4).

## 3. Boundaries

- Bloom repository is isolated from AstraSol's repository, processes, and terminal sessions. No inspection, import, or refactor across that line.
- Bloom does not duplicate AstraSol-owned intelligence domains (see ownership map below). It mocks what it needs, with visible labeling, until shared infrastructure is authorized.
- Bloom is secondary to AstraSol in attention priority at all times (see `CLAUDE.md` §1).
- Bloom has no custody, no signing, no live trading, no deployment, and no paid services during this phase.
- Designing a Bloom-facing specification for a future shared engine (e.g., developer reputation, bundle/insider) is allowed and useful. Implementing that engine is not authorized by the specification alone — it requires a separate, explicit decision.
- Reuse of a stable AstraSol capability through shared infrastructure is justified only when a genuine second consumer need exists — not preemptively. Components are never prematurely extracted "in case it's useful," and intelligence integration must never automatically expose AstraSol's autonomous trading functionality as a side effect of sharing read-only intelligence. Never copy-paste a parallel implementation instead of sharing (see `CLAUDE.md` §3).

## 4. Component ownership map

### 4.1 Bloom-specific responsibilities (implementation separately gated)

These are Bloom's own responsibility — they don't exist in AstraSol and aren't expected to be shared:

- Token intelligence page UX (layout, states, navigation)
- Human-facing presentation of any intelligence (provenance, freshness, confidence, evidence surfaced to a reader)
- Portfolio views (human-facing, read-only to start)
- Marketplace and launchpad experiences (later phase)
- Mock/provider adapter layer and its UI affordances (loading / unavailable / stale / error states)
- Bloom's own application shell, routing, design system
- Bloom's own community profiles, publishing, groups/discussions/chats, reputation presentation and moderation; early architectural consideration under Option B does not approve their first-release implementation

### 4.2 AstraSol-owned (do not duplicate; consume later via shared layer, when authorized)

These domains are being built and validated inside AstraSol. Bloom must not build parallel versions:

- Discovery
- Market data
- Smart wallet intelligence
- Social intelligence
- Risk / safety intelligence
- Historical / outcome data
- AI / reasoning intelligence
- Temporal intelligence
- Market-regime intelligence

Until a shared "Astra Intelligence" layer is authorized and built, Bloom represents these as clearly labeled mocks behind a stable interface (see §6).

### 4.3 Genuinely new shared capabilities (design later; do not implement yet)

These are plausible future shared engines whose ownership/maturity were unresolved in historical Bloom records; current readiness is not established by this document:

- Developer reputation engine
- Bundle / insider detection engine

Bloom may design *Bloom-facing specifications* for these (what a consumer would need: inputs, outputs, confidence, evidence shape) as a documentation task. That specification work does **not** authorize building the engines themselves. Engine implementation is a separate, explicitly-approved task, and will likely need to be co-designed with AstraSol's needs in mind even if AstraSol isn't the first consumer.

### 4.4 Future AI and automation services — current policy unresolved

The October 1 free-summary/premium-only-Assistant policy is historical and explicitly reopened by the owner on October 19. AI access, models, quotas, prices and free-versus-paid packaging are unresolved; no replacement paywall or free tier is selected. Preserved premium/locked illustrations are historical artifacts. The chatbot and summary remain distinct research experiences, grounded in evidence; the Assistant never trades, signs or activates automation through conversation.

AstraSol-powered automation remains intended, with its service model, access, custody/permissions, timing and subscription, usage, transaction or performance-based pricing unresolved. It requires validated capability and separate explicit integration authority. Community reputation, verified performance and subscription entitlements must remain separate; commercial rank benefits need a later decision. Nothing here authorizes provisioning, billing or implementation.

## 5. Staged roadmap

**2026-10-19 sequencing clarification:** the older stage detail below remains proposed. Under confirmed Option B, account/trader-identity/social foundations are considered during initial product/architecture stages, not postponed entirely to later personalization. Full social operation is not a launch prerequisite. The long-term launchpad includes Solana, Ethereum, BNB Chain, Bitcoin and eventually Bloom's blockchain, with feasibility/support/order unresolved. Its customization sequence is visual artwork/branding/pages/layouts first, separately reviewed token mechanics later. The marketing token, launchpad and actual blockchain are three distinct initiatives, each requiring separate decisions and authority.

### Bloom 0 — Foundation (this deliverable)
Charter, ownership map, decision log, interface strategy. No code, no dependencies, no scaffolding.

### Bloom 0.1 — Token page prototype (specification + wireframe)
A written specification and clearly-labeled static wireframe for the token intelligence page, backed entirely by mock fixtures. No application code, no dependencies, no scaffolding, no live data. **Correction (2026-10-01): this prototype is a design artifact for review, not a launchable product.** A mock-only page, however complete, is not "Bloom 1" — it is the thing Bloom 1 gets reviewed and validated against. See `docs/TOKEN_PAGE_SPEC.md` and `docs/TOKEN_PAGE_WIREFRAME.md`. Readiness gate to enter this stage: Bloom 0 reviewed and approved.

### Bloom 1 — Token Intelligence MVP (live, honest coverage)
A single-token intelligence page for Solana tokens, human-facing, read-only, backed by **genuinely useful, validated live data with honest coverage** — not mocks. "Honest coverage" means every section accurately reflects what live data actually supports; sections without a validated live source stay in an explicit "unavailable" state rather than falling back to a mock that looks real. Which sections get live sources first, which providers, and the integration timing are all **undecided** — this is a separate, explicit decision, not implied by Bloom 0.1 approval. Must clearly distinguish "mocked" (if any mock remains during partial rollout), "unavailable," "stale," and "error" from an actual clean result. Readiness gate to enter this stage: Bloom 0.1 prototype reviewed and approved; live-data scope/source/timing decision made explicitly; no paid/custodial source.

**Proposed development sequence within Bloom 1/2 (confirmed as a recommendation ChatGPT Work is authorized to make; not a license to build engines or alter AstraSol's roadmap):** market/risk clarity first, wallet/developer intelligence second, evidence-grounded AI research third. This governs the order real integration work would be tackled *if and when* authorized — it does not itself authorize integrating anything, and it does not resolve which specific live sources are used or when (still open, see `docs/DECISIONS.md`).

### Bloom 2 — Live data, broader
Extend validated live coverage to additional sections where no AstraSol duplication concern exists and no paid service is required. Readiness gate: Bloom 1 shipped and usable; each additional source identified and approved individually.

### Bloom 3 — Shared intelligence integration
Consume AstraSol-owned domains (§4.2) through the shared Astra Intelligence layer, once AstraSol's data is stable and the user explicitly authorizes sharing. Readiness gate: AstraSol domain in question has cleared its own validation; explicit authorization given; contract versioned and agreed by both sides.

### Bloom 4 — New shared engines
Design and build developer-reputation and bundle/insider engines as genuinely shared capabilities, if still needed. Readiness gate: explicit authorization; demonstrated need from at least Bloom (and ideally a second consumer) that mocks can no longer satisfy.

### Bloom 5 — Expansion
Portfolio, marketplace, launchpad, execution. Each gated individually; execution/custody/signing features require separate, explicit authorization beyond anything implied by earlier stages, per `CLAUDE.md` §8.

A mock prototype at any stage, including Bloom 0.1, is not a launchable live intelligence product — it is a review artifact. Advancing to Bloom 1 requires a separate decision about which real, authorized sources back which sections, not just polishing the mock UI. Conversely, Bloom 1 must not be blocked on every long-term feature being ready — it should ship as a complete, honest experience on whatever validated coverage it actually has, with unavailable sections stated plainly rather than hidden or mocked.

### 5.1 Launch direction (confirmed intent; readiness criteria unresolved)

Intended launch timing: **after** AstraSol is ready and its validated, relevant systems have been integrated into Bloom — not before, and not on mock prototypes alone. Passing AstraSol's V3.0 prospective-validation gate is not, by itself, evidence that AstraSol is complete or that Bloom is ready to launch; the two are separate questions. **Explicit launch-readiness criteria do not yet exist and need to be defined later** — this is recorded as a known gap, not answered here.

### 5.2 Public roadmap graphic (placeholder; not designed)

**Owner design clarification — 2026-10-19:** luxurious, artistic and playful is the confirmed goal. DeGods, y00ts, NFT/digital art and illustrated roadmaps are inspiration; colorful assets can complement restrained surfaces, with stronger art on selected pages and subtle continuity elsewhere. Final palette, font, illustration, effects, motion and exact historical references remain unresolved. No hormone-effect or compulsive-trading requirement is approved.

Confirmed intent: an engaging, illustrated public roadmap, conceptually in the spirit of the kind of roadmap graphic some well-known NFT/crypto projects have used for community communication (the user has referenced "the old DeGods roadmap graphic" as a feel, but has not supplied the actual reference). **Do not guess at or recreate that specific graphic** — the reference is pending from the user. Whatever Bloom eventually ships must be an original design, not a copy. No release dates are promised by this placeholder or by any roadmap artifact until the user provides them. This is a future marketing/community artifact, separate from the engineering roadmap above; no visual design work is authorized yet.

## 6. Interface-first strategy

Because most intelligence Bloom needs either doesn't exist yet or is owned elsewhere, Bloom's early architecture is built around a **stable, versioned contract layer**, not around any specific data source.

### 6.1 Replaceable adapters
Every intelligence domain Bloom displays is accessed through a provider interface with (at minimum) a mock implementation and, later, swappable real implementations. The UI never talks to a specific provider directly — only to the interface. Swapping a mock for a real source should not require UI changes, only a new adapter.

### 6.2 Versioned contracts
Each interface has an explicit version. Contracts are provisional during Bloom 0/1 — expect them to change — but changes are tracked, not silent. Contracts are Bloom's own; they must not force or imply changes to AstraSol's internal data model or APIs. If a future shared contract is needed, it's negotiated explicitly at that time (Bloom 3+).

### 6.3 Required metadata on every intelligence result
Every piece of intelligence surfaced to a user carries, at minimum:

- **Provenance** — which provider/source produced this (including "mock")
- **Freshness** — timestamp of when this value was computed/fetched
- **Evidence** — what underlying facts support the conclusion (not just a verdict)
- **Coverage** — what fraction/aspect of the question this result actually answers
- **Confidence** — how reliable the result is, explicitly, not implied by a clean UI

### 6.4 Required UI/result states
No intelligence result may collapse missing or uncertain data into a "safe"/"clean" appearance. At minimum, every result renders one of:

- **Loading** — fetch in progress
- **Mock** — synthetic, clearly labeled, not real
- **Live** — real data, with provenance/freshness/confidence shown
- **Unavailable** — no data could be obtained (distinct from "checked, found nothing")
- **Stale** — data exists but is past its freshness threshold
- **Error** — fetch/compute failed

"Unavailable" and "stale" are first-class states, not failure modes hidden behind a spinner or a default-safe value.

### 6.5 Risk assessment vs. profitability (hard separation)

Any risk assessment — present or future, including an eventual coin grade — must remain conceptually and visually distinct from any statement or implication about expected profitability. A token can show zero detected risk flags and still be a bad trade, and a token can show serious risk flags while still trading actively; Bloom does not conflate the two. No risk-related field or label may be worded in a way that reads as a profit/return prediction. Where a grade or score does not yet exist (current state, see `docs/TOKEN_PAGE_SPEC.md` §4.2), the assessment area says so explicitly ("Not rated — methodology pending") rather than being left blank or implying "no risk."

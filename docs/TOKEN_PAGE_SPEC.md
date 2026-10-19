# Token Intelligence Page — Specification (Bloom 0.1)

**Owner revision — 2026-10-19, after the recovery snapshot:** [current direction](OWNER_DIRECTION_2026-10-19.md) confirms Home of DeFi and Option B: Intelligence + Social Foundation. Account/trader-identity/social architecture is considered early; exact first-release scope is open. §10's exclusions describe the historical Bloom 0.1 artifact, not a ban on future community functionality. Existing token section order, disclosure behavior, evidence rules, risk flags/coverage and placeholders remain unchanged. **AI access and packaging are reopened:** §12's premium-only label, free-summary wording and locked illustrations record the October 1 design only; no current free tier, paywall, price or quota is selected. §12.6's research-only/no-execution boundary remains durable. HTML/PNG artifacts are preserved unchanged. No implementation is authorized.

Status: **prototype specification for review.** This document specifies a mock-backed design artifact, not a launchable product. Per `docs/DECISIONS.md`, a mock-only page — however complete — is a prototype for review, not "Bloom 1" / the MVP. No live data, no implementation, no dependencies are authorized by this document. See `docs/TOKEN_PAGE_WIREFRAME.md` for the corresponding static wireframes.

Revised 2026-10-01 to incorporate confirmed product direction on audience, visual/interaction direction, the coin-grade placeholder, and development sequence. See `docs/DECISIONS.md` for what's confirmed vs. still proposed vs. still unresolved.

Revised again 2026-10-01 (same day, second pass) to apply approved section order, assessment-placeholder styling, and interaction decisions, plus three review corrections: simulated freshness/timestamps are now explicitly labeled as simulated rather than live; the ambiguous labels "contract verified," "abandoned," and "flagged wallets" have been replaced with defined, evidence-backed labels; and internal organizational terms (e.g., tier groupings) are confirmed as documentation-only and excluded from customer-facing UI text. **These structural and behavioral approvals are not approval of a final visual design** — Bloom's visual quality/personality still requires a separate visual design review.

Corrected again 2026-10-01 (same day, third pass, on review) because the second pass's replacements themselves introduced unapproved methodology: "inactive ≥30d" applied an undisclosed, unapproved inactivity threshold, and "source match" asserted verification semantics (`CONFIRMED`/`NOT CONFIRMED`/`UNKNOWN`) without an approved comparison methodology behind them. §4.4 and §4.6 below now treat both as **unresolved, proposed methodology only** — "source match" always displays "Unavailable — definition pending" in every fixture, and developer-history activity is reported as a factual "last observed activity" (type + timestamp + coverage limitation, or "unavailable") with no inferred active/inactive/abandoned status and no day-count threshold.

## 1. Audience and design intent

Per `docs/FOUNDATION.md` §1.1, Bloom's long-term audience spans experienced traders, beginners, people who want an understandable coin assessment, people who want research/intelligence/trading in one place, future paying automation users, and future premium chatbot users. This page is not designed for one of those groups at the expense of the others.

The response is **progressive disclosure**: an approachable top-level read (what is this, is it trading, is anything flagged) with deeper evidence, per-field provenance, and advanced detail available on demand (expand, drill in) rather than forced on every reader up front. A beginner can read the page and stop at the headline facts; an experienced trader can expand every evidence list without the page being restructured for them.

Fast execution and sub-second market updates are long-term audience expectations this design leaves room for (e.g., fields are structured per-field with their own freshness, not page-level only) — they are **not** implemented, claimed, or implied as current performance in Bloom 0.1 or Bloom 1.

## 2. Core journey

1. **Paste** a Solana token address into a single input.
2. **Identify** — the page resolves the address to a token (name, symbol, basic on-chain facts) or tells the user plainly that it couldn't.
3. **Get the headline read** — identity and a visibly-unrated assessment placeholder, then market and risk clarity, before anything else.
4. **Inspect evidence** — the user scans sections (wallets, developer history, bundle/insider, social, AI research), each answering one plain-language question, each showing *what is actually known* and *where it came from*, expandable to deeper evidence for those who want it.
5. **Understand what's unknown** — for anything not covered, the page says so explicitly rather than implying safety or completeness. No section is allowed to look "clean" because data is simply missing.

The page never recommends an action. It is a reading surface, not a trading surface.

## 3. Visual and interaction direction (provisional, for review)

Confirmed intent: Bloom should feel **exceptionally high quality, aesthetically pleasing, and thoughtfully designed, while also being fun, colorful, and interactive** — not a dry data table, and not a cartoonish toy. Below is a concise, provisional direction; no animation, styling, or component code is implemented at this stage, and nothing here is final.

- **Modular cards, not a spreadsheet.** Each section is a distinct card/tile with its own visual identity (icon, accent), reinforcing that each answers one question, consistent with the information hierarchy in §4.
- **Color carries meaning first, personality second.** Color is used purposefully for state (fresh vs. stale, observation vs. inference, flagged vs. unflagged) before it's used for decoration — "colorful" should not come at the cost of the safeguards in §5/§6. Exact palette is deferred to visual design, not specified here.
- **Progressive reveal as the core interaction (approved 2026-10-01).** Each section's summary — headline fields plus any warning, unavailable, or stale badge — is always visible without expanding anything; only deeper evidence/provenance detail is collapsed by default and reached via an explicit **click/tap, identically on desktop and mobile**. Essential information is never hover-only; hover may offer a supplementary preview on desktop, but tap/click always works and is never required to be preceded by a hover. This neither hides whole intelligence sections nor dumps every detail at once — it implements the progressive-disclosure intent in §1 and the approved default-visibility decision (see `docs/DECISIONS.md`).
- **Micro-interactions signal freshness and confidence**, not just decoration — e.g., a live-updating timestamp ("8s ago"), a subtle transition when a field moves from loading to resolved. **Correction (2026-10-01): any such ticking timestamp or loading animation shown in the wireframe is a simulated illustration only** — this prototype uses static synthetic data, not a live fetch, and the animation must never be presented in a way that could be mistaken for a real-time update. Every value also keeps its explicit "mock" provenance tag regardless.
- **Playful, not childish.** Fun/colorful treatment applies to chrome, iconography, and interaction feedback — not to risk flags, unavailable states, or the assessment placeholder, which stay plain and legible regardless of overall visual theme.
- **No internal labels in customer-facing UI (correction, 2026-10-01).** Organizational terms used in this document to group sections (e.g., tier groupings in §4) are documentation-only — they describe reading/build priority for internal purposes and must never appear as visible text on the page itself.
- **Keyboard focus visibility — intent recorded, not yet verifiable (added 2026-10-01, reconciliation pass).** A static mockup cannot demonstrate focus state. Intended behavior for later implementation: every interactive element (search input, "Go" button, every evidence/read-more toggle, the assessment info icon) must render a visible, non-color-only focus indicator when reached by keyboard, per WCAG 2.4.7. This is a requirement to test once real interaction exists — it is explicitly **not** confirmed by this prototype, and no claim to the contrary should be inferred from the mockups.

Annotated interaction intent for each state/section is marked in `docs/TOKEN_PAGE_WIREFRAME.md` with an `[interaction: ...]` note. These annotations are proposed, not committed.

## 4. Information hierarchy

Sections are grouped into three tiers reflecting the **confirmed development-sequence direction** (`docs/FOUNDATION.md` §5, "market/risk clarity first, wallet/developer intelligence second, evidence-grounded AI research third") — this governs both reading order and the order real integration work would be tackled if and when authorized. Grouping sections this way is a Bloom product/design decision; it does not authorize building any engine or change AstraSol's roadmap. Each section below lists: **user question**, **proposed fields**, **evidence/provenance**, **freshness**, **coverage**, **unavailable states**.

**Field placement key (added 2026-10-01, reconciliation pass):** every proposed field below is now tagged with where it lives, since the wireframe never rendered several of them and a reader couldn't tell whether that was intentional:
- **[summary]** — rendered in the compact card by default, no interaction required. These are the fields the approved wireframes actually draw.
- **[expanded]** — not shown in the default card; available once a reader clicks/taps into that section's evidence. Most fields tagged this way still have no drawn example — the tag records intent, not a drawn example, except where `docs/TOKEN_PAGE_WIREFRAME.md` §8 (added this pass) now provides one.
- **[proposal — placement undecided]** — still a legitimate candidate field per the spec, but neither drawn anywhere nor assigned a placement. Nothing is removed by this tagging; it only makes explicit what was previously ambiguous. One field in this category is flagged as a **material scope choice for the user**, not a default I've picked — see §4.4.

### 4.1 Identity header (always present, not collapsible)

- **User question:** "What token is this, and does this address actually resolve to something real?"
- **Proposed fields:** token name, symbol, full address (+ truncated display) **[summary]**, decimals **[summary]**, total supply **[summary]**, mint-authority status (present/revoked) **[summary]**, freeze-authority status (present/revoked) **[summary]**, network **[proposal — placement undecided; Bloom is Solana-only in this phase, so this is low-value as a headline item and defaults to not shown until there's a second network to distinguish]**, first-seen/deploy timestamp **[summary]**.
- **Vocabulary correction (2026-10-01, reconciliation pass):** both authority fields use exactly two values — **"present"** or **"revoked"** — nothing else. The mockups and an earlier wireframe draft rendered freeze-authority's present-case as "ACTIVE," which is not one of these two values and drifted from Risk's own rendering of the identical fact ("freeze authority present: TRUE") within the same frame. Corrected throughout `docs/TOKEN_PAGE_WIREFRAME.md` and the visual mockups to "PRESENT" / "REVOKED" only.
- **Evidence/provenance:** on-chain account/mint data; provenance tag distinguishes "on-chain" facts from "off-chain registry" facts (e.g., a logo or display name from a token-list registry is a weaker claim than on-chain mint data).
- **Freshness:** timestamp of the on-chain read; on-chain facts here are effectively point-in-time but still carry a `fetched_at`.
- **Coverage:** binary — resolved to a token, or not.
- **Unavailable states:** malformed address → *invalid address* (no fetch attempted); well-formed address with no mint account → *not found*; mint exists but has no metadata anywhere → *resolved, unidentified* (show raw on-chain facts only, say display metadata is unavailable).

### 4.2 Assessment placeholder — "Not rated"

- **User question:** "Is there an overall assessment of this token?"
- **Proposed fields:** a single status field, fixed to `"not_rated"` in Bloom 0.1, displayed as the literal label **"Not rated — methodology pending."** No numeric grade, letter grade, star rating, or colored gauge/meter exists or is specified. **Styling (approved 2026-10-01, option 2):** plain text accompanied by a small info icon — not a status dot, colored indicator, or any icon that could be read as a safety/status signal. Tapping/clicking the icon reveals the explanatory text "No grading methodology exists yet." — a click/tap interaction, not hover-dependent.
- **Evidence/provenance:** none. This placeholder carries no evidence array and no confidence value — there is nothing being claimed, so nothing to cite. It must not be styled as an empty or zero score (e.g., no "0/100," no greyed-out star row) — those would misleadingly imply a methodology exists and simply found nothing.
- **Freshness:** not applicable — this is static copy, not a fetched value, and must not carry a `fetched_at` that implies it was computed.
- **Coverage:** not applicable, for the same reason — "coverage: none" would wrongly imply an attempted-but-failed assessment rather than "no assessment exists yet."
- **Unavailable states:** none beyond the single always-shown "Not rated" state in this phase. This section exists specifically to hold visual and layout space for a future coin-grade feature (`docs/FOUNDATION.md` §2) without inventing one now.
- **Hard constraint:** this placeholder must remain visually and conceptually distinct from the independent Risk flags in §4.4 below, and from any future profitability-related content — see `docs/FOUNDATION.md` §6.5. It answers "is there a grade," not "is this risky" or "is this profitable."

### 4.3 Market information (Tier 1 — market/risk clarity)

- **User question:** "Is this actually trading, and how liquid or volatile is it right now?"
- **Proposed fields:** price (USD) **[summary]**, liquidity (USD) **[summary]**, 24h volume **[summary]**, pool age **[summary]**, holder count **[summary — see placement correction below]**, price change (1h/24h) **[expanded — see `docs/TOKEN_PAGE_WIREFRAME.md` §8.1 for a drawn example]**, market cap and/or fully-diluted valuation **[proposal — placement undecided]**, primary pool/DEX **[proposal — placement undecided]**.
- **Holder-count placement correction (2026-10-01, reconciliation pass):** the spec previously listed "holder count" under both Market and Wallet Intelligence (§4.5) without saying whether that was one field or two, and the wireframe rendered it inconsistently — under Market in the base layout and Scenario A, under Wallet Intelligence in Scenario B. **Holder count (the raw number) now belongs to Market only.** Wallet Intelligence (§4.5) keeps "holder count trend" (the directional indicator) as a distinct field — a trend arrow describing concentration dynamics, not a duplicate of the raw count. Scenario B in the wireframe is corrected to match.
- **Evidence/provenance:** per-field provenance, since price/liquidity/volume plausibly come from different aggregators; each field tagged with its own source.
- **Freshness:** per-field `fetched_at`; a staleness threshold per field type (e.g., price stale after 60s, holder count stale after 1h) — exact thresholds are a later tuning decision, not fixed here. (Per-field freshness also leaves room for the faster update cadence experienced traders eventually expect, per §1, without claiming it now.)
- **Coverage:** partial coverage is expected and normal (e.g., price known, volume unknown) — each field reports its own coverage, not just the section.
- **Unavailable states:** no pool found (token not yet trading anywhere indexed); pool too new for reliable volume; liquidity reported but volume/price feed down (provider error, distinct from no-pool).

### 4.4 Risk (Tier 1 — market/risk clarity)

- **User question:** "What specific, named risk flags are actually present — not a single score, but which ones?"
- **Proposed fields:** mint authority revoked (bool, on-chain observation) **[summary]**, freeze authority present (bool, on-chain observation) **[summary]**, LP locked/burned (bool + %, on-chain observation) **[summary]**, **source match** (see label definition below — replaces the ambiguous "contract verified") **[summary]**, **transfer restrictions** (see label definition below — replaces the former "honeypot/transfer-restriction indicators") **[summary — resolved 2026-10-01, option (a)]**, each as an independent flag with its own evidence.
- **Label definition — "transfer restrictions" (resolved 2026-10-01; approved as a 5th visible Risk flag, option (a) of the prior material scope choice):** intended to state whether a token's transfer function carries restrictions (e.g., a honeypot pattern that blocks sells, a blocklist, a transfer tax) — but **no such analysis is implemented, connected, or approved in this prototype.** Every fixture displays this field as the literal string **"Unavailable — analysis not integrated"** — not a finding, not a bool, not `TRUE`/`FALSE`/`UNKNOWN`. **This string must never be read or styled as implying transfers are unrestricted or that the token is otherwise safe** — it states only that Bloom has not connected any transfer-restriction analysis yet, not that transfers were checked and found clear. No detection logic exists or is authorized by this label. **This field never counts toward `Section.coverage.fields_observed`** (see §8) — its `state` is `"unavailable"`, `value` is `null`, exactly like "source match," and it must be excluded from any "N observed" count the same way.
- **Label definition — "source match" (correction, 2026-10-01, revised same day on review): proposed, unresolved methodology — not approved.** The intended comparison is: the deployed program's on-chain bytecode (the reference being checked) against a specific publicly-published source-code build submitted to a named verification registry (the reference it is checked against). A match, if one could be established, would state only that the deployed bytecode is reproducible from that specific published source build — **it must not be read or styled as implying the code is safe, audited, non-malicious, or that the developer behind it is trustworthy.** However: which verification registry Bloom would actually rely on, what counts as a valid reference build, and what match/no-match thresholds apply are all **unapproved and unresolved** — this paragraph is a proposed definition only, not a decision, and is **not sufficiently established to assert a result**. Accordingly, every fixture in this prototype displays this field as **"Unavailable — definition pending"** (the user's exact specified wording) — no `CONFIRMED`, `NOT CONFIRMED`, or similar value is used anywhere until the user approves an actual verification methodology. Treat any such methodology as unresolved until then.
- **Evidence/provenance:** **AstraSol-owned** (risk/safety intelligence). Mock only in this prototype. **Hard constraint carried from `CLAUDE.md`: this section must never render a single aggregate "safety score," and must never imply "safe" from absence of a flag** — an unresolved flag is shown as unresolved, not as "no risk found." **Risk flags must never be worded or styled as a profitability signal** (`docs/FOUNDATION.md` §6.5) — e.g., "no risk flags" is not phrased as "good buy."
- **Freshness/coverage/unavailable:** every flag independently stateable as observed-true / observed-false / unknown. Fixtures must include at least one "unknown" flag to prove the UI doesn't collapse unknown into safe.

### 4.5 Wallet intelligence (Tier 2 — wallet/developer intelligence)

- **User question:** "Who is holding and moving this token, and does the holder set show any concerning concentration?"
- **Proposed fields:** top-N holder concentration (%) **[summary]**, holder count trend **[summary]**, **wallet labels** (see label definition below — replaces the ambiguous "labeled-wallet flags") **[summary]**, new-wallet inflow rate **[expanded — not yet drawn]**. (Bare "holder count" is removed from this list — see the placement correction in §4.3; it was never a distinct Wallet Intelligence field, just an unresolved duplicate.)
- **Label definition — "wallet labels" (correction, 2026-10-01; replaces "labeled-wallet flags"):** each label asserts one specific, named observed pattern (e.g., "bought within 2 blocks of pool creation — pattern consistent with sniping"), sourced from a named (mock) labeling provider, carrying its own evidence and confidence — never a bare reputational tag like "known sniper" with no stated observation behind it. If no labeling data exists for a wallet, the field reads "no labels available" (unavailable), never a bare "0" that could be mistaken for a clean result.
- **Evidence/provenance:** this domain is **AstraSol-owned** (smart wallet intelligence, per `docs/FOUNDATION.md` §4.2). In this prototype, every field is explicitly provenance-tagged `mock` — this section specifies what Bloom would *display*, not an engine Bloom builds. No real wallet-labeling logic exists or is authorized here.
- **Freshness:** mock `fetched_at` per fixture.
- **Coverage:** fixtures should include partial coverage (e.g., concentration known, wallet labels unavailable) to exercise the UI honestly.
- **Unavailable states:** holder data present but no wallet labels available; holder data itself unavailable (e.g., too many holders to resolve within budget — illustrative only).

### 4.6 Developer history (Tier 2 — wallet/developer intelligence)

- **User question:** "Has whoever deployed this token built tokens before, and how did those turn out?"
- **Proposed fields:** deployer address **[summary]**, deployer wallet age **[summary — see co-presence correction below]**, count of prior tokens deployed **[summary]**, **last observed activity** per prior token (see label definition below) **[summary = rollup, expanded = per-token]**, confidence that these prior tokens are correctly attributed to the same deployer **[summary]**.
- **Deployer address + wallet age co-presence correction (2026-10-01, reconciliation pass):** the wireframe previously showed these as if interchangeable — the base layout showed only the address, Scenario C showed only the age, and no frame showed both. Both are summary-level fields and belong together whenever Developer History resolves; Scenario C is corrected to show both.
- **Label definition — "last observed activity" (correction, 2026-10-01, revised same day on review; retires both "abandoned" and the subsequent "inactive ≥30d" replacement):** a purely factual field, with no inferred status and no threshold-based classification. It states, for a given prior token: (1) the **activity type** last observed on-chain (e.g., "trade," "liquidity withdrawal," "mint/freeze authority change," or "none observed"), (2) the **observation timestamp** of that event, and (3) its **coverage limitations**, stated explicitly (e.g., "reflects on-chain trade and liquidity activity only; does not cover off-chain signals such as social presence or team communication, and does not establish whether the project was deliberately abandoned"). **No "active"/"inactive"/"abandoned" label, and no day-count threshold (e.g., "≥30d"), is applied** — classifying inactivity requires a methodology (what counts as inactive, over what window, with what coverage) that has not been approved. If no activity data can be retrieved for a prior token, the field reads **"Last observed activity: unavailable"** rather than inferring anything. Any future threshold-based classification is explicitly unresolved and requires separate approval before use.
- **Per-token vs. rollup placement (2026-10-01, reconciliation pass):** this field is specified per prior token, but every wireframe frame showed one aggregate line for a deployer with multiple prior tokens, with no indication of how per-token detail would actually appear. Resolved as: the **summary** shows one rollup line — the single most recent activity observed across all of that deployer's prior tokens — and the **expanded evidence** view lists every prior token's own last-observed-activity individually. See `docs/TOKEN_PAGE_WIREFRAME.md` §8.3 for a drawn low-confidence example of this expanded view.
- **Evidence/provenance:** this is a **genuinely new, immature capability** (developer-reputation engine, per `docs/FOUNDATION.md` §4.3 — ownership itself is an open decision, see open Decision 1 in `docs/DECISIONS.md`). Specifying this section's display shape does **not** authorize building a developer-reputation engine. All fixture data is synthetic and invented.
- **Freshness/coverage/unavailable:** same pattern as above; fixtures should include a case where attribution confidence is low enough that the section says so rather than asserting a clean history.

### 4.7 Bundle / insider analysis (Tier 2 — wallet/developer intelligence)

- **User question:** "Does the initial supply distribution show signs of coordinated insider allocation?"
- **Proposed fields:** bundle-detection flag, estimated % of supply in suspected bundled wallets, suspected-bundle wallet count, detection confidence.
- **Evidence/provenance:** ownership of this capability is **explicitly unresolved** — flagged as open Decision 1 in `docs/DECISIONS.md`. This section specifies a plausible Bloom-facing display only. All data is mock/synthetic; no detection logic exists or is authorized. Grouping it near wallet/developer intelligence here is a display-hierarchy choice, not an ownership decision.
- **Freshness/coverage/unavailable:** fixtures should include a "detection inconclusive" case — bundling analysis is probabilistic and should never render as a flat yes/no without a confidence qualifier.

### 4.8 Social context (supporting context)

- **User question:** "What's the social chatter and sentiment around this token right now?"
- **Proposed fields:** mention volume (trend) **[summary]**, sentiment trend **[summary]**, notable mentions (invented handles only) **[summary]**, platform breakdown (e.g., share of mentions by platform) **[expanded — not yet drawn]**.
- **Evidence/provenance:** **AstraSol-owned** (social intelligence). Mock only, clearly labeled; no real scraping/sentiment logic implied.
- **Freshness/coverage/unavailable:** include a case where volume is known but sentiment classification is unavailable (coverage is per-field, not all-or-nothing).

### 4.9 AI research (Tier 3 — evidence-grounded synthesis, shown last)

- **User question:** "Can I get a short synthesized read of the evidence above, without a verdict being invented?"
- **Proposed fields:** short narrative summary, explicit list of cited evidence items (each citation referencing a specific fixture evidence ID from the sections above), confidence qualifier, mock label.
- **Evidence/provenance:** **AstraSol-owned** (AI/reasoning intelligence). Mock only. **Hard constraint: the sample narrative must cite synthetic evidence present in the same fixture, must not produce a buy/sell recommendation, and must not produce an aggregate safety score or profitability claim.** It must stay grounded in the cited evidence and avoid unsupported recommendations of any kind — it summarizes observations and names unknowns; it does not conclude "safe to buy," "good investment," or similar.
- **Freshness/coverage/unavailable:** if underlying sections are partial/unavailable, the narrative must say so (e.g., "developer history unavailable; this summary excludes it") rather than silently omitting.

This section is deliberately last in both reading order and the confirmed development sequence: it synthesizes the tiers above it, so it is designed last and shown last.

## 5. Observation / inference / unknown distinction

Every field and every narrative statement on the page must be classifiable as one of:

- **Observation** — a directly fetched/measured fact (e.g., "mint authority is revoked").
- **Inference** — a derived judgment from observations (e.g., "concentration pattern resembles coordinated bundling, confidence: medium").
- **Unknown** — explicitly not established, for any reason (no data, provider error, low confidence below display threshold).

The AI research section in particular must not blur inference into observation, and must not blur "unknown" into "clean." The assessment placeholder (§4.2) is none of these three — it is explicitly "not yet attempted," which is why it carries its own fixed label rather than being folded into "unknown."

## 6. Page-level states

These apply at the page level and, independently, at the per-section/per-field level:

| State | Meaning | Note |
|---|---|---|
| Loading | fetch/compute in progress | Sections load independently; page isn't blocked on the slowest section. |
| Empty | no address entered yet | Landing state, no fetch attempted. |
| Invalid address | input doesn't parse as a Solana address | Inline validation, no fetch attempted. |
| Not found | valid address, no resolvable token | Distinct from invalid — the address is well-formed but nothing exists there. |
| Partial coverage | token resolved, some sections/fields unavailable | Normal, expected, not an error. Shown per-section. |
| Stale | data exists but is past its freshness threshold | Distinct from unavailable — we have *something*, it's just old. |
| Provider error | a fetch/compute attempt failed | Distinct from unavailable — unavailable means "checked, nothing there"; error means "the check itself failed." |
| Mock | data is synthetic, not live | In this prototype phase, every section is mock — the whole page carries a persistent, prominent banner (see wireframe doc). |

"Unavailable," "stale," and "error" are first-class, visually distinct states — none of them may render as, or be visually confusable with, a clean/complete result.

## 7. Desktop and mobile layouts

Full diagrams and interaction annotations live in `docs/TOKEN_PAGE_WIREFRAME.md`. Summary, reflecting the tiered hierarchy in §4:

- **Desktop:** identity header full-width at top; assessment placeholder as a distinct band directly below identity; then a two-column row pairing market and risk; then an area covering wallet intelligence, developer history, and bundle/insider; then social context; AI research full-width at the bottom as the synthesis section. Mock banner pinned above the header, always visible without scrolling. No internal grouping labels (e.g., tier names) appear as visible UI text — see §3.
- **Mobile:** single column, same order (identity → assessment placeholder → market → risk → wallet intelligence → developer history → bundle/insider → social → AI research). Per the approved default-visibility decision, every section's summary — headline fields plus any warning/unavailable/stale badge — is always visible; only each section's deeper evidence list collapses/expands, via click/tap identically to desktop. No section can be hidden in its entirety. Mock banner pinned at the very top, persists on scroll (sticky).

## 8. Proposed UI-facing data contracts (provisional, not binding)

These are **Bloom-facing, provisional, versioned** shapes for what the UI consumes from any provider (mock or, later, real). They do not implement any intelligence engine, and they do not bind AstraSol to anything — if AstraSol is ever a source, a separate negotiated contract would apply (see `docs/FOUNDATION.md` §6.2, and open Decision 4 in `docs/DECISIONS.md`). **This v0.3 revision is a provisional documentation correction closing schema gaps the interface review surfaced — it is not approval of a production or shared API, and does not resolve any open methodology or ownership question.**

```
# version: ui-contract-v0.3-provisional (Bloom-internal; not shared with AstraSol)
# v0.3 adds: Field<T>.state "unknown" (distinct from "unavailable"); Section.coverage;
#            Section.section_state "complete". All else unchanged from v0.2.

Field<T> = {
  value: T | null,
  state: "loading" | "mock" | "live" | "unavailable" | "unknown" | "stale" | "error",
  provenance: { source: string, kind: "mock" | "live", type: "observation" | "inference" },
  freshness: { fetched_at: ISO8601, stale_after_seconds: number | null },
  coverage: "complete" | "partial" | "none",
  confidence: "high" | "medium" | "low" | null,
  evidence: [ { id: string, description: string } ]   // empty array allowed; required non-empty for any "inference" field
}

Section = {
  section_id: string,
  fields: { [fieldName: string]: Field<any> },
  section_state: "loading" | "mock" | "live" | "unavailable" | "stale" | "error" | "partial" | "complete",
  coverage: {
    summary: "complete" | "partial" | "none",   // mirrors Field<T>.coverage, computed from this section's own fields only
    fields_observed: number,                     // count of this section's tracked fields currently in state "live" or "mock" with a non-null value
    fields_total: number                          // count of this section's tracked fields, period — the denominator
  }
}

Assessment = {
  status: "not_rated",              // only legal value in this phase — no other status is specified
  label: "Not rated — methodology pending",
  methodology_version: null         // reserved for a future grading methodology; must stay null until one is authorized and defined
}

TokenPage = {
  contract_version: "ui-contract-v0.3-provisional",
  address: string,
  identity: Section,
  assessment: Assessment,
  market: Section,
  risk: Section,
  wallet_intelligence: Section,
  developer_history: Section,
  bundle_insider: Section,
  social_context: Section,
  ai_research: Section & { cited_evidence_ids: string[] }
}
```

Notes:
- `confidence` is omitted (null) rather than defaulted to a value — a missing confidence must not silently read as "high."
- `evidence` is required to be non-empty whenever `provenance.type == "inference"`, enforced as a fixture/content rule in this phase (not yet enforced by running code, since none is being written).
- `Assessment` intentionally has no `evidence`, `freshness`, or `confidence` fields — adding them now would imply a methodology that does not exist. Extending this shape to a real grade is future work, unresolved (see `docs/DECISIONS.md`).
- **`state: "unknown"` vs. `state: "unavailable"` (added 2026-10-01, reconciliation pass):** these are deliberately different, and the distinction is about *why* `value` is null, not about freshness or the data pipeline. `"unavailable"` means Bloom had no way to even attempt an answer for this field (no methodology, no source, no coverage — e.g., "source match," which has no approved verification methodology at all). `"unknown"` means a check was made and the fact itself could not be resolved from the data Bloom has (e.g., a lock-status flag that doesn't exist in a clear binary form for a given pool type). Both keep `value: null` and both must render as visually distinct from a clean/resolved result (§6) — this schema change only gives the UI a principled, contract-driven way to choose between the two renderings ("UNKNOWN" vs. "Unavailable — reason") instead of an ad hoc per-field styling choice. **It does not define what makes any specific field "unknown" vs. "unavailable" — that remains a case-by-case, often methodology-dependent judgment (e.g., "source match" stays "unavailable" per §4.4; nothing here reopens that).**
- **`Section.coverage` (added 2026-10-01, reconciliation pass):** makes explicit what the wireframe was already displaying (e.g., "coverage: COMPLETE," "3/4 flags observed") without any contract backing. `fields_total` is a fixed denominator — the count of fields *this section tracks for this token* — and `fields_observed` counts how many of those actually resolved. **`coverage.summary: "complete"` means every field this section tracks resolved; it is a statement about this section's own field count, nothing more. It does not mean the token is fully understood, that no risk exists, or that fields outside this section (or not yet tracked at all) are accounted for.** The same caution applies to `section_state: "complete"` wherever it's shown.

### 8.1 Fixture requirements

For Bloom 0.1, fixtures are static JSON/Markdown documents (not executable code) illustrating the contract above for each of the three required scenarios (§9). Each fixture must:
- Set every field's `provenance.kind` to `"mock"`.
- Include at least one `"unavailable"`, one `"stale"`, and one `"partial"` section-state across the full set of three fixtures (not necessarily all in one).
- Use only invented token names, invented wallet addresses/labels, and invented deployer identities — never a real project, developer, or wallet.
- Give the AI research section's `cited_evidence_ids` values that actually match `evidence[].id` values present elsewhere in the same fixture.
- Set `assessment.status` to `"not_rated"` in every fixture, with no variation.

## 9. Required illustrative scenarios

1. **Broad mock coverage** — most sections resolve with reasonably complete, confident mock data. Used to review the "good case" layout.
2. **Sparse coverage** — several sections (e.g., developer history, bundle/insider) are `unavailable`; the page must visibly communicate what's missing without implying those areas are clean.
3. **Stale/conflicting evidence** — at least one section shows `stale` data, and at least two fields across sections show mutually suggestive-but-not-conclusive signals (e.g., high holder concentration but mint authority revoked) to check that the AI research section expresses nuance rather than collapsing to a verdict.

## 10. Explicit non-goals (out of scope for Bloom 0.1)

No accounts, watchlists, alerts, portfolio, execution, buy/sell actions, marketplace, or launchpad UI. No aggregate safety score anywhere on the page. No numeric grade, letter grade, star rating, or scoring formula of any kind — the assessment area is fixed to "Not rated — methodology pending." No implementation of any intelligence engine (wallet, developer-reputation, bundle/insider, social, risk, AI). No live data integration. No animation or interaction implementation (annotations only). No dependencies or scaffolding.

## 11. Acceptance criteria for reviewing the prototype

A reviewer should be able to confirm all of the following from the spec + wireframe together:

- [ ] Every section states a single plain-language user question.
- [ ] Every section's fields each carry provenance, freshness, coverage, and confidence (or explicit null confidence) — not just a section-level label.
- [ ] No section or field renders "unavailable" or "unknown" in a way that could be mistaken for "safe" or "clean."
- [ ] All eight page/field-level states (loading, empty, invalid address, not found, partial coverage, stale, provider error, mock) appear somewhere across the three required scenarios (§9) and/or the pre-resolution micro-states (`docs/TOKEN_PAGE_WIREFRAME.md` §3) — **corrected 2026-10-01**: the earlier wording ("in at least one of the three required scenarios") didn't match the wireframe's own deliberate choice to draw 5 of the 8 states only in §3, outside the three scenarios; the requirement was always that all 8 be demonstrated somewhere, not that each scenario be self-contained.
- [ ] The mock banner ("MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING") is visible without scrolling on both desktop and mobile, in all three scenarios.
- [ ] AI research narrative cites specific fixture evidence IDs, is labeled mock, stays grounded in cited evidence, and contains no buy/sell recommendation, no aggregate safety score, and no profitability claim.
- [ ] Risk section shows independent flags, not a single composite score, includes at least one "unknown" flag in at least one scenario, and is visually distinct from the assessment placeholder.
- [ ] The assessment area reads exactly "Not rated — methodology pending" in every scenario, with no numeric/letter/star treatment and no implied score.
- [ ] Risk-related content is never worded or styled as a profitability signal.
- [ ] The page demonstrates progressive disclosure: headline facts visible at rest, deeper evidence/detail reachable via an explicit interaction, annotated in the wireframe.
- [ ] Visual/interaction direction is annotated in the wireframe as provisional, not implemented.
- [ ] All wallet/developer/deployer identifiers in fixtures are clearly invented, not real.
- [ ] Both desktop and mobile layouts are specified and visually distinct where appropriate (not just a reflow).
- [ ] Data contracts are marked provisional/versioned and explicitly state they do not bind AstraSol.
- [ ] No accounts, watchlists, alerts, portfolio, execution, marketplace, or launchpad elements appear anywhere.
- [ ] No internal grouping/organizational labels (e.g., tier names) appear as visible text anywhere in the wireframe's UI.
- [ ] Any live-ticking timestamp or freshness animation is explicitly marked as simulated, not a live fetch.
- [ ] "Contract verified," "abandoned," "inactive ≥30d," and "flagged wallets" do not appear anywhere; "wallet labels" and "last observed activity" are used instead, each with a stated evidence requirement and an explicit unavailable fallback.
- [ ] "Source match" renders as "Unavailable — definition pending" in every fixture and scenario — no `CONFIRMED`/`NOT CONFIRMED`/`UNKNOWN` value is used, since no verification methodology is approved.
- [ ] "Last observed activity" never classifies a prior token as active/inactive/abandoned and never applies a day-count threshold; it reports only an activity type, an observation timestamp, and stated coverage limitations, or "unavailable."
- [ ] Essential information (evidence, provenance, source, the assessment explanation) is reachable via click/tap identically on desktop and mobile, never hover-only.
- [ ] Every section's summary — including risk flags and any warning/unavailable/stale badge — is visible without expanding anything; only deeper evidence detail is collapsed by default; no section is hidden in its entirety and no section dumps every detail open by default.
- [ ] The assessment placeholder uses plain text plus an info icon only — no status dot, color, or icon that could imply a safety/status signal.
- [ ] Risk shows exactly five independent flags, including "Transfer restrictions," which reads exactly "Unavailable — analysis not integrated" in every fixture — never a bool, never styled as implying transfers are unrestricted or the token is safe, and never counted in any "N observed" coverage total.
- [ ] Every proposed field in §4 is tagged **[summary]**, **[expanded]**, or **[proposal — placement undecided]**; no field was silently dropped or silently promoted to the visible summary in this pass.
- [ ] Freeze-authority status renders as exactly "present" or "revoked" (case styling aside) everywhere it appears — Identity and Risk never use two different words for the same fact.
- [ ] Holder count appears only under Market; Wallet Intelligence shows holder count *trend*, never a second raw count.
- [ ] At least one expanded-evidence view is drawn showing a field's relationship to its source, observation time, coverage, and confidence (`docs/TOKEN_PAGE_WIREFRAME.md` §8.1).
- [ ] At least one drawn example shows an AI Research citation opening the specific evidence entry it cites (`docs/TOKEN_PAGE_WIREFRAME.md` §8.2).
- [ ] At least one drawn example shows a present-but-LOW developer-history attribution confidence, not just MEDIUM/HIGH or whole-section-unavailable (`docs/TOKEN_PAGE_WIREFRAME.md` §8.3).
- [ ] At least one drawn example shows Social Context with mention volume known but sentiment unavailable at the field level, not the whole section marked unavailable (`docs/TOKEN_PAGE_WIREFRAME.md` §8.4).
- [ ] Contrast ratios and tap-target sizes for interactive/caption elements are validated against their actual applicable threshold (WCAG AA 4.5:1 for normal text; 24×24 CSS px for tap targets) rather than against stricter conventions not required at this stage; ratios/targets at or above the threshold are treated as passing, with thin margins noted rather than "fixed."
- [ ] Keyboard focus-visible behavior is recorded as unverifiable from a static mockup, with intended behavior specified for later implementation testing, rather than asserted as already met.

## 12. Premium Bloom Assistant (new capability — confirmed product direction, specification + static design only)

**Historical section; access policy superseded 2026-10-19.** The Assistant capability and research-only behavior remain intended; premium-only access and the free-summary split below are historical. Current access, model, quota, price and packaging choices are open under [owner direction](OWNER_DIRECTION_2026-10-19.md). This notice applies to §§12.1–12.9 without redesigning the preserved static states.

**Status: this is a new product capability being specified for the first time, 2026-10-01. Nothing in this section is implemented. No conversational logic, no AI model integration, no entitlement system exists or is authorized by this document.** The capability is confirmed as product direction (a premium, page-aware research assistant, available on the token page, the main page, and future major surfaces) — but that confirmation is an ambition statement, not a claim of present capability. The assistant must not claim omniscience, guaranteed availability, or validated predictive ability.

### 12.1 What it is

A conversational research assistant, accessible from a persistent entry point, that understands the page the user is currently on (starting with the token intelligence page) and can answer follow-up questions, compare tokens, and explain the page's own assessment — grounded in the same evidence model as the rest of Bloom (provenance, freshness, coverage, confidence). It is premium-only. It is **not** a replacement for the existing AI Research section (§4.9), which remains the page's free, always-visible summary — see §12.7.

### 12.2 Historical-comparison capability ("find coins that started like this one")

- The assistant must **state or ask for** what "started like this" means before answering — it may propose a default interpretation (e.g., "comparing initial liquidity within the first 24h of trading, ±30%, plus matching mint/freeze-authority pattern") but must say explicitly what comparison period and criteria it used, not answer silently against an undisclosed definition.
- Available historical coverage must be disclosed as part of the answer (e.g., "coverage: partial" or naming what data this prototype's mock fixtures actually contain) — not implied to be comprehensive.
- **If fewer matches meet the stated criteria than requested, the assistant returns fewer — it never pads a list to reach a round number like 10.** It never invents a token, a historical record, or a similarity that isn't grounded in actual (mock, in this prototype) evidence.

### 12.3 Grading capability ("grade this coin 1–100")

A 1–100 grade is confirmed as an **intended future feature** — what it measures and how it's calculated are explicitly **unapproved product decisions**, unchanged by this section. In this prototype and until a methodology is approved:
- The assistant must respond with the same placeholder the page itself shows: **"Not rated — methodology pending."**
- **It must not invent its own ad hoc scoring system**, numeric or otherwise, and **must not contradict the page's own assessment placeholder** (§4.2) by producing a number, letter, or star rating when asked directly for one.
- It may still explain the underlying evidence (the same observations/inferences/unknowns the page already shows) — refusing to invent a score is not refusing to engage with the question.

### 12.4 Opinion capability ("what do you think of this coin?")

- Must distinguish, explicitly, between: **factual observations** (e.g., "mint authority is revoked"), **interpretations/inferences** (e.g., "this pattern is consistent with coordinated bundling"), **risk assessments** (named, independent flags — never an aggregate score, per §4.4's hard constraint), and **profitability predictions** (which the assistant **does not make**, under any framing — no "this looks like a good buy," no implied price direction).
- Every answer discloses the freshness and coverage of what it's drawing on, and flags uncertainty rather than rounding it away.

### 12.5 Evidence, sourcing, and shared-intelligence boundaries

- Every substantive answer cites its evidence (mirroring the page's own `evidence[]`/citation model, §8) and discloses freshness and coverage gaps — the assistant does not get to assert something the page itself wouldn't be allowed to assert silently.
- **Future, real answers must use validated shared Astra Intelligence where it exists, once authorized** (`docs/FOUNDATION.md` §3/§6) — the assistant is explicitly **not** a mandate to build a duplicate research engine, historical-data store, or comparison/similarity engine. In this prototype, every assistant response is mock, exactly like every other field on the page, and must carry the same mock labeling.

### 12.6 Hard boundary: no execution

The assistant is a research and conversation surface only. **No trade can be placed, no wallet can be signed, and no automation (including any future AstraSol-powered automation) can be activated through it**, in this prototype or as a description of the intended feature. This is a durable boundary, not a prototype-only limitation — if execution is ever connected to Bloom, it does not route through assistant conversation.

### 12.7 Relationship to the existing AI Research section

The AI Research section (§4.9) remains the page's free, always-visible, at-a-glance summary — unchanged by this section. The assistant is where a reader goes for follow-up questions and open-ended exploration beyond that summary. **The entitlement policy for the existing AI Research section is explicitly undecided by this document** — adding a premium assistant must not be read as silently making the existing free summary premium-only. If that's ever proposed, it needs its own explicit decision.

### 12.8 Persistence across surfaces (documented intent only — no additional pages designed)

The entry point (§12.9) is intended to appear consistently wherever Bloom has page-aware context to offer: the token intelligence page (designed in §12.9), Bloom's main/landing page, and future major surfaces (portfolio, marketplace, etc., per `docs/FOUNDATION.md` §5) as they're built. This is a statement of intended persistence, not a design for any page beyond the token page — no main-page or other-surface mockup is included in this round; those are separate, future bounded tasks.

### 12.9 Static design states (see `docs/visual-review/` for the rendered artifacts)

Six states are specified and rendered as static mockups: (1) entry point visible on the token page (desktop + mobile, part of the primary mockups), (2) desktop open panel, (3) mobile open panel, (4) non-premium locked state. All are detailed in `docs/visual-review/VISUAL_CONCEPT.md`. None are interactive; none authorize implementation.

> **Superseded in part, 7 Dec 2026 17:26 (owner decision):** AstraSol is a separate project and no longer the priority or an ownership boundary for Bark; Bark builds its own intelligence and uses AstraSol only through an approved interface, never on the v1 critical path. The "Bloom is secondary to AstraSol", isolation-as-priority and no-duplication statements below are retired. Active rules: root `AGENTS.md` / `CLAUDE.md` and `docs/bark/context/DECISIONS.md`. Kept as history.

# Bloom Decisions

This log distinguishes decisions already approved (from the task brief / ChatGPT Work direction) from decisions proposed here that still need explicit user review. Nothing in the "Proposed" section should be treated as settled.

## Approved (from brief / prior direction)

These are already decided and are reflected in `CLAUDE.md` and `FOUNDATION.md`:

- Bloom is subordinate to AstraSol in priority, always.
- Bloom repo and AstraSol repo are fully isolated from each other.
- Discovery, market data, smart wallets, social intelligence, risk/safety, historical/outcome data, AI/reasoning, temporal intelligence, and market-regime intelligence are AstraSol-owned and must not be duplicated.
- AstraSol's V3.0 validation gate is context only, not a Bloom permission grant.
- Bloom's eventual vision includes discovery, market data, wallet intelligence, developer reputation, bundle/insider analysis, social context, AI research, risk, execution, portfolio, marketplace, launchpad.
- First build focus is a Solana token intelligence experience; launchpad is deferred.
- Mocks must be clearly labeled; missing evidence must never render as a clean/safe result.
- ChatGPT Work owns product direction/architecture/review; Claude Code implements bounded approved tasks.
- No paid services, no deployment, no custody, no live trading, no wallet signing, no key access.
- No dependency installation or scaffolding during this foundation task.
- First post-review task is a token intelligence page specification + labeled mock wireframe — not implementation.

## Proposed — needs your review

These are judgment calls made while drafting the foundation docs. Flagging them explicitly rather than treating them as settled:

1. **Bundle/insider analysis placement.** The brief lists "bundle/insider analysis" both as part of Bloom's eventual vision (§5) and implies it's immature/shared (§ ownership map instruction). I placed it in the "genuinely new shared capabilities" bucket (§4.3 of FOUNDATION.md) alongside developer reputation, rather than treating it as AstraSol-owned risk/safety intelligence. Reasoning: bundle/insider detection isn't explicitly listed in the AstraSol-owned domain list, but it's adjacent to risk/safety. **Needs your confirmation**: is bundle/insider analysis (a) a new shared engine to design later, (b) actually a facet of AstraSol's existing risk/safety work and thus off-limits entirely for now, or (c) something Bloom can build standalone without AstraSol overlap?

2. **Staged roadmap granularity (Bloom 0–5).** I split the roadmap into six stages with explicit readiness gates. This is a proposed structure, not a specified one — the brief asked for "an early useful MVP, explicit readiness gates, and later expansion" but not a specific number of stages. Open to collapsing or renaming stages if you have a different shape in mind.

3. **Bloom 2 ("live data, narrow") scope.** I proposed that the first non-mock data Bloom integrates should be public market data / public token metadata, as low-risk and non-duplicative. This is a guess at sequencing, not a decision — the actual first live source should be chosen by you when Bloom 1 is done.

4. **Interface contract ownership during Bloom 3.** I wrote that shared contracts with AstraSol get "negotiated explicitly at that time." This defers the hard design question (who defines the contract shape, Bloom or AstraSol or a new shared layer) rather than answering it. Flagging that this is unresolved, not resolved.

5. **Next task framing.** Per the brief, I'm recommending the token intelligence page spec + labeled mock wireframe as the next task (documentation/spec only, no implementation). **Resolved 2026-10-01: approved, solely for the Bloom 0.1 scope below.** Superseded by the entry under "Approved — 2026-10-01" and no longer open.

## Approved — 2026-10-01 (Bloom 0.1, narrow scope)

- Foundation operating rules (`CLAUDE.md`) approved in full.
- **Bloom 0.1 authorized**: `docs/TOKEN_PAGE_SPEC.md` and `docs/TOKEN_PAGE_WIREFRAME.md` — specification and static, clearly-labeled mock wireframes only. No application code, dependencies, scaffolding, or live data integration. Decision 5 above is approved **only** for this scope, not as a general green light for implementation.
- **Foundation correction**: a mock-only token page, however complete, is a prototype for review — not a launchable live intelligence MVP. `docs/FOUNDATION.md` §5 has been corrected: the former "Bloom 1 — Token Intelligence MVP" description (which said the MVP ships on mocks alone) was wrong. The roadmap now has a separate **Bloom 0.1** stage (prototype spec/wireframe, mock-only, review artifact) ahead of **Bloom 1** (the actual MVP, which requires genuinely useful, validated live data with honest coverage). Bloom 1's exact live-data scope and integration timing are explicitly **not** decided by this approval — see open Decision 3 below, which this correction sharpens but does not resolve. No live data is to be integrated now.
- This approval does not touch, loosen, or reinterpret any priority, isolation, non-duplication, or spending constraint in `CLAUDE.md`. AstraSol was not accessed, inspected, or modified in the course of this work.

## Still explicitly open (not resolved by the above)

Decisions 1–4 above remain open and are **not** resolved by the 2026-10-01 approval. Restated for clarity, since Bloom 0.1 work touches adjacent territory without resolving them:

1. **Bundle/insider ownership** — new shared engine vs. facet of AstraSol risk/safety vs. Bloom-standalone. `docs/TOKEN_PAGE_SPEC.md` §4.7 treats this as undecided and mock-only; it does not take a position.
2. **Roadmap stage granularity** — the Bloom 0–5 structure (now including 0.1) remains a proposal, not a specified shape.
3. **First live-data scope/source/timing for Bloom 1** — explicitly undecided, per the correction above. Bloom 0.1 does not prejudge this.
4. **Shared-contract ownership for any future AstraSol integration (Bloom 3)** — still unresolved; the provisional UI contract in `docs/TOKEN_PAGE_SPEC.md` §8 is marked Bloom-internal and non-binding on AstraSol specifically because this is open.

---

## Confirmed product direction — 2026-10-01 (second revision)

Explicitly confirmed by the user this round, not proposed by Claude Code. Reflected in `docs/FOUNDATION.md` and `docs/TOKEN_PAGE_SPEC.md`/`docs/TOKEN_PAGE_WIREFRAME.md`:

- **Audience**: Bloom's long-term audience is everyone in memecoins (experienced traders, beginners, assessment-seekers, all-in-one-tool seekers, future AstraSol-automation payers, future AI-chatbot premium users) — not one segment. Response is progressive disclosure (approachable overview, deeper detail on demand). `docs/FOUNDATION.md` §1.1.
- **Quality/personality**: Bloom must feel exceptionally high quality, aesthetically pleasing, thoughtfully designed, and also fun/colorful/interactive. `docs/TOKEN_PAGE_SPEC.md` §3.
- **Coin grades**: an intended future feature, not permanently ruled out. For Bloom 0.1, the page shows only a static "Not rated — methodology pending" placeholder — no scoring formula, numeric grade, or safety guarantee invented. Risk assessments remain distinct from expected profitability. `docs/FOUNDATION.md` §6.5, `docs/TOKEN_PAGE_SPEC.md` §4.2.
- **Development sequence**: market/risk clarity first, wallet/developer intelligence second, evidence-grounded AI research third — a Bloom product-sequence recommendation ChatGPT Work is authorized to make, reflected in the page's tiered information hierarchy. This is **not** permission to build intelligence engines or to change AstraSol's roadmap; real integrations still depend on validated capability availability. `docs/FOUNDATION.md` §5, `docs/TOKEN_PAGE_SPEC.md` §4.
- **Launch direction**: Bloom is intended to launch after AstraSol is ready and its validated, relevant systems have been integrated into Bloom — not on mock prototypes, and not merely because AstraSol clears its V3.0 gate (clearing that gate is not evidence AstraSol is complete or Bloom is launch-ready). Explicit launch-readiness criteria are recorded as needing future definition. `docs/FOUNDATION.md` §5.1.
- **Shared-infrastructure reuse discipline**: reuse of a stable AstraSol capability is justified only by genuine second-consumer need, never preemptive extraction, and intelligence sharing must never automatically expose AstraSol's autonomous trading functionality. `docs/FOUNDATION.md` §3.
- **Future paid capabilities**: AstraSol-powered trading automation and a premium AI research chatbot are recorded as intended future paid capabilities. Pricing, packaging, access policy, custody, trading permissions, and timing are explicitly left unresolved pending a separate complete business model from the user. `docs/FOUNDATION.md` §4.4.
- **Public roadmap**: an engaging, illustrated public roadmap is a confirmed future intent, in the spirit of (not a copy of) a graphic the user referenced ("the old DeGods roadmap graphic") without supplying it. Recorded as a placeholder only — exact visual reference pending from the user, final design to be original to Bloom, no release dates promised. `docs/FOUNDATION.md` §5.2.

## Proposed design choices — resolved 2026-10-01 (third pass)

Items 6–8 below were presented for review and are now **approved**, as stated. Item 9 was never a decision requiring approval — the user confirmed it as routine documentation housekeeping.

6. **Section order — RESOLVED: option 1 approved.** Market + Risk first, then Wallet Intelligence / Developer History / Bundle-Insider, then Social Context, then AI Research last. Reflected in `docs/TOKEN_PAGE_SPEC.md` §4 and every frame in `docs/TOKEN_PAGE_WIREFRAME.md`. The internal grouping names used to describe this in documentation (e.g., "Tier 1/2/3") are confirmed documentation-only and do not appear in any customer-facing wireframe text.
7. **Assessment placeholder styling — RESOLVED: option 2 approved.** Plain text with an info icon (ⓘ), reading "Not rated — methodology pending." No status dot, color, or icon that could imply a safety/status signal. Reflected in `docs/TOKEN_PAGE_SPEC.md` §4.2 and every Assessment band in the wireframe.
8. **Evidence interaction — RESOLVED: option 1 approved, with an added constraint.** Click/tap to expand, consistently on desktop and mobile. The user added: essential information must never depend on hover. The wireframe's hover-dependent tooltip annotations have been removed/converted to click/tap; hover may still supplement with a preview on desktop but is never required.
8a. **Default visibility — RESOLVED: custom option approved (neither of the two originally offered).** All section summaries — headline fields, independent risk flags, and any warning/unavailable/stale/coverage badge — are visible without expanding anything. Only each section's deeper evidence list is collapsed by default. This approves neither hiding entire intelligence sections nor displaying every detail at once. Reflected throughout the wireframe; sections no longer have a whole-section collapse control, only a per-section evidence toggle.
9. **UI contract version bump — not a decision; confirmed routine.** The user confirmed the `v0.1` → `v0.2-provisional` bump for the `Assessment` block is documentation housekeeping, does not approve a shared API, and imposes no requirement on AstraSol. No further action needed.

## Review corrections applied — 2026-10-01 (third pass)

Three corrections requested by the user, now applied across `docs/TOKEN_PAGE_SPEC.md` and `docs/TOKEN_PAGE_WIREFRAME.md`:

- **Simulated freshness labeled as simulated.** Every live-ticking "Xs ago" / "Xmin ago" value and loading/fade-in animation in the wireframe is now explicitly marked (with a `*` footnote and prose) as a simulated illustration of future behavior — static synthetic data, not a live fetch. This sits alongside the existing per-value "mock" provenance tag, not instead of it.
- **Ambiguous labels defined or replaced.** "Flagged wallets" → **wallet labels** (each an evidence-backed observed pattern from a named source, or "no labels available" rather than a bare "0"). "Contract verified" and "abandoned" were also replaced in this pass, but **both replacements themselves introduced unapproved methodology and required a further correction** — see "Correction to the correction" below. Full definitions are in `docs/TOKEN_PAGE_SPEC.md` §4.4–§4.6; corrected labels appear throughout the wireframe.
- **Internal organizational labels kept out of customer-facing wireframes.** "Tier 1/2/3" and similar grouping names are confirmed as documentation-only (used in the spec's prose and the wireframe's explanatory notes) and do not appear as rendered UI text in any frame.

**Scope note, as the user stated explicitly:** these approvals settle page structure and disclosure behavior. **They are not approval of a final visual design** — Bloom's premium, playful visual quality (color, type, iconography, motion) still needs a separate visual design review, not yet conducted.

## Correction to the correction — 2026-10-01 (fourth pass, on review)

The user flagged that two of the third pass's own label replacements silently introduced unapproved methodology — the exact problem the corrections were supposed to eliminate. Both are now fixed in `docs/TOKEN_PAGE_SPEC.md` (§4.4, §4.6) and `docs/TOKEN_PAGE_WIREFRAME.md` (every base layout and all three scenarios):

- **"Source match" no longer asserts `CONFIRMED` / `NOT CONFIRMED` / `UNKNOWN`.** The spec now explicitly defines the intended comparison — the deployed program's on-chain bytecode against a specific publicly-published source build submitted to a named verification registry — and states plainly that a match would establish only bytecode-to-source reproducibility, **never safety, an audit, or a trustworthy developer identity.** Because which registry, which reference build, and what match criteria Bloom would actually use are **not approved**, every fixture now displays this field as **"Unavailable — definition pending"** (the user's exact wording), unconditionally, in every scenario. The comparison definition in the spec is a proposed, unresolved methodology — not a decision.
- **"Inactive ≥30d" is retired.** It applied an inactivity threshold that was never approved. Developer History now reports a purely factual **"last observed activity"**: an activity type (e.g., "trade," "liquidity withdrawal," "none observed"), an observation timestamp, and explicit coverage limitations (what on-chain data this does and doesn't cover) — or "unavailable" if nothing can be retrieved. No active/inactive/abandoned status is inferred, and no day-count threshold is applied.

**Any methodology for either field — a verification registry/reference/match criteria, or an inactivity threshold — remains explicitly unresolved** until the user separately approves it. This is a correction to the labeling/documentation itself, not a new product decision, and does not touch architecture, live-data, launch-readiness, or business-model items (still untouched below). Final visual design also remains unapproved, unchanged from the prior pass.

## Tab 5 / Tab 6 review reconciliation — 2026-10-01 (fifth pass)

Tab 5 (`docs/reviews/TAB5_VISUAL_REVIEW.md`) and Tab 6 (`docs/reviews/TAB6_INTERFACE_REVIEW.md`) completed bounded reviews per `docs/PARALLEL_WORK.md` and are now paused; both files are preserved exactly as delivered. Tab 4 (this session) reconciled their findings — consolidating duplicates, verifying claims against source where checkable, and applying only objective, bounded corrections. No reviewer suggestion was treated as automatically approved.

### Findings fixed (verified defects, corrected)

- **Freeze-authority vocabulary.** Tab 5 (OBS-6) and Tab 6 (§1.5) independently flagged the same defect: Identity rendered "ACTIVE" while Risk rendered the identical fact as "present: TRUE" in the same frame, and the spec's own vocabulary is "present/revoked." Corrected to "PRESENT" everywhere — `docs/TOKEN_PAGE_SPEC.md` §4.1, `docs/TOKEN_PAGE_WIREFRAME.md` (base layout), and both mockup PNGs.
- **Observation qualifier dropped on mobile.** Tab 5 (OBS-5): the mobile mockup silently dropped "(obs.)" from both authority badges, present on desktop. Restored on mobile for both mint and freeze authority.
- **Holder count shown in two places.** Tab 6 (§1.4): the spec listed "holder count" under both Market and Wallet Intelligence without saying whether that was one field or two, and the wireframe rendered it inconsistently (Market in the base layout/Scenario A, Wallet Intelligence in Scenario B). Resolved: holder count belongs to Market only; Wallet Intelligence keeps "holder count trend" (a distinct, non-duplicate field). Scenario B corrected to match. `docs/TOKEN_PAGE_SPEC.md` §4.3/§4.5.
- **`unknown` vs. `unavailable` had no contract representation.** Tab 6 (§1.1): the wireframe visually distinguishes "LP locked: UNKNOWN" from "source match: Unavailable," but `Field<T>.state` had no `"unknown"` value — both collapsed onto `"unavailable"`. Added `"unknown"` as a distinct state, defined as "a check was made but the fact itself couldn't be resolved," vs. `"unavailable"` meaning "no way to even attempt an answer." Does not define which specific fields are "unknown" vs. "unavailable" — that stays case-by-case. `docs/TOKEN_PAGE_SPEC.md` §8 (contract bumped to `v0.3-provisional`, still non-binding documentation only, not a production/shared API).
- **Section-level coverage had no contract backing.** Tab 6 (§1.2): the wireframe displays "coverage: COMPLETE" and "3/4 flags observed" with no corresponding `Section` property, and `section_state` didn't even include `"complete"` as a legal value. Added `Section.coverage {summary, fields_observed, fields_total}` with an explicit denominator, and added `"complete"` to `section_state`. Explicit prose added: `"complete"` describes only that section's own tracked fields — it must not be read as complete knowledge of the token or absence of risk. `docs/TOKEN_PAGE_SPEC.md` §8.
- **Several spec fields never appeared in any wireframe frame, with no stated reason.** Tab 6 (§1.3): network, price change, market cap/FDV, primary pool/DEX, new-wallet inflow rate, and platform breakdown were listed in the spec but drawn nowhere. Every field in §4 is now tagged **[summary]**, **[expanded]**, or **[proposal — placement undecided]** so the gap between "proposed" and "drawn" is explicit rather than silent. Nothing was removed from the spec, and nothing was added to the visible mockup cards.
- **Deployer address and wallet age never shown together.** Tab 6 (§1.6): base layout showed only the address, Scenario C only the age. Both are now shown together everywhere Developer History resolves (wireframe and both mockup PNGs).
- **"Last observed activity" specified per prior token, drawn as one aggregate with no explanation.** Tab 6 (§1.7): resolved as summary = rollup (most recent activity across all prior tokens), expanded evidence = full per-token list. Labeled "(rollup)" in every frame and mockup to make this explicit.
- **Two spec-required fixture cases were never demonstrated.** Tab 6 (§1.8): a present-but-LOW developer-history attribution confidence, and a social-context case with volume known but sentiment unavailable at the field level. Both now exist as compact, clearly-labeled supplemental examples — not new scenarios or pages — in `docs/TOKEN_PAGE_WIREFRAME.md` §8.3 and §8.4.
- **No frame ever showed an expanded `▸ evidence` state, so the field→source→time→coverage→confidence shape was asserted but never demonstrated.** Tab 6 (§1.9): added one worked example (Market price) in §8.1, plus a worked example of an AI Research citation opening its specific evidence entry in §8.2.
- **Acceptance-criteria wording didn't match the wireframe's own organization.** Tab 6 (§1.10): §11 said all 8 states appear "in at least one of the three required scenarios," but 5 of the 8 are deliberately drawn only in the wireframe's pre-resolution §3, outside the three scenarios. Wording corrected to describe where they're actually demonstrated.
- **Two verified accessibility (tap-target) defects.** Tab 5 (OBS-2, and the ambiguous part of OBS-1): the assessment info icon (16–18px) was clearly below the WCAG 2.5.8 AA 24×24 CSS-pixel minimum, and the evidence-toggle chips' tap height wasn't reliably guaranteed to reach it. Both fixed with sizing/`min-height` changes only — no change to color, font, or visual appearance otherwise. Both mockup PNGs re-rendered.

### Findings reclassified or deferred (not treated as defects)

- **Contrast ratios (Tab 5 OBS-3, OBS-4).** Independently recomputed: field-label text on card surface is 4.54:1; primary button text on the violet gradient end is 4.61:1. Both **pass** the stated WCAG AA threshold (4.5:1) — reclassified from "issue" to "verified pass, thin margin noted." No palette change was made; none is authorized by this pass regardless of margin.
- **Tap-target framing (Tab 5 OBS-1).** The "44px recommended" figure cited is Apple HIG / Material Design guidance, not the applicable WCAG 2.5.8 AA criterion (24×24 CSS px). Reclassified to the correct threshold; see "findings fixed" above for what was actually corrected against it.
- **Keyboard focus-visible state (Tab 5 OBS-11).** Cannot be assessed from a static mockup — reclassified from "cannot verify" to "intended behavior now documented, explicitly marked unverified pending real implementation" (`docs/TOKEN_PAGE_SPEC.md` §3).
- **Only one scenario rendered in the visual mockups (Tab 5 OBS-8).** Correct as stated — the mockups render the base-layout/broad-coverage fixture only; sparse and stale/conflicting states exist in the text wireframe (§5, §6) but not as rendered PNGs. Deferred — out of this pass's bounded scope, which was reconciliation, not new rendering work beyond the four supplemental text examples.
- **Observation/inference qualifier styling (Tab 5 OBS-7), guardrail text size (OBS-9), fixed px units (OBS-10).** Valid observations, but styling/implementation-readiness calls, not contract or content defects — left as-is pending any future visual-design-specific review.
- **All of Tab 5 §B (five subjective proposals) and Tab 6 §4 items not listed under "fixed" above (JSON fixture samples).** Explicitly not applied. These require your approval, not Tab 4's — per your instruction, no reviewer suggestion is auto-approved.

### Material product decision — RESOLVED 2026-10-01 (sixth pass)

- **Transfer restrictions (formerly "honeypot/transfer-restriction indicators") — RESOLVED: option (a) approved.** Added as the 5th visible Risk flag. Renders as the exact literal string **"Unavailable — analysis not integrated"** in every fixture — never a bool, never `TRUE`/`FALSE`/`UNKNOWN`, never styled or worded as implying transfers are unrestricted or the token is otherwise safe. No detection logic exists or is authorized. **This field never counts toward `Section.coverage.fields_observed`** — its `state` is `"unavailable"`, exactly like "source match," and every coverage fraction across the wireframe was recomputed accordingly (e.g., Scenario A's Risk coverage is now "3/5 flags observed," not "3/4"). Reflected in `docs/TOKEN_PAGE_SPEC.md` §4.4, every Risk block in `docs/TOKEN_PAGE_WIREFRAME.md` (base layout, all three scenarios, both platforms), and both primary mockup PNGs (re-rendered).

### Previously deferred visual examples — now produced (sixth pass)

- **Sparse coverage** and **stale/conflicting evidence** are now demonstrated as actual rendered **images**, not just ASCII text: `docs/visual-review/sparse-coverage-example.png` (900×845) and `docs/visual-review/stale-conflicting-example.png` (900×880). Both are compact — a condensed chip layout stands in for the sections the primary mockups render as full cards — and reuse the exact same CSS tokens, typography, and component styling already under review (no new palette, type, or icon-set choice). Both preserve the mock banner, visible warnings/unknowns, coverage limitations, and simulated-timestamp labeling required throughout. See `docs/visual-review/VISUAL_CONCEPT.md` for what's in each.

### Explicitly untouched by this pass

Bundle/insider ownership, "source match" verification methodology, developer-history activity-classification methodology, roadmap stage granularity, first live-data source/scope/timing, shared-contract ownership (Bloom 3), launch-readiness criteria, business model/pricing, and the pending public-roadmap visual reference all remain exactly as open as before. Final visual design (color, type, iconography, motion) remains unapproved — the sixth pass resolved one named material scope choice and produced two supplemental images using the existing, still-unapproved visual direction; it did not advance that direction toward approval. Tabs 5 and 6 remain paused and their review files untouched by this pass, same as the fifth.

## Still unresolved — architecture and live-data (updated)

All four items from the first round remain open (restated above, unchanged in substance). This round adds:

10. **Launch-readiness criteria** — recorded as needed (§5.1 of FOUNDATION.md) but not defined. What specifically must be true of AstraSol's validated systems, and of Bloom's own integration, before "launch" is unresolved.
11. **Business model, pricing, and access policy** for AstraSol-automation and the AI chatbot — explicitly deferred by the user to a separate future message; nothing here should be read as a pricing or packaging decision.
12. **Public roadmap visual reference** — the user's "DeGods roadmap graphic" pointer is a feel, not a spec; the actual reference has not been provided and must not be guessed at or approximated from assumption.

Items 1–4 and 10–12 were explicitly left untouched in this third pass, per the user's instruction — only the page-structure/disclosure-behavior decisions (6, 7, 8, 8a) and the three labeling/simulation corrections were acted on. A separate final-visual-design review (color, type, iconography, motion) also remains outstanding and is not tracked as a numbered item above since it hasn't been scoped yet.

## Seventh pass — 2026-10-01: visual refinement, Bloom Assistant, and four factual corrections

### Confirmed new product direction (from the user, not proposed by Claude Code)

**Premium Bloom Assistant.** A premium-only, page-aware conversational research assistant, intended on the token page, the main page, and future major surfaces. Full capability specification added at `docs/TOKEN_PAGE_SPEC.md` §12, covering: historical-comparison disclosure requirements (must state comparison period/criteria, must return fewer than 10 matches when evidence supports fewer, never invents tokens/records/similarities), the grading placeholder ("Not rated — methodology pending" — the assistant must not invent its own score or contradict the page), the observation/interpretation/risk/profitability-prediction distinction, evidence citation + freshness/coverage/uncertainty disclosure, a mandate to use validated shared Astra Intelligence once authorized rather than build duplicate engines, and a hard no-execution boundary (no trades, wallet signing, or automation activation through the assistant, ever). This is a specification and static design only — no conversational logic, AI integration, or entitlement system exists or is authorized.

### Findings fixed (verified, with evidence)

- **Risk section coverage was never shown in the main cards.** Added an explicit "coverage: N/5 observed" line to every Risk card across the spec-adjacent wireframe (base layout, Scenarios A/B/C) and both primary mockups, computed consistently from the same rule used in the contract (`Section.coverage`, `docs/TOKEN_PAGE_SPEC.md` §8): a flag counts as "observed" only if it resolved to `live`/`mock` with a non-null value — `UNKNOWN` and `Unavailable` flags (including the 5th "Transfer restrictions" flag) never count. Verified counts: base layout 2/5, Scenario A 3/5, Scenario B 2/5, Scenario C 3/5.
- **"HIGH (clean history)" removed.** Confirmed as a real conflation — attribution confidence states only that a wallet is confidently linked to prior deployments, not that those deployments' history is clean. Fixed in `docs/TOKEN_PAGE_WIREFRAME.md` Scenario C and `stale-conflicting-example.html`; replaced with wording that states what HIGH confidence actually establishes and explicitly says it doesn't speak to prior-token outcomes.
- **Scenario C's bundling percentage was mathematically inconsistent with its own top-10 concentration figure.** Verified: if 11 wallets hold 34% of supply under the same denominator/snapshot, the 10 largest of those 11 wallets must hold at least ~31% — which cannot coexist with a stated 22% top-10-concentration-overall (the true top 10 must be ≥ any 10-wallet subset). Changed the bundled figure from ~34% to **~19%** (consistent: any 11-wallet subset summing to ≤22% cannot contradict a 22% top-10 total). The "low concentration vs. coordinated acquisition" tension the scenario exists to demonstrate is preserved — 19% moved by 11 wallets within 90 seconds is still a meaningful coordination signal. Fixed in the wireframe, `stale-conflicting-example.html` (chip + AI Research prose), with all citation markers unchanged.
- **Wallet → Developer History → Bundle/Insider ordering was violated in three places**, not just the two compact examples flagged: Scenario B's desktop wireframe layout and Scenario C's desktop wireframe layout both paired Bundle/Insider before Developer History. All four locations (`docs/TOKEN_PAGE_WIREFRAME.md` Scenario B, Scenario C, `sparse-coverage-example.html`, `stale-conflicting-example.html`) now read Wallet → Developer History → Bundle/Insider → Social, matching the already-approved order.

### Visual refinement applied (approved as part of this bounded pass; still not final branding)

- A proposed Bloom identity (petal-mark + gradient wordmark) now headers both primary mockups, alongside the new assistant entry point.
- All sub-10px captions raised to 10–10.5px minimum.
- Seven emoji section icons replaced with a consistent, self-contained inline-SVG icon set (addresses Tab 5 SUBJ-2's cross-platform emoji-rendering concern) across all four token-page artifacts.
- AI Research card restructured: a short plain-text headline is now the default-visible content; the previously-always-shown dense italic paragraph moved behind "Read full analysis," with both states shown stacked and clearly labeled in the static image for review purposes.
- None of this touches the underlying palette, layout order, or information hierarchy already under review — see `docs/visual-review/VISUAL_CONCEPT.md` for full detail. **Final visual design remains unapproved** — this is a refinement within the same unapproved direction, not a step toward approving it.

### Visual artifacts — updated and new

Updated (factual + visual refinement): `desktop-mockup.png` (1360×1375), `mobile-mockup.png` (390×2370), `sparse-coverage-example.png` (900×845), `stale-conflicting-example.png` (900×880).
New: `assistant-panel-desktop.png` (1360×880), `assistant-panel-mobile.png` (390×850), `assistant-locked.png` (940×590).

### Explicitly left unresolved by this pass

Grading methodology, premium pricing/packaging/access policy, bundle/insider and developer-reputation engine ownership, source-match verification methodology, developer-history activity-classification methodology, shared-Astra-Intelligence integration timing, roadmap granularity, launch-readiness criteria, and the public-roadmap visual reference. The AI Research section's entitlement policy (§12.7) is explicitly **not** made premium by adding the assistant — it stays free and unchanged. Final visual/brand design remains unapproved.

## Blockers

None. This was a documentation-only task with no external dependencies. AstraSol remained in a genuine V3.0 waiting/data-collection period throughout all seven passes, per the user's reports; no AstraSol files, processes, or terminals were accessed or modified. Tabs 5 and 6 completed their bounded reviews and remain paused; `docs/PARALLEL_WORK.md` ownership rules were followed throughout — Tab 4 made all reconciliation edits, Tabs 5/6's output files were read but never modified. The user confirmed 2026-10-01 that an earlier "Tab 1" reference was a typo for Tab 4 (Bloom's coordinator, this session); Tabs 1–3 remain reserved for AstraSol and were not touched.


## Confirmed owner direction — 2026-10-19, after recovery preservation

Source: Charles's explicit documentation-update instruction in this chat; see [OWNER_DIRECTION_2026-10-19.md](OWNER_DIRECTION_2026-10-19.md) for the precise supersession map. The earlier recovery snapshot remains at `0bb590d` / draft PR #5. Earlier entries above are historical; this appendix does not retroactively change their dates or approve assistant suggestions.

| Confirmed intent/sequence | Still unresolved |
|---|---|
| Home of DeFi, starting with Solana memecoins; users across experience/account sizes; earlier discovery/developer/bundle/risk/AI/portfolio/execution/automation/marketplace ambitions retained | Initial live scope/cohort, sources/rights/ownership/validation, shared governance, stack, budget and measurable launch/readiness criteria; “top of market” is ambition, not current performance. |
| **Option B: Intelligence + Social Foundation (D36)** — exceptional Solana intelligence first with early account/trader-identity/future-social architectural consideration | Exact first-release account/social implementation. Full network, advanced communities/ranks/messaging/creator operation need not precede the first useful intelligence launch. This is strategy, not code authority. |
| Community is core: trader profiles, profile posts/thoughts/memes, asset discussions and interest/rank/country/creator groups; no asset ownership prerequisite for discussion | Posting/chat eligibility, limits, roles/moderation, profile/wallet/public-performance identity, privacy/retention, rank progression/maintenance/abuse and benefits (D18/D19/D37–D39). Illustrative names/benefits are not selections. |
| Community reputation and paid subscription are separate; verified performance is distinct | No payment-implied expertise/trust/results; whether ranks grant commercial benefits remains open. |
| Actual future Bloom blockchain; separate pump.fun marketing/community token; long-term multi-chain launchpad including Solana, Ethereum, BNB Chain, Bitcoin and eventually Bloom | Blockchain purpose/model/security/economics/governance/funding/timing; token timing/allocation/utility/treasury/creator-fee policy; launchpad feasibility/support/order/operating model (D32/D40–D43). No chain equivalence or simultaneous delivery promise. |
| Launchpad customization includes **visual customization first, reviewed token mechanics later** | No restriction, tax, vesting, mutable hook or other mechanism selected; reviewed offering remains undefined. |
| Luxurious, artistic, playful identity; DeGods/y00ts/NFT/digital-art/roadmap inspiration | Palette/font/illustration/effects/motion and exact references; no hormone claims or compulsive-trading requirement. |
| DeFi/crypto focus; traditional stock trading excluded | Tokenized stocks/RWAs unapproved; lending/borrowing/staking/liquidity/yield remain prioritization candidates. |

**Explicit supersession:** Home of Memecoins is the historical starting identity; Home of DeFi is the destination. Community is no longer merely a possible marketplace extension. Account/social foundations are considered early under Option B. The former free-summary/premium-only-Assistant access policy is reopened: AI access/models/quotas/pricing/packaging remain unresolved, with no replacement tier/paywall selected. Preserved premium/locked mockups are historical illustrations. Earlier advice to avoid a Bloom token is superseded as product intent by the future pump.fun initiative, not by launch authority. Blockchain/launchpad/marketing token are distinct. The Assistant's no-trading/no-signing/no-automation-activation conversational boundary is unchanged.

**Unapproved recommendations remain unapproved:** D01–D07 and the later five-question recommendations are not accepted by this prompt. Option B above has its own D36 to avoid confusing unrelated option letters. Original IDs D01–D35 remain; D36–D44 record new intent/decision families and their open methods. Automation's service model and subscription/usage/transaction/performance-based pricing remain open. Grading, attribution/developer-history and bundle/insider methods remain open. REA may be evaluated later; no installation/copying/backend-access/savings guarantee is authorized.

**Authority:** bounded documentation only. No fresh AstraSol waiting state asserted; future feature work needs freshly confirmed CONTROL priority and an approved bounded task. No AstraSol inspection/modification, messages to other chats or CONTROL changes. Preserve isolation, no duplicate intelligence, evidence/freshness/coverage honesty, mock labeling, approved token order/disclosure/risk semantics and risk-versus-profitability separation. Historical maturity notes are not current readiness evidence. No application, tools/dependencies, scripts/workflows/infrastructure, integrations, token/contracts/blockchain/funds, workers/automation/parallel implementation, marketing publication, merge or deployment authorized. Commit/push on a dedicated dependent branch and a draft PR are authorized.


## 2026-10-23 — Current planning baseline preserved; Stage A authorized

Owner instruction: “Authorize documentation sync and checkout preparation”. This accepts Stage A as defined in the implementation preflight: preserve the 152-file product-direction tree and approved first-build planning package in a new dependent draft documentation PR based on PR #6; prepare current instruction notices and an isolated local checkout only after approved Git authentication works. Keep PR #5/#6 unchanged and unmerged. No application scaffolding, dependency installation, spending, service startup, messages/resumption of other chats, merge or deployment is authorized.

Read [current owner direction and supersession](OWNER_DIRECTION_2026-10-23.md) and [sync scope](DOCUMENTATION_SYNC_2026-10-23.md). Earlier proposal/status wording is retained as dated evidence, not a reversal of later explicit approvals. Preserve unresolved values rather than inferring them from option numbers. AstraSol and CONTROL remain untouched. This entry records authorization, not completion of a clone or implementation.


## 2026-10-25 — Bark production strategy approved; preflight only

Owner: “Approve the strategy and prepare WORKING”. See [dated approval](bark/APPROVAL-2026-10-25.md) and [current plan](bark/CURRENT-PLAN.json). Preserve the 149-decision register, original source settings and all stated evidence gates. Bark priority supersedes the earlier waiting gate; protected AstraSol/CONTROL resources remain excluded. Launchpad/marketplace move to Phase F. Authorize private documentation transport and read-only WORKING receipt/preflight only; no implementation, installs, spending, merge, deployment or trading.


## 2026-10-25 — full-history handoff correction and bounded Phase A

Owner: “Fix that, then I authorize bounded Phase A in WORKING”; “I did lots of decisions before the 149, remember?”

The 149-item register is a later exercise, not the complete product decision universe. The private full-history supplement supplies exact earlier proposal/approval text, all available prior planning packs, model experiment files and a path map; a separate verified source snapshot preserves the paused Mac scaffold. Original strategy artifacts stay immutable. See [coverage](bark/amendments/2026-10-25-complete-history/HISTORY-COVERAGE.md), [archive receipts](bark/amendments/2026-10-25-complete-history/ARCHIVE-RECEIPTS.json) and [bounded authorization](bark/amendments/2026-10-25-complete-history/PHASE-A-AUTHORIZATION.md). WORKING verifies complete receipt and resolves material Phase-A gaps before implementation. Five-engineering-day checkpoint; $0 new spending; A01–A05 and documentation-only A06; no merge, deployment, protected-project access or Phase B–F authority. Raydium CPMM is added as a reuse candidate with per-repository licensing and qualification, not a production selection.


## 2026-10-25 — latest owner scope and conditional remediation

Current authority: `docs/bark/CURRENT-PLAN.json` and `docs/bark/amendments/2026-10-25-launchpad-first/README.md`. Initial Solana launchpad first; **token discovery/buying/selling marketplace second**; broader Home of DeFi preserved. Historical143 votes/quotes are not overwritten. The **far-future research/tools store** retains formats, seller choices and provisional15%/85% only as planning; never token-trade fees/proceeds haircut or replacement for existing economics. Integrated recovery/support Option2 stays within existing approved user-control/external-execution permissions. Preserve settled funding, settlement, fees, claims and recovery; only true gaps are revisited.

CompensationOption2 evidence-based direct-loss remediation is confirmed **subject to COSTED FUNDING POLICY before public commitments**. No payout, spending, insurance, funds, live operation, deployment or release authorization. Exact first standalone public launchpad checklist must be reconciled to existing approvals; new creator-to-trader/chat/AI subset is a proposal, not permission to cut approved features. Both approved launch paths, existing wallet architecture, claims and support remain. The local Phase-A mock continues under original five-day/$0 caps; old source bodies, archives, review files and visual artifacts remain preserved.


## 2026-10-26 — approved standalone boundaries and transaction-dispute pilot

The [confirmed standalone release boundaries](bark/amendments/2026-10-25-launchpad-first/OWNER-RELEASE-BOUNDARIES-2026-10-26.md) supersede the preceding proposal status for the complete Bark-launched Solana creator-to-trader loop and companion announcements/moderated public project chat/optional AI creation assistance only. Preserve both creation paths, visual studio, existing wallets, claims/support and all wider commitments. The [Configuration A clarification](bark/amendments/2026-10-25-launchpad-first/NET-TARGET-CLARIFICATION-2026-10-26.md) preserves provisional provider-aware net targets and the existing 0.68% curve hypothesis; no final prices or spending authority.

Owner now approves the complete [transaction-dispute Option 2 provisional pilot package](bark/amendments/2026-10-25-launchpad-first/TRANSACTION-DISPUTE-PILOT-2026-10-26.md). One whole-transaction case, preserved support/recovery targets, evidence and reasoned decisions, independent human appeals, and claim-preserving inactive/reopening states are confirmed. The linked document retains all seven owner-approved clauses verbatim. This closes the earlier open dispute-procedure choice; it does not fund or authorize a payment. Evidence-based direct-loss remediation remains subject to a costed funding policy before public commitments. Compensation amounts, funding, payout arrangements, responsible operators and discretionary limits remain unresolved; later planning proposals are not approved. No new implementation, prices, spending, reserves, provider award, release or live-operation authority.


## 2026-10-26 — complete compensation pilot consolidated; next stage remains proposed

Owner explicitly approved the complete compensation Option 2 programme and supplied the [consolidated dispute and compensation provisional pilot](bark/amendments/2026-10-25-launchpad-first/CONSOLIDATED-DISPUTE-COMPENSATION-PILOT-2026-10-26.md). This closes the exact-wording handoff gap without reconstruction. Preserve separate correction/restitution records, attributable direct-loss/reasonable recovery-cost assessment, evidenced shared responsibility, actual-recovery offsets only, explicit valuation/payment terms and claim/payment states. Funding direction is explicitly allocated Bark operating funds, never protected liquidity, user balances, owed rewards or other earmarked funds. Costed funding/reserves/replenishment and designated payment authority precede public commitments. No unlimited promise, numerical cap, deductible, reserve amount or payout deadline is selected; shortfalls cannot erase assessed loss or mark it paid. The earlier dispute pilot remains historical approval evidence. No implementation, payout, spending, insurance/provider selection or legal/production commitment is authorized.

The owner confirms four clarification principles for the [next-stage delivery proposal](bark/phase-a/2026-10-25/proposals/2026-10-26-next-stage/WORKING-FEASIBILITY-RESPONSE.md): independent versus holder-dependent work, explicit offline/dependency boundaries, defined capacity accounting without resetting Phase A, and separate local/simulated/production acceptance and incremental/total costs. The proposal itself is **not activated**. No additional engineering batch, installs, spending or fresh five-day allowance follows; original Phase-A start/cap/stop conditions remain.


## Protection and settlement selection approved on 26 October 2026

Owner instruction: “Choose protection Option 2 and settlement Option 3, with settlement Option 2 as fallback. Prepare the qualification proposal, preserving rights and economics, with no spending or stage activation while WORKING finishes approved work.”

Effective selection:

- Protection Option 2: qualify a restricted liquidity controller using suitable existing protocol components; original enforcement code only if the reuse assessment establishes the need and a separate implementation proposal is authorized.
- Settlement Option 3: qualify segregated earned-fee funding with exact creator claims.
- Settlement Option 2: retain native payment plus an exact funded top-up as the fallback for qualification.
- This selects the qualification direction, not a named supplier, deployed mechanism, new custody permission, final price, funded reserve or implementation stage.
- Candidate A protection rights, Configuration A provisional economics, exact creator entitlements, other owed allocations, supply/net-liquidity targets and recovery rights remain unchanged.
- The owner's agreement with the next-stage refinements preserves the separation of local journal/recovery from admitted offline construction, dependency gates, evidence categories and existing caps. It does not activate that proposal or reset Phase A.

The [qualification proposal](bark/phase-a/2026-10-25/proposals/protection-settlement-2026-10-26/README.md) supplies the proposed evidence and acceptance plan. Historical recommendations remain dated history; this explicit selection governs where they previously described the preferred routes as undecided.


## 2026-10-26 — capable standalone launchpad and both sequencing clarifications approved

Exact owner instruction: “Choose Option 2 and both clarifications. Preserve approved rights and economics, record the package, and have WORKING assess its delivery implications as planning only, without spending or activating a stage.”

The [complete sequencing package](bark/phase-a/2026-10-25/first-release-sequencing/2026-10-26/README.md) resolves the preceding audit's G1–G3. First release includes the approved conditioned orders/ladders/linked stop-loss/take-profit/partial fills, chart families, community/live-performance progression, rank cashback/referrals/claims, free optional creation assistance, qualified Solana charity/holder creator-share controls, and unfunded boost information/nomination/review. Both creation paths, visual studio, wallets and all earlier rights remain. Pro/Max sales, funded campaigns, paper/competition routes and specialist features retain their explicitly later gates. No new order cap or paid execution priority.

Eligible live founding history starts with the standalone release and retains losses, fees, flow-neutral and withdrawn profits; paper starts when its separate approved account is available, with one provisional $10,000 allocation/no qualifying refills. Pilot enrollment is15→30→60 cumulative unique participants, final mix30experienced/15beginners/10creators/5organizers; no recruitment or sessions authorized.

[WORKING's delivery assessment](bark/phase-a/2026-10-25/first-release-sequencing/2026-10-26/DELIVERY-ASSESSMENT.md) is planning judgement, not an approved estimate/budget. The narrow3.5–6-day slice is not the full release; complete programme cost/duration remains unqualified. This selection creates no engineering/qualification queue, install, controller/SDK execution, spending, custody permission, provider award, hiring, funded tests, deployment, merge, publication, release or fresh Phase-A cap. Protection2/settlement3/fallback2 and ConfigurationA/CandidateA remain unchanged.


## 2026-10-26 — hybrid coverage selection and one bounded mechanism/funding planning response

Owner instruction: “Great, prepare the bounded protection-and-settlement proposal and hand off the latest funding overview and coverage approval to WORKING. Preserve approved rights and economics; planning only, with no spending or stage activation.”

The supplied approval separately records: “I agree with Option 2. Consolidate the economics, compensation reserves and operating coverage into one first-release funding and readiness overview, preserving approved decisions without hiring, spending or activating a stage.” Option2 refers specifically to operating coverage: accountable Bark lead, qualified contracted primary/backup incident cover, scheduled support/moderation, specialist access and independent review. It does not select the similarly numbered reserve recommendation, appoint people, fund obligations or set prices.

[One canonical bounded response](bark/phase-a/2026-10-25/proposals/2026-10-26-bounded-mechanism/RESPONSE.md) separates named protocol/client primitives from missing principal/claims enforcement, maps both launch paths and primary/fallback settlement, preserves current scope and rights, and identifies cost/permission gaps. [Exact received source receipt](bark/phase-a/2026-10-25/proposals/2026-10-26-bounded-mechanism/RECEIPT.json) records five preserved texts: three supplied hashes match; two received texts contain literal &gt; markers and differ, while diagnostic HTML-decoded hashes match. Received bytes remain unchanged; no claim of Mac-byte verification.

D/O/W/R/J/C/Q/A amounts, horizon, currency basis and total funding remain unknown. The 38–66 person-week scenario and narrower3.5–6-day proposal retain exclusions and are not GPT calendar/cash estimates. New proposed architecture-review ceilings are permission requests only. No engineering queue restart, cap reset, new agent/task/test, SDK execution, controller implementation, provider/chain call, funds, hiring/outreach/spending, deployment, merge or public release. Stop after the single planning response and documentation checks; AstraSol/CONTROL remain untouched.

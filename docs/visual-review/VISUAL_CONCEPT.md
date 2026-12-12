# Token Intelligence Page — Visual Design Concept (Bloom 0.1, for review)

Status: **one bounded visual-design proposal, for review.** Authorizes design artifacts only — nothing here is implemented, and no application code, dependencies, or scaffolding were created. These visual choices are **not final** until approved.

## Where to find the artifacts

All files are in `docs/visual-review/` inside the Bloom repo:

- `desktop-mockup.png` — static desktop concept (1360×1375), rendered from `desktop-mockup.html`.
- `mobile-mockup.png` — static mobile concept (390×2370), rendered from `mobile-mockup.html`.
- `sparse-coverage-example.png` — compact supplemental example (900×845), rendered from `sparse-coverage-example.html`. Demonstrates the Scenario B fixture ($RUGBUNNY, `docs/TOKEN_PAGE_WIREFRAME.md` §5): an unavailable Market field, all 5 Risk flags with explicit coverage count, and three correctly-ordered (Wallet → Developer History → Bundle → Social) collapsed-to-a-chip sections.
- `stale-conflicting-example.png` — compact supplemental example (900×880), rendered from `stale-conflicting-example.html`. Demonstrates the Scenario C fixture ($MOONKELP, `docs/TOKEN_PAGE_WIREFRAME.md` §6): a stale-market badge with muted field styling, all 5 Risk flags, internally-consistent conflict chips (22% top-10 vs. 19% in 11 bundled wallets — no longer a mathematical contradiction), and the full AI Research synthesis holding that tension.
- `assistant-panel-desktop.png` (1360×880) / `assistant-panel-mobile.png` (390×850) — the Bloom Assistant open-chat state, desktop and mobile. New 2026-10-01.
- `assistant-locked.png` (940×590) — the non-premium locked state for the assistant entry point. New 2026-10-01.
- Matching `.html` sources for every PNG above — self-contained HTML/CSS, no external requests, no JS logic, nothing executable as an application. Open any directly in a browser to inspect at full resolution or re-render.

**How these were produced:** all PNGs were captured from their HTML files using Chrome's built-in headless screenshot mode (`google-chrome --headless --screenshot`), invoking the Chrome binary already installed on this machine. No new software, package, or paid tool was installed; this is a one-off rendering step, not application scaffolding. All files share the same CSS tokens, type, and component system — one visual language throughout, not a new direction per artifact.

## How this maps to the approved spec and wireframes

Content, copy, and data values are carried over directly from the approved `docs/TOKEN_PAGE_SPEC.md` and `docs/TOKEN_PAGE_WIREFRAME.md` base-layout fixture ($WOOFCOIN) — this is a visual skin on the already-approved structure, not a new design:

- **Order preserved:** Identity → Assessment placeholder → Market + Risk → Wallet Intelligence / Developer History / Bundle-Insider → Social Context → AI Research (last). No "Tier" labels appear anywhere in the UI.
- **All section summaries are visible** (headline numbers, risk flags, badges); only deeper evidence is collapsed, shown as an inert "▸ Evidence" chip (not expanded — this is a static mockup, not a working interaction).
- **Warnings/unknowns stay visible, never styled as clean:** "LP locked: UNKNOWN," "Source match: Unavailable — definition pending," and "Transfer restrictions: Unavailable — analysis not integrated" all use the same amber, outlined treatment — visually distinct from the neutral TRUE/FALSE flags — so none of the three reads as "safe." Risk now shows **5** independent flags (Transfer restrictions added 2026-10-01, approved as the 5th visible flag); it is never a bool and is explicitly excluded from any "N observed" coverage count.
- **Assessment band** reads exactly "Not rated — methodology pending" with a plain outlined info icon (i in a circle) — no color, no fill, no gauge.
- **Mock banner** ("⚠ MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING ⚠") is rendered with a caution-tape border top and bottom, pinned at the very top of both mockups.
- **Identity timestamp** is explicitly marked "mock · fetched 0s ago\*", with a footnote spelling out that this is a simulated display, not a live fetch — same asterisk convention used throughout market data.
- **All identities are invented** ($WOOFCOIN, the truncated address, the deployer address, @mock_caller_01) per the approved fixture.

## Colors

Dark, premium base (near-black `#0b0c12`, card surfaces `#181a24`) rather than a bright/light theme — reads as a serious intelligence tool rather than a toy, while leaving room for color to carry meaning on top of it:

- **Violet → teal gradient** (`#8b5cf6` → `#22d3ee`) is the single brand accent — used on the primary button, the token avatar, and the AI Research card's border/top bar (marking it as the page's synthesis moment). Two soft blurred gradient "glow" shapes sit behind the content for a premium, slightly playful depth cue, without touching legibility (cards are opaque over them).
- **Per-card accent hairlines** (a 3px gradient strip at the top of each card) use a distinct hue per content family — teal for Market, violet for Risk, pink for the Wallet/Developer/Bundle row, green for Social — purely as a wayfinding device so the eye can group sections at a glance. This is decorative grouping only; it does not relabel or re-order anything.
- **Amber is reserved exclusively for "not established"** — `UNKNOWN` and `Unavailable — definition pending` are the only elements styled in amber anywhere on the page. Crucially, **TRUE and FALSE risk flags are styled identically to each other** (neutral gray pill, no green/red), because a given boolean can be good or bad news depending on the field — color-coding true=green/false=red would have silently implied a judgment the spec forbids.

## Typography

- **System sans** (-apple-system / Segoe UI stack) throughout, for a clean, fast-reading, native feel — no external font loading, keeping the files fully self-contained.
- **Monospace** (SF Mono / ui-monospace) reserved for data: prices, addresses, flag values, timestamps, evidence citations — gives the page a "trading terminal" credibility cue and visually separates *facts* from *labels/prose*.
- **Italic** is used only for the AI Research narrative — a deliberate, consistent cue that this text is a generated synthesis, distinct from the factual fields around it.

## Visual hierarchy

1. Mock banner (unmissable, framed in caution-tape styling) — always first.
2. Identity (largest type on the page) — establishes what you're looking at.
3. Assessment placeholder — deliberately quiet and plain, so it doesn't compete with or get mistaken for a real signal.
4. Market + Risk, side by side — the two cards given the strongest color accents (teal/violet) and placed first among content, matching the approved "market/risk clarity first" sequence.
5. Wallet / Developer / Bundle-Insider — a visually related trio (shared pink accent, smaller type) placed second.
6. Social Context — single compact row, lowest visual weight.
7. AI Research — full width, distinct gradient border, placed last as the synthesis of everything above it.

## Five intended interactions (annotated, not implemented)

1. **Click/tap "▸ Evidence"** on any card to expand that section's underlying evidence and sources — identical behavior on desktop and mobile, no hover dependency.
2. **Click/tap the info icon (i)** on the Assessment band to reveal "No grading methodology exists yet."
3. **Hover a stat value** (desktop only, supplementary) to preview its source; click/tap always works as the primary path on both platforms.
4. **Click/tap "▸ Read full analysis"** on AI Research to expand the full narrative from its default (headline) state.
5. **Live-ticking freshness label** ("12s ago\*") — intended as a simulated counter in a real build; explicitly marked with an asterisk and footnote here since nothing on this static page actually updates.

## Reconciliation pass (2026-10-01) — accessibility validation and content fixes

`docs/reviews/TAB5_VISUAL_REVIEW.md` reviewed these mockups against the HTML source (not just the screenshot) and computed exact WCAG contrast ratios; `docs/reviews/TAB6_INTERFACE_REVIEW.md` reviewed the spec/wireframe for consistency. Both files are preserved unchanged. What follows is Tab 4's validated outcome, not a re-review.

**Contrast — validated as passing, no palette change made or authorized.** Per the stated WCAG AA threshold (4.5:1 for normal text), both flagged pairs pass:
- Field-label text (`#7d8296`) on card surface (`#181a24`): **4.54:1** — passes, thin margin noted.
- Primary button text (`#0b0c12`) on the violet end of the CTA gradient (`#8b5cf6`): **4.61:1** — passes, thin margin noted; the teal end is 10.8:1.
No color was changed as a result — a ratio at or above its threshold is a pass, and any palette change requires separate approval regardless.

**Tap targets — two verified defects, fixed without changing visual appearance.**
- The assessment info icon was 18×18px (desktop) / 16×16px (mobile) — clearly below the WCAG 2.5.8 AA 24×24 CSS-pixel minimum, not borderline. Fixed: both are now 24×24px, same border/glyph style, same visual weight.
- The evidence-toggle chips' effective tap height was not reliably guaranteed to reach 24px (padding + default line-height made it ambiguous, not clearly failing). Fixed with an explicit `min-height:24px`, same padding/font/appearance otherwise. The earlier review's "44px recommended" framing was a non-WCAG convention (Apple HIG / Material Design guidance) rather than the applicable AA criterion; the 24×24 CSS-pixel minimum is what was verified and targeted.

**Keyboard focus — recorded as unverified, not assessed as passing or failing.** A static PNG/HTML mockup cannot demonstrate focus-visible behavior. Intended requirement (WCAG 2.4.7) is now documented in `docs/TOKEN_PAGE_SPEC.md` §3: every interactive element must show a visible, non-color-only focus indicator once real interaction exists. This is unverifiable here by construction, not a defect in the concept.

**Content corrections (freeze-authority label, holder-count placement, deployer fields, data-contract clarity)** were also applied — see `docs/DECISIONS.md` for the full list and `docs/TOKEN_PAGE_WIREFRAME.md` §8 for new compact supplemental examples (expanded evidence, an AI citation opening its evidence, low developer-history attribution confidence, per-field partial social coverage) the interface review found missing.

**Not applied — subjective proposals, still pending your approval:** both reviews' style/taste suggestions (emoji choice and consistency, section-header type scale, gradient-hue reuse, the pink accent's tone, JSON fixture samples) are listed in `docs/reviews/TAB5_VISUAL_REVIEW.md` §B and `docs/reviews/TAB6_INTERFACE_REVIEW.md` §4. None were applied. Final visual design remains unapproved.

## Transfer restrictions + two new compact examples (2026-10-01)

The material scope choice flagged in the reconciliation pass (whether "honeypot/transfer-restriction indicators" is a visible Risk flag) is now resolved — approved as a 5th visible flag, labeled **"Transfer restrictions,"** rendering as the literal string **"Unavailable — analysis not integrated"** everywhere. Same styling as the existing amber "unavailable" treatment; no new color or component was introduced. Both primary mockups were re-rendered with this flag added (dimensions above reflect the taller Risk card).

The two previously-deferred visual examples (sparse coverage, stale/conflicting evidence) are now produced as actual rendered images — `sparse-coverage-example.png` and `stale-conflicting-example.png` — not just ASCII text. Both reuse the primary mockups' exact color tokens, typography, and component styles (cards, flag pills, the amber "unavailable" treatment, the caution-tape mock banner); the only new CSS is structural (a compact chip layout for collapsed sections, a stale-badge/muted-field treatment, and small alert pills for the stale/conflict banners at the top of the second example) — no palette, typography, or icon-set change. Both are intentionally **compact**: a condensed chip row stands in for Wallet/Developer History/Bundle/Social where the primary mockups use full cards, keeping these supplemental rather than duplicating the full page.

## Visual refinement pass (2026-10-01) — identity, readability, icons, AI summaries

This pass is a proposed visual direction, same as everything above — **not final branding, not approved.**

**A proposed Bloom identity.** A simple abstract mark (four overlapping petal shapes in the existing violet→teal gradient, dark center) paired with a lowercase gradient-text "bloom" wordmark, now anchoring a header bar at the top of every mockup. This gives the product a consistent visual signature beyond the mock banner — one coherent idea, not a full brand system; a real identity project would need its own dedicated review.

**Readability.** Every caption/label below 10px (several were 9–9.5px) is now 10–10.5px minimum across the primary mockups. No other type scale changed.

**Icon consistency.** Tab 5 flagged (SUBJ-2) that emoji section icons render differently across operating systems, undermining a "premium, consistent" look. Replaced the seven section-head emoji (Market, Risk, Wallet, Developer History, Bundle/Insider, Social, AI Research) with a small set of inline monoline SVG icons, colored to match each section's existing accent hue (teal/violet/pink/green) — same visual language, now guaranteed to render identically everywhere, since nothing depends on the viewer's emoji font. The token avatar (🐶) and small inline emoji inside chip labels in the two compact examples were intentionally left as-is — they're illustrative mock content, not navigational icons, and were out of scope for this specific critique.

**AI Research: headline + expandable detail, not a dense italic paragraph.** Tab 5 (SUBJ, readability) and your instruction both pointed at the same issue: the AI Research card previously showed one long italic paragraph by default. Restructured to: a short, plain (non-italic, bolder) one-sentence headline always visible, followed by citations and guardrails, with the full detailed reasoning now behind the existing "Read full analysis" toggle. Since a static mockup can't demonstrate an actual expand interaction, both states are shown stacked in the same image — the collapsed headline first, then a dashed-divider section explicitly labeled "ILLUSTRATIVE — shown after tapping 'Read full analysis'" containing the full original paragraph, so reviewers can see both states without anything being hidden from the review itself.

## Bloom Assistant — static design states (2026-10-01, new)

Per confirmed product direction (`docs/TOKEN_PAGE_SPEC.md` §12), a premium, page-aware research assistant. Four states are designed:

1. **Entry point** — a pill-shaped "Ask Bloom" button with a sparkle icon and a gradient "PREMIUM" badge, placed in the new header bar next to the Bloom wordmark on both primary mockups (`desktop-mockup.png`, `mobile-mockup.png`). Visible to every user regardless of entitlement — the lock only appears after interaction (see state 4).
2. **Desktop open panel** (`assistant-panel-desktop.png`) — a 420px panel docked right, token page content still visible and legible on the left (not obscured), containing: a context indicator ("Chatting about $WOOFCOIN (WOOF)"), a scope toggle ("This token" / "Broader market question") for starting a non-token-specific query, example-question suggestion chips, one labeled synthetic conversation (a user asking for a 1–100 grade; the assistant declines to invent one, points to the page's own "Not rated" placeholder, and cites the Risk section's actual observed/unknown flags instead), and an input row with a footnote restating the no-execution boundary.
3. **Mobile open panel** (`assistant-panel-mobile.png`) — full-screen takeover (the realistic mobile pattern for this amount of content) with a "← Back to $WOOFCOIN" context link, the same scope toggle and suggestions, and a *different* synthetic conversation (a historical-comparison question) demonstrating the "define what 'started like this' means" and "return fewer than 10 if that's what the evidence supports" requirements concretely — the assistant proposes a comparison definition, states coverage is partial, and returns 4 matches rather than padding to 10.
4. **Non-premium locked state** (`assistant-locked.png`) — clicking the entry point without premium access shows a plain lock icon, a one-line value description, a single "Learn more" CTA, and a "Not now" dismiss. No price, no trial length, no plan name anywhere — the footnote states explicitly that pricing/packaging/access policy are undecided and nothing shown is a real offer.

All four reuse the exact same color tokens, typography, icon system, and card styling already in review — no separate visual language for the assistant. Persistence of the entry point on the main page and future surfaces is documented as intent only (`docs/TOKEN_PAGE_SPEC.md` §12.8) — no additional pages were designed.

## What this review does not cover

Per your scope: this is a visual-design concept only. It does not authorize implementation — no conversational logic, no AI model integration, no entitlement/premium system, no application code of any kind. It does not touch AstraSol, does not add any page beyond the token intelligence page (the assistant's persistence on other surfaces is documented intent only, per `docs/TOKEN_PAGE_SPEC.md` §12.8), and does not include the DeGods-inspired public roadmap graphic (still pending the actual reference, per `docs/DECISIONS.md`). Grading methodology, premium pricing/packaging, intelligence ownership, and live integrations all remain unresolved. Colors, type, and spacing above are a concrete starting proposal for your review — not finalized.

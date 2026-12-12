# Tab 5 — Visual Review: Token Intelligence Page Concept

Status: review complete, delivered to Tab 4. This file is Tab 5's sole output; nothing else was edited.

**Inputs reviewed:** `docs/visual-review/desktop-mockup.png`, `docs/visual-review/mobile-mockup.png`, `docs/visual-review/VISUAL_CONCEPT.md`, `docs/TOKEN_PAGE_SPEC.md`. To ground findings in verifiable numbers rather than visual impression, I also read the (read-only, not edited) `desktop-mockup.html` / `mobile-mockup.html` sources to pull exact hex/rgba values and font sizes, and computed WCAG 2.1 relative-luminance contrast ratios directly from those values (alpha-composited against the actual card/page background each color sits on). All ratios below are reproducible from the CSS custom properties in the source files.

No implementation, edits to the mockups/spec, or product decisions are included here, per the task scope and `docs/PARALLEL_WORK.md`.

---

## Summary

The concept matches the approved spec's structure, order, and the hard content-safety constraints well: section order, the exact "Not rated — methodology pending" string, neutral (non-red/green) TRUE/FALSE risk flags, and amber-only "unknown/unavailable" styling all check out against the HTML source, not just the screenshot. The dark, violet→teal, card-based direction reads as premium and matches the "fun/colorful but not childish" brief reasonably well. The issues below are mostly small (tap-target sizing, a couple of borderline contrast ratios, one spec-wording drift, one cross-platform labeling inconsistency) rather than structural.

---

## A. Observable issues (concrete, verifiable)

**OBS-1. Evidence-toggle tap targets are ~24px tall — the bare WCAG 2.5.8 AA minimum, well under the 44px recommended target.**
`.ev-toggle` uses `padding:6px 10px` (mobile) with 10px text → computed height ≈ 24px (12px line box + 12px vertical padding). This is the *only* way to reach deeper evidence per spec §3 ("progressive reveal... via an explicit click/tap"), and there are 6 of these per page (Market, Risk, Wallet, Developer History, Bundle/Insider, AI Research), stacked closely in a single-column mobile layout. At exactly the legal floor, with no stated hit-area padding beyond the visible chip, this risks mis-taps on mobile.

**OBS-2. The assessment "i" info icon is 16×16px (mobile) / 18×18px (desktop) — below the WCAG 2.5.8 24×24px minimum target size.**
This icon is the sole mechanism specified in §3/§4.2 for revealing "No grading methodology exists yet." It's arguably the single most important disclosure on the page (it's what stops "Not rated" from being misread as an attempted-and-failed score), so its tap target deserves more margin than the minimum, not less.

**OBS-3. Field-label text color is borderline WCAG AA contrast on card surfaces (~4.55:1 against the 4.5:1 requirement).**
`--text-2:#7d8296` on `--surface:#181a24` computes to **4.55:1**. This is the color used for every stat label (PRICE, LIQUIDITY, HOLDERS…), freshness captions ("mock · 12s*"), and footnotes, at sizes from 9px–11.5px — none of which qualify for the "large text" 3:1 exception. It passes, but by 0.05 — a rounding error or a slightly darker token revision would fail it outright. (By contrast, the same color against the page background `--bg-0` is a comfortable 5.12:1 — the risk is specifically text-2-on-card-surface.)

**OBS-4. Primary CTA button text contrast dips to ~4.6:1 at the violet end of its gradient background.**
The "Go" button is `#0b0c12` text on a `violet→teal` gradient. Computed contrast is **4.61:1** at the violet (`#8b5cf6`) end, rising to **10.8:1** at the teal (`#22d3ee`) end. The violet end passes AA (4.5:1) but with very little headroom for a bold 12.5–13.5px label.

**OBS-5. Mobile Identity badges silently drop the "(obs.)" provenance qualifier present on desktop.**
Desktop: `REVOKED (obs.)` / `ACTIVE (obs.)`. Mobile: `REVOKED` / `ACTIVE` — the `(obs.)` suffix is absent (confirmed directly in `mobile-mockup.html` lines 138–139 vs. `desktop-mockup.html` lines 139–140). Given the spec's weight on every field carrying explicit provenance, this is an unintentional-looking inconsistency between the two layouts rather than a deliberate simplification.

**OBS-6. Freeze-authority label wording deviates from the spec's defined vocabulary.**
`TOKEN_PAGE_SPEC.md` §4.1 defines the field as "freeze-authority status (**present**/revoked)." Both mockups render the present-case value as **"ACTIVE"**, not "PRESENT" (mint authority's revoked-case value, "REVOKED," does match the spec term). This introduces a second term for a state the spec names explicitly — worth reconciling so the Identity header and the spec use one vocabulary.

**OBS-7. Observation/inference/unknown qualifier tags carry no distinct visual treatment from surrounding prose.**
`(obs.)`, `(infer)`, `(mock)`, `(med. conf)` render in the same size/weight/color as the sentence they're appended to (`.mini-fact`, 11–11.5px, `--text-1`). Spec §5 treats the observation/inference/unknown distinction as central to how the page earns trust — but as styled, a reader has to parse every parenthetical individually rather than distinguishing the three categories "at a glance," which is the standard progressive-disclosure pages like this usually aim for with this kind of status tag.

**OBS-8. This mockup only demonstrates one of the three required fixture scenarios.**
Per spec §9, three scenarios are required (broad coverage, sparse/unavailable, stale/conflicting). Only the "broad mock coverage" good-case is rendered here. `stale`, `provider error`, and a fully-`unavailable` section have no rendered example in either mockup, so the acceptance-criteria item "no state may be visually confusable with clean" can be confirmed here only for the `mock`/`unknown` states actually shown — not for `stale` or `error`, which remain unverified visually until a reference render exists.

**OBS-9. The AI Research no-advice guardrail renders at 9px on mobile — the smallest text on the page.**
`.ai-guardrails` ("NO buy/sell action · NO aggregate safety score · NO profitability claim") is 9.5px desktop / 9px mobile. Contrast itself is fine (≈7.2:1 computed), but given this line is a trust/safety disclaimer rather than decorative metadata, its size gives it less visual weight than its role on the page would suggest.

**OBS-10. Fixed px units throughout, no relative sizing.**
Both HTML sources size all text in literal px (no `rem`/`em`). Normal and expected for a one-off static mockup, but flagging forward: if these values are carried into real implementation verbatim, confirm text remains resizable per WCAG 1.4.4 rather than porting fixed px as-is.

**OBS-11. Keyboard focus-visible states cannot be assessed from a static render.**
The search input, "Go" button, every evidence toggle, and the assessment info icon all need a visible focus state for keyboard operability (WCAG 2.4.7). A static, non-interactive HTML/PNG mockup has no way to show this — noting as an open verification item for whenever this is implemented, not a defect in the concept itself.

---

## B. Subjective proposals (style/taste — need explicit user approval, not applied)

**SUBJ-1. Shield emoji (🛡️) for the Risk card.**
Shields are a conventional "protection/safe" symbol in everyday iconography. Given how much weight `CLAUDE.md` and the spec place on never letting an absent flag read as "safe," it's worth a deliberate gut-check on whether this specific icon choice cuts slightly against that intent — even though the flag styling itself is scrupulously neutral. Not a spec violation; a conscious-choice flag.

**SUBJ-2. Native emoji as the icon system (🐶 📈 🛡️ 👛 🧑‍💻 🧩 💬 ✨).**
Emoji rendering (weight, color, exact linework) varies by OS/browser — Apple, Windows, and Android emoji sets look visibly different from each other. The "premium, consistent" look in this one screenshot (rendered via headless Chrome on this machine) won't necessarily reproduce identically on a user's own device. Worth considering a custom/licensed icon set if visual consistency across platforms matters for the premium positioning — but that's a real scope/cost tradeoff, not a free swap.

**SUBJ-3. Section header type scale feels small (13px desktop / 12px mobile for card titles).**
This reads a little quiet relative to comparable premium data-product section headers (often 15–18px). Given the spec's emphasis on a beginner-friendly first read (§1), a slightly larger section title could strengthen at-a-glance orientation. A taste call, not a defect.

**SUBJ-4. Reuse of the brand gradient's component hues as single-hue section accents.**
Violet and teal individually anchor the Risk and Market card accents, while violet→teal *together* are also the page's CTA/avatar/"AI synthesis" signature. Worth considering whether reusing those same two hues individually elsewhere slightly dilutes the gradient's distinct "this is the primary action / this is the synthesis moment" meaning. Could go either way — flagging for a conscious decision, not proposing a specific fix.

**SUBJ-5. Pink accent for the Wallet / Developer / Bundle-Insider trio.**
A tasteful wayfinding device overall; worth a sanity check that pink specifically doesn't skew the tone "cuter" than intended for a page that also needs to read as credible to experienced traders, per the "playful, not childish" line in spec §3.

---

## C. Out of scope / handoff notes

- Whether fixture *content* is complete/correct against the data contract in spec §8 (field coverage, evidence-ID cross-references, confidence values) is `TAB6_INTERFACE_REVIEW.md`'s territory, not this review's — I did not evaluate it beyond what's visibly rendered.
- No open item in `docs/DECISIONS.md` was touched or resolved by this review.
- I did not expand scope beyond the four assigned input files (plus the HTML sources, read only for precise color/size values already described in VISUAL_CONCEPT.md at a higher level) — if the user wants a fuller review (e.g., additional reference renders for `stale`/`error` states, see OBS-8), that's a new bounded task for Tab 4 to assign.

---

## D. Spec compliance confirmed (positive findings, verified against source, not just the screenshot)

- TRUE/FALSE risk flags share identical neutral styling (no green/red) — confirmed in `.flag .v` (no color override), matching the §4.4 hard constraint.
- `UNKNOWN` and `"Unavailable — definition pending"` both use the same amber/outlined `.unknown` treatment, visually distinct from neutral flags — confirmed, and contrast computes to ≈6.6:1 (well above AA).
- Assessment band renders the exact required string "Not rated — methodology pending," with a plain bordered info icon only — no color, fill, dot, or gauge — confirmed directly in both HTML sources.
- No internal tier-grouping label (e.g., "Tier 1") appears anywhere in rendered text in either file — confirmed via full source scan; "tier" only appears in CSS class names, never as visible text.
- Mock banner is present, pinned at top, sticky on mobile scroll, and has excellent contrast (≈12:1) — confirmed; this is the single highest-contrast text element on the page, appropriate given its role.
- Section order on both layouts matches spec §7 exactly: identity → assessment → market/risk → wallet/developer/bundle → social → AI research.
- Trend indicators (↑ for holder trend and mention volume) render in plain neutral white, not green — no color-coded "good news" signaling found anywhere outside the sanctioned amber/unknown convention.
- AI Research card explicitly states its no-buy/sell, no-score, no-profitability guardrails and cites evidence IDs inline — exceeds the spec's minimum bar for grounding.

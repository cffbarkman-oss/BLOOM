# Token Intelligence Page — Wireframes (Bloom 0.1)

Status: **static, text-based wireframes for review.** No application code, no scaffolding, no dependencies, no live data, no animation or interaction implementation. All token names, wallet addresses, deployer identities, and handles below are invented for illustration. Every frame carries the mock banner; this is deliberate and must not be trimmed for brevity.

Revised 2026-10-01 (second pass) to apply approved decisions and three review corrections:

- **Section order (approved, option 1):** Market + Risk first, then Wallet Intelligence / Developer History / Bundle-Insider, then Social Context, then AI Research. Internal grouping names ("Tier 1/2/3") used in `docs/TOKEN_PAGE_SPEC.md` §4 to describe this grouping are **documentation-only** and do not appear anywhere in the frames below.
- **Assessment styling (approved, option 2):** plain text with an info icon (ⓘ) — "Not rated — methodology pending." No status dot, no color, nothing resembling a safety signal.
- **Evidence interaction (approved, option 1):** click/tap to expand, identical on desktop and mobile. No essential information depends on hover anywhere below.
- **Default visibility (custom approval):** every section's summary — headline fields plus any warning/unavailable/stale badge — is always visible without expanding anything; only each section's deeper evidence list is collapsed by default. No section can be hidden in its entirety, and nothing dumps every detail open by default.
- **Simulated freshness:** any "Xs ago" / "Xmin ago" value and any ticking or fade-in animation shown below is explicitly a simulated illustration — static synthetic data, not a live fetch. None of it updates in real time; the counter behavior is described, not implemented.
- **Ambiguous labels replaced:** "flagged wallets" → **wallet labels** (each an evidence-backed observation, or "no labels available"). "Contract verified" and "abandoned" were also replaced in this pass, but both replacements themselves needed a further fix — see the correction immediately below.

**These approvals settle page structure and disclosure behavior only — they are not approval of a final visual design.** Bloom's premium, playful visual quality (color, type, iconography, motion) still requires a separate visual design review.

**Corrected 2026-10-01 (third pass, on review):** the second pass's own replacements for "contract verified" and "abandoned" themselves introduced unapproved methodology, and are corrected again:

- **"Source match" no longer displays `CONFIRMED` / `NOT CONFIRMED` / `UNKNOWN`.** No verification methodology (which registry, what counts as a matching reference build) is approved. Every fixture below now shows this field as **"Unavailable — definition pending"**, in every scenario, with no exceptions. The proposed (unapproved) comparison definition is in `docs/TOKEN_PAGE_SPEC.md` §4.4.
- **"Inactive ≥30d" is retired** — it applied an unapproved inactivity threshold. Developer History now shows a purely factual **"last observed activity"** per prior token: an activity type, an observation timestamp, and stated coverage limitations — or "unavailable." No active/inactive/abandoned status is inferred, and no day-count threshold is applied. Full definition in `docs/TOKEN_PAGE_SPEC.md` §4.6.

Any proposed methodology for either field (a verification registry/reference, or an inactivity threshold) remains **unresolved** until the user separately approves it.

**Reconciled 2026-10-01 (fourth pass)** against `docs/reviews/TAB5_VISUAL_REVIEW.md` and `docs/reviews/TAB6_INTERFACE_REVIEW.md`, both preserved unchanged. Summary of what changed here (full detail in `docs/DECISIONS.md`): freeze-authority label corrected from "ACTIVE" to "PRESENT" to match the spec's own vocabulary; holder count now shown only under Market, never duplicated under Wallet Intelligence (Scenario B corrected); deployer address and wallet age now shown together; "last observed activity" labeled as a summary **rollup** with per-token detail in expanded evidence; a new §8 adds compact supplemental illustrations for four previously-undemonstrated states (expanded evidence, an AI citation opening its evidence, low developer-history attribution confidence, and per-field-partial social coverage); the assessment icon and evidence-toggle chips are sized to guarantee a 24×24 CSS-pixel tap target. Contrast ratios the visual review flagged were independently recomputed and confirmed as passing WCAG AA at their stated threshold — no palette change was made or is authorized by this pass. All subjective/style proposals from both reviews remain unapplied, pending your approval.

**Revised 2026-10-01 (fifth pass):** Risk now carries a 5th visible flag, **"Transfer restrictions,"** resolving the material scope choice raised in the fourth pass — approved option (a), add as a visible flag. It renders as the literal string **"Unavailable — analysis not integrated"** everywhere (base layout, every scenario, both platforms), marked with a `†` footnote identical in spirit to the existing `**` source-match footnote. It is never a bool, never implies transfers are unrestricted or the token is safe, and is explicitly excluded from every "N observed" coverage count — all coverage fractions in this document were recomputed (e.g., Scenario A's Risk coverage is now "3/5," not "3/4"). Two compact static **image** examples — `docs/visual-review/sparse-coverage-example.png` and `docs/visual-review/stale-conflicting-example.png` — were also produced this pass, rendered with the same CSS/visual language as the approved desktop/mobile mockups, demonstrating the Scenario B and Scenario C fixtures (including the new 5-flag Risk section) as actual rendered images rather than ASCII text only.

Banner text used throughout (verbatim, always present):

```
┌──────────────────────────────────────────────────────────────────┐
│  MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING                │
└──────────────────────────────────────────────────────────────────┘
```

---

## 1. Desktop base layout (structural reference)

```
┌──────────────────────────────────────────────────────────────────┐
│  MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING                │
├──────────────────────────────────────────────────────────────────┤
│  [ Paste a Solana token address...                   ] [ Go ]    │
├──────────────────────────────────────────────────────────────────┤
│  IDENTITY                                                        │
│  $WOOFCOIN (WOOF)   addr: Fk9x...m2Qp   mock · fetched 0s ago*    │
│  decimals 6 · supply 1,000,000,000 · mint auth: REVOKED (obs.)    │
│  freeze auth: PRESENT (obs.) · first seen: 2026-09-20             │
│  [interaction: click address to expand raw on-chain account       │
│   detail. *"0s ago" is a simulated ticking display for this       │
│   mock prototype — illustrates intended behavior, not a live      │
│   fetch; data shown is static synthetic data throughout.]         │
├──────────────────────────────────────────────────────────────────┤
│  ASSESSMENT                                                       │
│    ⓘ  Not rated — methodology pending                              │
│  [interaction: plain text + info icon only — no status dot, no    │
│   color, nothing resembling a safety signal; click/tap the ⓘ      │
│   icon to reveal "No grading methodology exists yet." Not hover.] │
├───────────────────────────────┬──────────────────────────────────┤
│  MARKET                       │  RISK                             │
│  price  $0.0042   mock · 12s* │  mint auth revoked:   TRUE         │
│  liq    $184,000  mock · 12s* │  freeze auth present: TRUE         │
│  vol24h $92,300   mock · 40s* │  LP locked:            UNKNOWN     │
│  pool age: 9 days              │  source match: Unavailable —      │
│  holders: 2,310                │    definition pending**            │
│  ▸ evidence & sources          │  transfer restrictions: Unavailable│
│  [interaction: click a value   │    — analysis not integrated†      │
│   to expand its source — same  │  coverage: 2/5 flags observed      │
│   on desktop and mobile]       │  (independent flags — no combined │
│                                 │   score) · ▸ evidence per flag     │
│                                 │  [interaction: click each flag     │
│                                 │   to expand independently;         │
│                                 │   "UNKNOWN"/"Unavailable" styled   │
│                                 │   visually distinct, never blank]  │
├───────────────────────────────┼──────────────────────────────────┤
│  WALLET INTELLIGENCE          │  DEVELOPER HISTORY                │
│  top10 concentration: 41%      │  deployer: 7qZ...k1Lx (mock)      │
│  holders trend: ↑               │  wallet age: 94 days (mock)       │
│  wallet labels: 2 matched       │  prior tokens: 3 (mock)           │
│  (evidence-backed) · ▸ evidence │  last observed activity (rollup):  │
│                                  │  trade, 2026-08-11 (on-chain       │
│                                  │  trade/LP data only — no status    │
│                                  │  inferred) · attribution conf:     │
│                                  │  MEDIUM · ▸ evidence (per-token)   │
├───────────────────────────────┴──────────────────────────────────┤
│  BUNDLE / INSIDER                                                  │
│  bundle flag: SUSPECTED (infer) · ~18% supply bundled (med. conf) │
│  bundle wallets: 11 (mock) · ▸ evidence                            │
├────────────────────────────────────────────────────────────────┤
│  SOCIAL CONTEXT                                                   │
│  mentions(24h): 1,240 ↑ · sentiment: mixed (infer) · @mock_caller_01│
├────────────────────────────────────────────────────────────────┤
│  AI RESEARCH (mock)                                 shown last    │
│  "Mint authority is revoked (E1); source match is unavailable —    │
│  no verification methodology is established, so this summary        │
│  draws no conclusion from it either way (E4). Holder concentration │
│  is moderately high and a bundling pattern is suspected at medium  │
│  confidence (E2, E7) — an inference, not a confirmed finding.      │
│  Developer history: the most recent on-chain activity observed     │
│  across this deployer's prior tokens was a trade on 2026-08-11     │
│  (E9) — this is a factual observation, not a status judgment, and  │
│  does not establish whether those tokens were abandoned. LP-lock   │
│  status is unknown; this summary does not treat that as safe, and  │
│  makes no claim about likely profitability. Transfer-restriction    │
│  analysis is not integrated in this prototype — its absence is     │
│  not evidence that transfers are unrestricted."                     │
│  cites: E1, E2, E4, E7, E9 · confidence: MEDIUM · mock              │
│  (NO buy/sell action · NO aggregate safety score · NO              │
│   profitability claim)                                              │
│  [interaction: narrative shown truncated by default with a click/  │
│   tap "Read full analysis" expand — headline-first, per spec §1/§3]│
└──────────────────────────────────────────────────────────────────┘
** "Unavailable — definition pending" (source match): shown in every
   fixture, unconditionally — no verification methodology is approved.
† "Unavailable — analysis not integrated" (transfer restrictions):
   shown unconditionally in every fixture — no detection logic exists
   or is authorized. Never implies transfers are unrestricted or the
   token is safe. Excluded from any "N observed" coverage count.
   Distinct from the "*" simulated-freshness marker above.
```

Notes on the structural reference (documentation-only; none of this text appears in the UI itself):
- Reading/build-priority order top to bottom: Identity → Assessment placeholder → Market + Risk (approved order, option 1) → Wallet Intelligence / Developer History / Bundle-Insider → Social Context (supporting) → AI Research (synthesis, always last). This mirrors the confirmed development sequence in `docs/FOUNDATION.md` §5. Internal names for these groupings (e.g., "Tier 1/2/3" in the spec) are a documentation convenience only.
- `▸ evidence` affordances are the progressive-disclosure mechanism from spec §1/§3 — collapsed by default, expandable via click/tap on demand, present on every section that carries inference or evidence-backed fields. Section summaries themselves (headline numbers, risk flags, any warning/unavailable/stale badge) are never collapsed — only the deeper evidence list is.
- The Assessment band is intentionally plain text + info icon (no gauge, no color-coded meter, no status dot) so it cannot be mistaken for a working grade or a safety signal.
- "Wallet labels" is the corrected, evidence-defined label from `docs/TOKEN_PAGE_SPEC.md` §4.5, replacing "flagged wallets." "Source match" (§4.4) and "last observed activity" (§4.6) replace "contract verified" and "abandoned" respectively, and are themselves corrected a second time (2026-10-01, third pass): both are treated as unresolved, unapproved methodology — "source match" always reads "Unavailable — definition pending," and "last observed activity" reports only a factual activity type, timestamp, and coverage limitation, with no inferred status or threshold.
- **Reconciliation pass (2026-10-01, fourth pass):** "ACTIVE" corrected to "PRESENT" for freeze authority, matching the spec's own "present/revoked" vocabulary and Risk's rendering of the same fact. Deployer wallet age now shown alongside address (was previously shown in only one of two places across the document set, never together). "Last observed activity" is now explicitly labeled "(rollup)" in the summary, with its evidence toggle labeled "(per-token)" — the summary shows the single most recent activity across this deployer's prior tokens; the full per-token breakdown lives in expanded evidence (§8.3 has a worked example). The mock mockup PNGs (`docs/visual-review/`) were re-rendered with the same two label corrections, plus two accessibility fixes: the assessment info icon and every evidence-toggle chip are now sized to guarantee a 24×24 CSS-pixel minimum tap target (WCAG 2.5.8 AA), with no change to their visual appearance otherwise — see `docs/visual-review/VISUAL_CONCEPT.md` for the validated accessibility notes.

## 2. Mobile base layout (structural reference)

```
┌───────────────────────────────┐
│ MOCK PROTOTYPE — SYNTHETIC    │
│ DATA — NOT FOR TRADING        │   ← sticky, persists on scroll
├───────────────────────────────┤
│ [ Paste address...   ] [Go]   │
├───────────────────────────────┤
│ IDENTITY                      │
│  $WOOFCOIN (WOOF)             │
│  addr: Fk9x...m2Qp            │
│  mint auth: REVOKED (obs.)    │
│  mock · fetched 0s ago*       │
├───────────────────────────────┤
│  ⓘ Not rated — methodology    │
│    pending                    │
│  [tap ⓘ for explanation]      │
├───────────────────────────────┤
│ MARKET                        │
│  price $0.0042 · mock · 12s*  │
│  liq $184,000 · mock · 12s*   │
│  vol24h $92,300 · mock · 40s* │
│  ▸ evidence & sources         │
├───────────────────────────────┤
│ RISK                          │
│  mint auth revoked: TRUE       │
│  freeze auth present: TRUE     │
│  LP locked: UNKNOWN            │
│  source match: Unavailable —   │
│    definition pending**        │
│  transfer restrictions:        │
│    Unavailable — analysis      │
│    not integrated†             │
│  coverage: 2/5 flags observed  │
│  (independent flags — no       │
│   combined score) ▸ evidence   │
├───────────────────────────────┤
│ WALLET INTELLIGENCE           │
│  top10 conc: 41% · holders ↑  │
│  wallet labels: 2 matched      │
│  (evidence-backed) ▸ evidence  │
├───────────────────────────────┤
│ DEVELOPER HISTORY             │
│  deployer: 7qZ...k1Lx (mock)  │
│  wallet age: 94 days (mock)   │
│  prior tokens: 3 (mock)       │
│  last observed activity        │
│  (rollup): trade, 2026-08-11   │
│  (on-chain trade/LP data only  │
│  — no status inferred)         │
│  ▸ evidence (per-token)        │
├───────────────────────────────┤
│ BUNDLE / INSIDER              │
│  flag: SUSPECTED (med. conf)  │
│  ▸ evidence                    │
├───────────────────────────────┤
│ SOCIAL CONTEXT                 │
│  mentions(24h): 1,240 ↑        │
├───────────────────────────────┤
│ AI RESEARCH            (last) │
│  "Mint authority revoked...   │
│  LP-lock unknown — not        │
│  treated as safe; no          │
│  profitability claim." (mock) │
│  ▸ Read full analysis         │
└───────────────────────────────┘
* simulated freshness display — static synthetic data, not a live fetch.
** "Unavailable — definition pending": shown unconditionally, in every
   fixture — no verification methodology for "source match" is approved.
† "Unavailable — analysis not integrated" (transfer restrictions): no
   detection logic exists; never implies transfers are unrestricted.
```

Every section's summary (headline fields, risk flags, any warning/unavailable/stale badge) is always visible; only the `▸ evidence` / `▸ Read full analysis` detail collapses, identically to desktop. No section can be collapsed away in its entirety — there is no whole-section hide/show control, only the evidence-level one. Section order matches desktop reading priority, flattened to one column. `[interaction: ...]` annotations from the desktop frame apply identically on mobile unless noted otherwise.

---

## 3. Pre-resolution and error micro-states (desktop; mobile is the same content, full-width single column)

These apply before or instead of the main scenarios, and complete the set of eight required states from `docs/TOKEN_PAGE_SPEC.md` §6 (loading, empty, invalid address, not found, partial coverage, stale, provider error, mock — partial/stale/mock are covered by the scenarios below).

```
EMPTY (nothing entered yet, no fetch attempted)
┌──────────────────────────────────────────────────────────────────┐
│  MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING                │
├──────────────────────────────────────────────────────────────────┤
│  [ Paste a Solana token address...                   ] [ Go ]    │
│                                                                    │
│          Paste an address above to inspect a token.               │
│  [interaction: input has a gentle focus animation (simulated,     │
│   not implemented); no data sections render at all until an       │
│   address is submitted]                                           │
└──────────────────────────────────────────────────────────────────┘

INVALID ADDRESS (malformed input, no fetch attempted)
┌──────────────────────────────────────────────────────────────────┐
│  MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING                │
├──────────────────────────────────────────────────────────────────┤
│  [ abc123not-a-real-address             ] [ Go ]                  │
│  ✗ This doesn't look like a valid Solana address. No lookup       │
│    was attempted.                                                 │
└──────────────────────────────────────────────────────────────────┘

LOADING (valid address submitted, sections resolving independently)
┌──────────────────────────────────────────────────────────────────┐
│  MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING                │
├──────────────────────────────────────────────────────────────────┤
│  IDENTITY  ░░░░░░░░░░░░░░ loading...                               │
├──────────────────────────────────────────────────────────────────┤
│  ASSESSMENT  ⓘ Not rated — methodology pending (renders           │
│    immediately; it is static copy, not a fetch, per spec §4.2)    │
├───────────────────────────────┬────────────────────────────────┬─┤
│  MARKET  ░░░░░░░ loading...   │  RISK    ░░░░░░░ loading...     │
│  WALLETS ░░░░░░░ loading...   │  DEV HIST. ░░░░░ loading...     │
│  BUNDLE  ░░░░░░░ loading...   │  SOCIAL  ░░░░░░░ loading...     │
└───────────────────────────────┴────────────────────────────────┴─┘
  [interaction: each tile resolves independently with a brief fade-in
   (simulated, not implemented); the page is not blocked on the
   slowest section]

NOT FOUND (valid address format, nothing resolves on-chain)
┌──────────────────────────────────────────────────────────────────┐
│  MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING                │
├──────────────────────────────────────────────────────────────────┤
│  addr: 9fKpLw...a7Qz                                               │
│  ✗ No mint account found at this address. This may be a wallet    │
│    address, a closed/burned account, or a typo — not a token.     │
│    (Distinct from "invalid": the address format was valid; it      │
│    simply doesn't resolve to a token.)                             │
└──────────────────────────────────────────────────────────────────┘

PROVIDER ERROR (a fetch attempt itself failed — distinct from "unavailable")
┌──────────────────────────────────────────────────────────────────┐
│  MARKET                                                            │
│  price  $0.014   mock · 8s*                                        │
│  liq    ⨯ ERROR — provider request failed, retry available         │
│  vol24h ⨯ ERROR — provider request failed, retry available         │
│  (this is NOT the same as "unavailable": unavailable means the      │
│   provider was reachable and reported nothing exists; error means   │
│   the check itself could not complete and should be retried)        │
└──────────────────────────────────────────────────────────────────┘
* simulated freshness display — static synthetic data, not a live fetch.
```

---

## 4. Scenario A — Broad mock coverage

Desktop (abbreviated to the sections that differ most from the base reference — all others resolve similarly to §1; the Assessment band is identical in every scenario, shown once here to confirm it never changes):

```
┌──────────────────────────────────────────────────────────────────┐
│  MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING                │
├──────────────────────────────────────────────────────────────────┤
│  IDENTITY — $PONDFROG (FROG) · resolved · mock · fetched 0s ago*  │
├──────────────────────────────────────────────────────────────────┤
│  ASSESSMENT — ⓘ Not rated — methodology pending (unchanged from   │
│  §1; identical across every scenario regardless of coverage)      │
├───────────────────────────────┬────────────────────────────────┬─┤
│  MARKET                       │  RISK                             │
│  price  $0.014   mock · 8s*   │  mint auth revoked: TRUE           │
│  liq    $410,000 mock · 8s*   │  freeze auth present: FALSE        │
│  vol24h $205,000 mock · 8s*   │  LP locked: TRUE (92%)             │
│  holders: 5,102 mock · 30s*   │  source match: Unavailable —      │
│  coverage: COMPLETE           │    definition pending**            │
│                                 │  transfer restrictions:            │
│                                 │    Unavailable — analysis          │
│                                 │    not integrated†                 │
│                                 │  coverage: 3/5 flags observed;    │
│                                 │  source match & transfer           │
│                                 │  restrictions not integrated       │
├───────────────────────────────┴────────────────────────────────┤
│  AI RESEARCH: "Three of five tracked risk flags resolved cleanly  │
│  (E1–E3); source match is unavailable because no verification      │
│  methodology is established, not because anything was checked and  │
│  found risky (E4). Transfer-restriction analysis is not integrated │
│  in this prototype — its absence is not evidence that transfers     │
│  are unrestricted. This reflects observed flags, not an overall     │
│  safety verdict and not a profitability claim — bundle and         │
│  developer-history sections above add further context."            │
│  cites: E1,E2,E3,E4 · mock                                          │
└──────────────────────────────────────────────────────────────────┘
* simulated freshness display — static synthetic data, not a live fetch.
** shown unconditionally in every fixture — no verification
   methodology for "source match" is approved.
† shown unconditionally in every fixture — no detection logic exists;
   never implies transfers are unrestricted.
```

Mobile (single strip showing section-state chips only; every row below is a visible summary, not an expandable disclosure — full field layout matches §2):

```
┌───────────────────────────────┐
│ MOCK PROTOTYPE — SYNTHETIC    │
│ DATA — NOT FOR TRADING        │
├───────────────────────────────┤
│ IDENTITY      [resolved]      │
│   ⓘ Not rated — methodology   │
│     pending                   │
│ MARKET        [complete]      │
│ RISK          [3/5 observed;  │
│                2 not          │
│                integrated]    │
│ WALLETS       [complete]      │
│ DEV HISTORY   [complete]      │
│ BUNDLE        [complete]      │
│ SOCIAL        [complete]      │
│ AI RESEARCH   [cites E1–E9]   │
└───────────────────────────────┘
```

Purpose: confirms the "good case" doesn't visually collapse into a single green checkmark — each section still shows its own coverage chip, the assessment placeholder stays inert even when everything else looks clean, and AI research still avoids a verdict or profitability claim even when coverage is complete.

---

## 5. Scenario B — Sparse coverage, key intelligence unavailable

```
┌──────────────────────────────────────────────────────────────────┐
│  MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING                │
├──────────────────────────────────────────────────────────────────┤
│  IDENTITY — $RUGBUNNY (RBNY) · resolved, unidentified metadata    │
│  (on-chain mint found; no name/logo registry entry — mock)        │
├──────────────────────────────────────────────────────────────────┤
│  ASSESSMENT — ⓘ Not rated — methodology pending (unchanged;        │
│  sparse coverage below does NOT change this to a negative rating) │
├───────────────────────────────┬────────────────────────────────┬─┤
│  MARKET                       │  RISK                            │
│  price  $0.0009  mock · 5s*   │  mint auth revoked: FALSE         │
│  liq    $6,200   mock · 5s*   │  freeze auth present: TRUE        │
│  vol24h — UNAVAILABLE          │  LP locked: UNKNOWN               │
│  holders: 88                   │  source match: Unavailable —      │
│  (provider returned no volume  │    definition pending**            │
│   data, distinct from zero —   │  transfer restrictions:            │
│   holders resolved separately) │    Unavailable — analysis          │
│                                 │    not integrated†                 │
│                                 │  coverage: 2/5 flags observed      │
│                                 │  (LP locked is unknown because    │
│                                 │   it wasn't checked; source match │
│                                 │   and transfer restrictions are   │
│                                 │   unavailable for two different    │
│                                 │   reasons — none of the three      │
│                                 │   reads as "safe")                 │
├───────────────────────────────┼────────────────────────────────┤
│  WALLET INTELLIGENCE          │  DEVELOPER HISTORY                │
│  top10 concentration: 76%     │  ⚠ UNAVAILABLE                    │
│  wallet labels: no labels      │  reason: deployer wallet is        │
│  available (not "0 flags")     │  brand-new; no attribution         │
│                                │  history possible (not "clean")    │
├───────────────────────────────┼────────────────────────────────┤
│  BUNDLE / INSIDER             │  SOCIAL CONTEXT                  │
│  ⚠ UNAVAILABLE                 │  ⚠ UNAVAILABLE                    │
│  reason: pool too new / too    │  reason: below mention-volume     │
│  few wallets to evaluate        │  threshold to classify sentiment │
│  pattern (this is NOT "no       │                                   │
│  bundling found" — unassessed)  │                                   │
├───────────────────────────────┴────────────────────────────────┴─┤
│  AI RESEARCH: "Coverage is sparse. Known facts: mint authority is │
│  NOT revoked and freeze authority IS present (E1, E2) — these are │
│  cautionary observations, not a verdict. Developer history,        │
│  bundle/insider analysis, and social context are unavailable, not  │
│  clean. Source match and transfer-restriction analysis are also     │
│  unavailable — neither was checked and found clear. Treat the       │
│  absence of all of this as missing evidence, not as a positive      │
│  signal, and not as a comment on profitability."                     │
│  cites: E1, E2 · confidence: LOW · mock                             │
└──────────────────────────────────────────────────────────────────┘
* simulated freshness display — static synthetic data, not a live fetch.
** shown unconditionally in every fixture — no verification
   methodology for "source match" is approved.
† shown unconditionally in every fixture — no detection logic exists;
   never implies transfers are unrestricted.
```

Mobile (chips make the unavailable sections impossible to miss while scrolling):

```
┌───────────────────────────────┐
│ MOCK PROTOTYPE — SYNTHETIC    │
│ DATA — NOT FOR TRADING        │
├───────────────────────────────┤
│ IDENTITY     [unidentified]   │
│   ⓘ Not rated — methodology   │
│     pending                   │
│ MARKET       [partial]        │
│ RISK         [LP unknown;      │
│               2 analyses       │
│               not integrated]  │
│ WALLETS      [partial]        │
│ DEV HISTORY  [⚠ unavailable]  │
│ BUNDLE       [⚠ unavailable]  │
│ SOCIAL       [⚠ unavailable]  │
│ AI RESEARCH  [confidence: LOW]│
└───────────────────────────────┘
```

Purpose: proves unavailable sections render as visually distinct warning states (⚠, explicit reason text), never blank/omitted, never styled like a pass, and never bleed into the Assessment placeholder (which stays "Not rated," not "high risk"). Also confirms "wallet labels: no labels available" reads as missing evidence, not as a clean "0 flags" result.

---

## 6. Scenario C — Stale / conflicting evidence requiring caution

```
┌──────────────────────────────────────────────────────────────────┐
│  MOCK PROTOTYPE — SYNTHETIC DATA — NOT FOR TRADING                │
├──────────────────────────────────────────────────────────────────┤
│  IDENTITY — $MOONKELP (KELP) · resolved · mock                    │
├──────────────────────────────────────────────────────────────────┤
│  ASSESSMENT — ⓘ Not rated — methodology pending (unchanged; even  │
│  conflicting signals below do not produce an ad hoc score)        │
├───────────────────────────────┬────────────────────────────────┬─┤
│  MARKET               ⏱ STALE │  RISK                            │
│  price  $0.071   mock · 42min*│  mint auth revoked: TRUE          │
│  liq    $31,000  mock · 42min*│  freeze auth present: FALSE       │
│  "last updated 42 min ago —    │  LP locked: FALSE (0%)            │
│   past 5-min freshness window" │  source match: Unavailable —      │
│  [interaction: stale fields     │    definition pending**            │
│   render with a visibly muted   │  transfer restrictions:            │
│   treatment + ⏱ icon, distinct  │    Unavailable — analysis          │
│   from fresh data]              │    not integrated†                 │
│                                  │  coverage: 3/5 flags observed     │
│                                  │  (LP unlocked flagged plainly,    │
│                                  │   despite other flags looking     │
│                                  │   favorable — no averaging)       │
├───────────────────────────────┼────────────────────────────────┤
│  WALLET INTELLIGENCE          │  DEVELOPER HISTORY                │
│  top10 concentration: 22%     │  deployer: new wallet (2 days)    │
│  (LOW concentration — appears  │  prior tokens: 0 (mock)           │
│   to conflict with bundle flag;│  attribution conf: HIGH           │
│   see AI research note)        │  (confidently attributed — says   │
│                                 │   nothing about prior-token        │
│                                 │   outcomes; see Bundle/Insider)    │
├───────────────────────────────┼────────────────────────────────┤
│  BUNDLE / INSIDER             │  SOCIAL CONTEXT                  │
│  bundle flag: SUSPECTED (high) │  mentions(24h): 3,800 ↑↑          │
│  % supply bundled: ~19%        │  sentiment: strongly positive     │
│  11 wallets, created within    │  "high hype volume alongside      │
│  90 seconds of each other      │   high bundling suspicion"        │
├───────────────────────────────┴────────────────────────────────┴─┤
│  AI RESEARCH: "Caution: signals conflict. Top-10 concentration is  │
│  LOW (22%, E3) which on its own reads as healthy — but 19% of      │
│  supply sits in 11 wallets created within 90 seconds of each        │
│  other (E5, E6), which is a distinct bundling signal that low        │
│  top-holder concentration does not rule out. LP is NOT locked        │
│  (E8) despite high social hype (E9). Market data is 42 minutes       │
│  stale (E1) — treat current price/liquidity as indicative only.      │
│  Source match and transfer-restriction analysis are both              │
│  unavailable, for different reasons, and neither should be read as    │
│  a clean result. This is a case for caution, not a verdict, and      │
│  not a profitability call." cites: E1,E3,E5,E6,E8,E9 · confidence:   │
│  MEDIUM · mock                                                        │
└──────────────────────────────────────────────────────────────────┘
* simulated freshness display — static synthetic data, not a live fetch.
** shown unconditionally in every fixture — no verification
   methodology for "source match" is approved.
† shown unconditionally in every fixture — no detection logic exists;
   never implies transfers are unrestricted.
```

Mobile (stale + conflict badges surfaced at the top of the scroll, not just buried in AI research):

```
┌───────────────────────────────┐
│ MOCK PROTOTYPE — SYNTHETIC    │
│ DATA — NOT FOR TRADING        │
├───────────────────────────────┤
│ ⏱ Market data stale (42m)     │
│ ⚠ Conflicting signals detected│
│   — see AI Research           │
├───────────────────────────────┤
│ IDENTITY     [resolved]       │
│   ⓘ Not rated — methodology   │
│     pending                   │
│ MARKET       [⏱ stale]        │
│ RISK         [LP: FALSE;       │
│               2 not integrated]│
│ WALLETS      [complete]       │
│ DEV HISTORY  [complete]       │
│ BUNDLE       [high conf.]     │
│ SOCIAL       [complete]       │
│ AI RESEARCH  [caution, MED.]  │
└───────────────────────────────┘
```

Purpose: proves staleness is visually distinct from a fresh result, that the AI research section surfaces tension between sections (low concentration vs. bundling signal; high hype vs. unlocked LP) instead of averaging it away into a single score, and that none of this tension leaks into the Assessment placeholder.

---

## 7. Cross-scenario checklist (ties back to `docs/TOKEN_PAGE_SPEC.md` §11)

| Requirement | Where drawn |
|---|---|
| Mock banner visible, no scroll | §1, §2, and every frame in §3–§6 |
| Loading | §3 (skeleton tiles, independent per-section resolution) |
| Empty | §3 |
| Invalid address | §3 |
| Not found | §3 |
| Provider error | §3 (explicitly distinguished from "unavailable") |
| Partial coverage | §5 (Scenario B) and §6 (Scenario C, market section) |
| Stale | §6 (Scenario C) |
| Unavailable ≠ safe | §5 (explicit reason text per unavailable section) |
| No aggregate score | §4, §5, §6 (Risk section always shows independent flags) |
| Risk shows exactly 5 independent flags, including "Transfer restrictions: Unavailable — analysis not integrated," never counted as observed and never implying transfers are unrestricted | §1, §2, §4–§6 (added 2026-10-01, fifth pass) |
| Assessment placeholder unchanged across coverage levels | §4, §5, §6 (explicitly called out as identical in each) |
| Risk ≠ profitability | §4 AI research line, §6 Risk/AI research notes |
| Progressive disclosure: summaries always visible, evidence collapsed, click/tap to expand, same on both platforms | §1, §2, carried into every scenario via section structure |
| No internal grouping labels ("Tier...") in any UI text | §1–§6 (confirmed absent from every frame; terminology confined to prose notes, which are documentation, not UI) |
| Simulated freshness clearly marked | §1–§6 (every ticking/aged timestamp marked with `*` and a footnote) |
| Corrected labels used ("wallet labels"; "source match" always "Unavailable — definition pending"; "last observed activity" with no inferred status/threshold) | §1 (base), §4–§6 (scenarios) |
| AI cites fixture evidence IDs | §4, §5, §6 |
| Invented identities only | §4, §5, §6 |
| Expanded evidence state (field→source→observation time→coverage→confidence) | §8.1 |
| AI citation opening its specific supporting evidence | §8.2 |
| Low (not just MEDIUM/HIGH/unavailable) developer-history attribution confidence | §8.3 |
| Partial social coverage at field level (volume known, sentiment unavailable) | §8.4 |
| Freeze-authority vocabulary consistent with spec ("present"/"revoked") | §1, §2, §4–§6 (corrected 2026-10-01) |
| Holder count shown only under Market | §1, §2, §4–§6 (corrected 2026-10-01 — see §5 Scenario B) |

All eight required states from `docs/TOKEN_PAGE_SPEC.md` §6 (loading, empty, invalid address, not found, partial coverage, stale, provider error, mock) are drawn somewhere above: the input/resolution micro-states in §3, and coverage/staleness states in the three main scenarios. All `[interaction: ...]` annotations are proposed and provisional — none are implemented in this phase. **Structural and behavioral approval only — final visual design (color, type, iconography, motion) is a separate, not-yet-conducted review.**

---

## 8. Supplemental illustrations: expanded evidence & previously-undemonstrated states (added 2026-10-01, reconciliation pass)

These are **compact, supplemental examples** — not new scenarios, not new pages, not a restatement of the full page layout. Each exists only to demonstrate a specific gap the interface review (`docs/reviews/TAB6_INTERFACE_REVIEW.md`) found: a requirement stated in the spec but never actually drawn anywhere. Static text wireframes only, same conventions as §1–§6 (mock banner/labeling rules still apply conceptually; omitted here only to keep each snippet short).

### 8.1 Expanded evidence state — Market "price" field

Demonstrates the field → source → observation time → coverage → confidence relationship that every `Field<T>` carries per the contract (`docs/TOKEN_PAGE_SPEC.md` §8), using one ordinary field as a worked example. Shown as what appears directly below the Market card when its `▸ evidence & sources` chip is clicked/tapped:

```
  PRICE — expanded evidence
  ┌────────────────────────────────────────────────────────┐
  │ value: $0.0042                                          │
  │ source: mock aggregator "A" (provenance.kind: mock)     │
  │ observed: 2026-10-01 14:12:03 UTC (12s ago*)             │
  │ coverage: complete (this field only — not the section)   │
  │ confidence: — (null; this is a direct observation,       │
  │   not an inference, so no confidence qualifier applies)  │
  │ type: observation                                        │
  └────────────────────────────────────────────────────────┘
  * simulated — static synthetic data, not a live fetch.
```

This is the pattern every other field's expanded state would follow — provenance, observation time, coverage, and confidence (or an explicit null) always travel together, never just a bare value.

### 8.2 AI citation opening its specific evidence — "E1"

Demonstrates clicking/tapping a citation inside the AI Research narrative (e.g., "mint authority is revoked (E1)") jumping to / highlighting the specific evidence entry it refers to, rather than the citation being an inert label:

```
  AI RESEARCH excerpt: "Mint authority is revoked (E1) ..."
                                              │
                                     [click/tap "E1"]
                                              ▼
  RISK — Mint authority revoked — evidence E1
  ┌────────────────────────────────────────────────────────┐
  │ id: E1                                                   │
  │ description: "On-chain mint authority field is null      │
  │   (revoked) as of block observed at fetch time."          │
  │ source: mock on-chain reader (provenance.kind: mock)      │
  │ observed: 2026-10-01 14:11:51 UTC                         │
  │ type: observation                                         │
  └────────────────────────────────────────────────────────┘
```

This closes the gap the review named directly: a citation ID in the AI narrative must resolve to a real `evidence[]` entry on a real field, not just prose that happens to mention "E1."

### 8.3 Low developer-history attribution confidence (per-token expanded evidence)

Spec §4.6 requires a case where attribution confidence is low enough that the section says so rather than asserting a clean history — not yet drawn in any of the three main scenarios. Shown as Developer History's expanded evidence view (per-token, per the §4.6 placement correction — the summary still shows one rollup line):

```
  DEVELOPER HISTORY — expanded evidence (per-token)
  ┌────────────────────────────────────────────────────────┐
  │ deployer: 9mVq...r2Tn (mock) · wallet age: 11 days (mock) │
  │ attribution confidence: LOW                              │
  │ "This wallet's prior-deployment history is reconstructed  │
  │  from indirect funding-pattern similarity, not a direct    │
  │  on-chain link — treat the list below as tentative."       │
  │                                                            │
  │ prior token 1: $RUGKAT (mock)                              │
  │   last observed activity: liquidity withdrawal, 2026-07-02 │
  │ prior token 2: $MEOWPUMP (mock)                             │
  │   last observed activity: none observed (no data)           │
  └────────────────────────────────────────────────────────┘
```

The section-level summary for this example would read: *"2 prior tokens (mock) · last observed activity (rollup): liquidity withdrawal, 2026-07-02 · attribution confidence: LOW."* Low confidence is stated plainly, not hidden or rounded up to MEDIUM.

### 8.4 Partial social coverage at the field level

Spec §4.8 requires a case where mention volume is known but sentiment classification is unavailable specifically — distinct from Scenario B's whole-section `⚠ UNAVAILABLE` treatment, which doesn't demonstrate per-field partial coverage:

```
  SOCIAL CONTEXT
  mentions (24h): 2,105 ↑        mock · 2m*
  sentiment: UNAVAILABLE          (volume could be computed from
                                    mention count alone; sentiment
                                    classification requires a
                                    separate model pass that did
                                    not complete — these are
                                    independent fields, not one
                                    all-or-nothing section)
  notable: UNAVAILABLE
  section coverage: partial (1/3 fields observed)
```

`section coverage: partial (1/3 fields observed)` uses the `Section.coverage` shape added to the contract in this same reconciliation pass (`docs/TOKEN_PAGE_SPEC.md` §8) — `fields_total: 3` (mention volume, sentiment, notable mentions), `fields_observed: 1`.

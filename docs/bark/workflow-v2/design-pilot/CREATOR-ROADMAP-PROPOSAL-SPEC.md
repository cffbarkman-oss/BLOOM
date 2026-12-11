# CreatorStudio roadmap editor & preview — design proposal

**Status: PROPOSED FOR OWNER/PROMPTS REVIEW. approval = PENDING_OWNER_PROMPTS.** Not owner approved. No implementation task, reservation or activation exists. Author: Creative Architect (native Opus 5.5) design pilot under [BLOOM#14](https://github.com/cffbarkman-oss/BLOOM/issues/14). Date 2026-10-29.

## 1. Scope

- **In scope:** the existing creator visual studio roadmap field (`#roadmap`), its validation and status states, the optional-section control for Roadmap, and the preview Roadmap section, on desktop and mobile.
- **Out of scope / unchanged:** draft, legacy-inspection, import and assistance cards, economics, permissions, material disclosures, digests, export schema, storage, validation limits. Not a new feature or engineering task board.
- Proposed deltas are presentation and copy only (D1–D5 below). Each needs owner/PROMPTS approval before any task is dispatched.

## 2. Source and artifact references

| **Item** | **Reference** |
|---|---|
| Source carrier | [BLOOM @ d9d282f8](https://github.com/cffbarkman-oss/BLOOM/tree/d9d282f871a105c2c7944383d1fc9d46ab89f05c) (accepted carrier history, not current main) |
| Accepted I11 runtime | a0bb766c805b749a0009de01af3f5c4343710616 |
| Markup | [index.html](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/phase-a/launchpad/overnight/creator-studio/index.html) |
| Tokens / CSS | [style.css](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/phase-a/launchpad/overnight/creator-studio/style.css) |
| Roadmap logic | [app.js L7–L23](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/phase-a/launchpad/overnight/creator-studio/app.js#L7-L23) |
| Validation limits | [appearance.mjs L19–L29](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/phase-a/launchpad/overnight/creator-studio/appearance.mjs#L19-L29) |
| Fixture disclosures | [model.mjs L3](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/phase-a/launchpad/overnight/creator-studio/model.mjs#L3) |
| Behaviour notes | [README.md](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/phase-a/launchpad/overnight/creator-studio/README.md), [N11 report](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/docs/bark/phase-a/2026-10-25/overnight/2026-10-26/CREATOR-STUDIO-REPORT.md) |
| Existing previews | [desktop.png](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/phase-a/launchpad/overnight/creator-studio/previews/desktop.png), [mobile.png](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/phase-a/launchpad/overnight/creator-studio/previews/mobile.png) |
| Palette authority | [OPERATING-POLICY.md](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/docs/bark/phase-a/2026-10-25/OPERATING-POLICY.md) (Obsidian & Champagne selected), [OWNER-STYLE-AND-ROUTING.md](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/docs/bark/phase-a/2026-10-25/OWNER-STYLE-AND-ROUTING.md) (green only for financial gains), [launchpad-first amendment](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/docs/bark/amendments/2026-10-25-launchpad-first/README.md) |
| Motion / quality plan | [06-DESIGN-ART-AND-MOTION.md](https://github.com/cffbarkman-oss/BLOOM/blob/d9d282f871a105c2c7944383d1fc9d46ab89f05c/docs/bark/production-plan/2026-10-25/06-DESIGN-ART-AND-MOTION.md) (its green-accent palette line is superseded) |
| Research (proposal only) | [BDL-2026-10-26-002 in Design Lab export](https://github.com/cffbarkman-oss/bark-research/blob/7f67981c1d038449305b614b1308242e18418998/DESIGN-LAB/BARK-DESIGN-LAB-COMPLETE-RESEARCH-EXPORT-001-TO-005.md), SHA-256 4eb3c171ce75b016f150abb9fcc621ac1afb5aced4ef1a9e78e4dc5f34f05f3c as recorded in DESIGN-LAB/SOURCE-HASHES.json |
| Figma artifact | file pvZrEe3fI4U3Je20FrV5aO: desktop 6:10, mobile 8:101 and 8:253, states 9:189, header 9:359, components 5:19 |

Workflow V2 authority documents (CURRENT-STATE.json, AUTHORITY.md, KNOWLEDGE.md) are not present at the carrier commit, so no permalink is given for them.

## 3. Current behaviour (accepted, preserved)

- Textarea "Roadmap lines", rows=3, `aria-describedby="roadmap-hint"`; hint "Up to four short text milestones. No token mechanics."
- Input is split on newlines. Blank lines are dropped. At most **4** lines, each 1–**120** characters, no control characters. Text is rendered escaped.
- Edits are debounced **120 ms**, then validated locally and POSTed to `/api/preview`. Late responses are fenced by epoch. Export is disabled while busy or invalid.
- More than 4 lines: field note "Too many roadmap lines. Keep roadmap to 4 or fewer non-blank lines, then continue editing.", `aria-invalid="true"`, describedby adds `roadmap-error`. Global `#error` (role=alert) shows "APPEARANCE_ROADMAP_LIMIT · Last valid preview remains visible; export is blocked." Status reads "Appearance input needs correction. No economic or permission change occurred."
- A line over 120 characters, or any other rejection, shows only the raw code in `#error`, e.g. APPEARANCE_TEXT_INVALID or LOCAL_PREVIEW_REJECTED.
- Preview: `section.optional-section[data-preview-section=roadmap]` with h3 "Roadmap" and an `<ol>`. It always follows the five fixed disclosures. When the section is disabled it is omitted. An enabled empty roadmap renders the heading with an empty list.
- Section control: checkbox plus "Move Roadmap up/down" buttons. Focus returns to the moved control. First ↑ and last ↓ are disabled.

## 4. Proposed deltas (each PENDING_OWNER_PROMPTS)

| **ID** | **Change** | **Behaviour impact** |
|---|---|---|
| D1 | Counter "n / 4 lines" under the field. On a long line: "line k: c / 120 characters". Visible text, referenced by aria-describedby. | Presentation of existing limits only |
| D2 | Field note for an overlong line: "Roadmap line k is longer than 120 characters. Shorten it, then continue editing." Set aria-invalid. | Copy and attribute only; the 120 limit is unchanged |
| D3 | At ≤700px, an in-page link "View roadmap in preview ↓" (≥44px target) to the preview Roadmap section (id preview-roadmap, tabindex=-1 for focus). | New anchor; no data effect |
| D4 | Empty enabled roadmap preview sentence: "No roadmap lines yet. Add up to four in the editor, or hide this section." | Copy only; export is not blocked |
| D5 | During debounce and request, the existing role=status region says "Updating preview…". No spinner and no shimmer. | Copy only |

## 5. Layout

- **Desktop (frame 6:10, 1440):** banner, header (63px), intro row with 260px context select, status, then studio grid of a 340px editor card and a fluid preview (22px gap). Main padding 28. Editor card padding 20, radius 10. The roadmap field sits between Narrative and Project links.
- **Mobile (frames 8:101 and 8:253, 390):** single column with the editor before the preview (DOM order). Main padding 21/14, editor padding 16. Inputs, buttons and section-move buttons are ≥44px; checkbox 18px. Hero minimum height 190, title 29. Button rows stack.
- **States (frame 9:189):** default, focus, over four lines, line over 120 (D2), pending (D5), preview populated, empty (D4), hidden, request rejected, keyboard reorder, desktop vs mobile.

## 6. Interactions and motion

- Typing → 120 ms debounce → validate → preview swap. The swap is a direct state change; **no animation is required**.
- Optional, if the owner wants it: a ≤120 ms opacity cross-fade of the preview list only, removed under `prefers-reduced-motion: reduce`. Warnings, errors and disclosures never animate in a way that delays their appearance.
- Undo restores the previous valid appearance (20-entry harness history). Reset refetches the initial appearance. Neither is changed.
- Timings are specifications, not measured performance.

## 7. Accessibility

- Visible label. Hint and error are programmatically associated. aria-invalid is set only while invalid. Errors are text, never colour alone.
- `#status` is role=status (polite) and `#error` is role=alert. D5 must reuse `#status`, not add another live region, to avoid duplicate announcements.
- Focus: 3px champagne outline with 3px offset on all controls (existing CSS). Tab order follows the DOM. D3 focus moves to the preview heading.
- Preview list stays a semantic `<ol>`. HTML-looking text remains literal.
- Not verified in this pilot: screen-reader output, contrast ratios, native devices and locales. These require the FRONTEND & UX reviewer and real assistive-technology sessions.

## 8. Tokens, fonts and assets

- The local variable collection "Bark Obsidian & Champagne · source CSS mirror" has 16 colours: --bg #131319, --surface #1e1e26, --raised #27262f, --ink #f2ede4, --muted #b9b2a8, --faint #96919b, --accent #d6ba89, --edge #ffffff1d, plus literal-derived tints. **No green is used.** Green is reserved for financial gains and none appear here.
- **Fonts:** source uses Arial (UI) and Georgia (headings). Both were unavailable in Figma (load failed). Frames use the disclosed stand-ins Arimo, Gelasio and Cousine. Implementation keeps the source fonts. No pixel match is claimed.
- **Assets:** none imported. Frames show the existing Text lettermark preset; the owned orchard.svg was not imported. No third-party images were imported and no images were generated.

## 9. Acceptance criteria (for any later approved task)

1. Validation limits (4 lines, 120 characters, blank-line removal), economics, permissions, disclosures, digests and the export schema are byte-for-byte unchanged in behaviour.
2. Each approved delta matches its copy in section 4 exactly. Unapproved deltas are absent.
3. Keyboard: every control is reachable and shows the focus ring. D3 moves focus to the preview heading.
4. A screen reader announces the hint, the error and D5 status once each.
5. Under `prefers-reduced-motion: reduce`, no movement or fade; state changes are immediate.
6. At ≤700px, targets are ≥44px with no horizontal overflow at 390 and 320px.
7. No green outside financial gains. LOCAL SYNTHETIC / MOCK labels remain visible.

## 10. Exceptions and gaps

- Source fonts are unavailable in Figma (see section 8).
- No published Bark Figma library exists. Scoped team-library searches for component, variable and style returned 0. Components here are local proposal mirrors.
- `style.css` references `var(--line)` in assist/legacy cards but never defines it (observed, out of scope).
- The roadmap renders `<ol>`, while CSS sets padding only for `.optional-section ul`, so ol indentation uses the user-agent default.
- `.locked` background #d6ba8905 is effectively invisible and not mirrored.
- Copy for the initial-load state was not inspected.
- The research mirror's Git metadata was unavailable locally. The research permalink uses the owner-stated pin, and the SHA-256 is quoted from SOURCE-HASHES.json, not recomputed.
- Interactions and accessibility are specified, not tested.
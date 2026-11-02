# Creator Studio roadmap — approved bounded design v1

**Owner-approved design baseline, 30 October 2026. No implementation, acceptance, merge, release or Workflow V2 activation is implied.** Authority: V2-28 in the decision register and the original owner response `01a18cb0-a12d-72d2-b1b7-0cbcb55e222d`. PROMPTS classified the proposal; the owner approved the bounded scope.

## Exact approval and source

The owner answered **“Approve the bounded design scope”** to the preserved [scope request](../requests/DESIGN-PILOT-APPROVAL-SCOPE.txt), SHA256 `ed1df4ea661a6e6c0fab048d0ce74d9abbd929519cd95f0c509022431e031135`.

The original [candidate specification](CREATOR-ROADMAP-PROPOSAL-SPEC.md), SHA256 `08507d1206fc24ef033b7ee74445ec11ad25923ca7bf4cd811cd7ab913bad20c`, remains unmodified historical proposal evidence. Its status banner and earlier global library claim describe that original proposal. This approved document and the owner's exact bounded scope control adoption; they do not promote every candidate statement into an approved requirement. [APPROVED-BASELINE-v1.json](APPROVED-BASELINE-v1.json) pins this specification, original scope/source, candidate and all three original image exports. Use its immutable GitHub commit and specification hash in any later task.

Editable reference: [Bark validation Figma file](https://www.figma.com/design/pvZrEe3fI4U3Je20FrV5aO). Original desktop `6:10`, partial mobile `8:101`/`8:253`, states `9:189`, components `5:19`, original proposal Spec `10:277`. The mutable Figma URL alone does not identify the approved version; the pinned Core bundle does. Original candidate source references remain at carrier `d9d282f871a105c2c7944383d1fc9d46ab89f05c`, with accepted I11 runtime `a0bb766c805b749a0009de01af3f5c4343710616`.

## Only approved changes: D1–D5

| ID | Approved behavior and copy | Required constraint |
|---|---|---|
| D1 | Visible counter “n / 4 lines”; for a long line, “line k: c / 120 characters”, associated with the field description. | Use exactly the existing validator's counting and normalization rules. No new character-count convention or validation limit. |
| D2 | Field note “Roadmap line k is longer than 120 characters. Shorten it, then continue editing.” and appropriate invalid-field association. | Preserve four non-blank lines, 120 characters per line, all other validation/error priorities and existing error reporting. Do not mask another error. |
| D3 | At the existing proposed mobile breakpoint ≤700px, a deliberate in-page “View roadmap in preview ↓” link with at least a 44px target. | Show only when Roadmap is enabled. Only clicking/activating the link moves focus to the Roadmap heading. Typing, validation and preview updates never move focus automatically; do not reveal or enable a hidden section. |
| D4 | An enabled empty Roadmap preview displays “No roadmap lines yet. Add up to four in the editor, or hide this section.” | Copy only. Do not change export schema, validation, data or whether export is allowed. Do not add example milestones. |
| D5 | Reuse the existing status region for “Updating preview…” during debounce/request. | Preserve validation/error priority. No second live region, duplicate announcements, stale success or stale updating text. No spinner or shimmer. |

The visible copy above comes from the original candidate; the constraints resolve its adoption under the owner's narrower approval. No other feature, layout redesign, product rule or implementation assignment is approved by this baseline.

## Preserved behavior and visual qualifications

Keep the existing 120ms debounce, validation and escaped rendering, stale-response fencing, busy/invalid export gating, optional-section order/visibility, keyboard reorder behavior, Undo/Reset, storage, export, digests, economics, permissions, material disclosures and local/mock/synthetic labels unchanged. The five fixed disclosures remain ahead of the optional Roadmap preview. No production transaction or financial behavior changes.

Obsidian & Champagne remains selected; green remains reserved for financial gains. Keep existing production fonts. Arimo/Gelasio/Cousine are disclosed Figma stand-ins for unavailable source fonts; they do not authorize a production font change or pixel-match claim. No optional fade or other new animation is approved. State changes remain immediate, including reduced-motion behavior.

The candidate frames are scoped visual references. Mobile exports show partial views and annotations for unchanged sections; they are not approval of a complete production journey. The scoped library search found none **within the inspected scope**, which does not prove global absence. No new asset rights or third-party service is approved.

## Acceptance required in a later task

PROMPTS must prepare one canonical Issue, exact source base, specification hash, file/resource scope, dependencies, reservation and manual owner-dispatched assignment. The task must verify every adopted delta against this document and the original unchanged runtime semantics. Implementors return a complete uncommitted handoff and preserve modified/untracked files. CONTROL independently reviews and integrates under CI and human approval gates.

Relevant verification includes validator/counting edge cases, simultaneous errors and priority, enabled/hidden empty Roadmap, keyboard link activation/focus, typing without focus jumps, debounce/stale responses and status announcements, export gating, unchanged ordering/Undo/Reset, escaped text, responsive 320/390px behavior and target size, disclosures/palette/fonts and reduced motion. Screen-reader, device and performance coverage must be observed and reported honestly. The design pilot and screenshots do not establish implementation correctness, accessibility conformance, performance or complete device coverage.

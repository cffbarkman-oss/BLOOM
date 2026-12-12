# Bloom Parallel Work Coordination

Status: active coordination document, maintained by Tab 4 only. This file governs how multiple Bloom terminal sessions ("tabs") may work at the same time without duplicating effort or producing conflicting edits.

## Scope and standing rules (apply to every Bloom tab, no exceptions)

- **Tabs 1–3 are AstraSol's and are off-limits** to every Bloom tab: no inspecting, reading, modifying, or interacting with those sessions, their files, or their processes.
- **Tab 4 is Bloom's coordinator.** It owns this file and the authoritative decision log (`docs/DECISIONS.md`), assigns bounded tasks, and integrates reviewed work. Tab 4 is the only tab that updates `DECISIONS.md`.
- **Tabs 5–9 are additional Bloom sessions**, opened by the user only when genuinely useful, each given a bounded task by Tab 4. Unused numbers stay unopened — there is no standing expectation that 7–9 will ever be used.
- **AstraSol priority is absolute, per tab.** All Bloom tabs pause immediately when AstraSol has actionable work. **No tab can assume another tab will detect this automatically** — each session only knows what the user tells it in that session. If the user reports actionable AstraSol work in any tab, that tab stops and leaves a checkpoint; it does not assume the other tabs have also stopped, and the user is responsible for pausing other open tabs separately if needed.
- **No tab may, on its own authority:** expand its assigned scope, settle a product decision that hasn't been approved, implement any AstraSol-owned intelligence domain (discovery, market data, smart wallets, social intelligence, risk/safety, historical/outcome data, AI/reasoning, temporal/market-regime intelligence — per `CLAUDE.md` §3), or authorize moving Bloom to a new stage. These remain Tab 4 / user decisions only.
- **Cross-owner changes go through Tab 4.** If a tab believes a file it doesn't own needs a change, it writes the request into its own output file (never edits the other file directly) and flags it for Tab 4 to review and apply.

## File ownership (one owner per editable file — no overlapping edits)

| File / path | Owner | Other tabs' access |
|---|---|---|
| `CLAUDE.md` | Tab 4 | Read-only |
| `docs/FOUNDATION.md` | Tab 4 | Read-only |
| `docs/TOKEN_PAGE_SPEC.md` | Tab 4 | Read-only |
| `docs/TOKEN_PAGE_WIREFRAME.md` | Tab 4 | Read-only |
| `docs/DECISIONS.md` | Tab 4 | Read-only (authoritative decision log — only Tab 4 writes here) |
| `docs/PARALLEL_WORK.md` (this file) | Tab 4 | Read-only |
| `docs/visual-review/*` (mockups, HTML sources, `VISUAL_CONCEPT.md`) | Tab 4 | Read-only |
| `docs/reviews/TAB5_VISUAL_REVIEW.md` | Tab 5 | Tab 4 reads once delivered; no other tab writes here |
| `docs/reviews/TAB6_INTERFACE_REVIEW.md` | Tab 6 | Tab 4 reads once delivered; no other tab writes here |

Any new file created by a tab belongs to that tab by default; if a task needs a shared or pre-existing file touched, that's a cross-owner change and goes through Tab 4 as described above.

## Active tab assignments

### Tab 4 — Coordinator (this session)
- **Task:** assign bounded work, maintain this file and `docs/DECISIONS.md`, integrate Tab 5/6 findings once delivered.
- **Owned output:** `docs/PARALLEL_WORK.md`, `docs/DECISIONS.md`.
- **Dependencies:** none to start; integration work depends on Tabs 5/6 delivering their review files.
- **Status:** active.
- **Stop condition:** pauses immediately on actionable AstraSol work reported in this session; otherwise ongoing for the duration of this coordination effort.

### Tab 5 — Visual review (not yet opened; handoff prompt below)
- **Task:** review the desktop/mobile mockups and visual concept against the approved specification for hierarchy, readability, accessibility, and the premium/playful product direction.
- **Owned output:** `docs/reviews/TAB5_VISUAL_REVIEW.md` (new file, write-only destination for this tab).
- **Dependencies:** `docs/visual-review/desktop-mockup.png`, `docs/visual-review/mobile-mockup.png`, `docs/visual-review/VISUAL_CONCEPT.md`, `docs/TOKEN_PAGE_SPEC.md` (all read-only inputs).
- **Status:** pending — not yet opened.
- **Stop condition:** stops after writing findings to its owned file; does not edit mockups, sources, the specification, or the decision log; does not implement anything.

### Tab 6 — Interface and scenario review (not yet opened; handoff prompt below)
- **Task:** review the token-page specification and wireframes for contract clarity, mock scenarios, provenance, freshness, coverage, unavailable/error states, and future provider-substitution readiness.
- **Owned output:** `docs/reviews/TAB6_INTERFACE_REVIEW.md` (new file, write-only destination for this tab).
- **Dependencies:** `docs/TOKEN_PAGE_SPEC.md`, `docs/TOKEN_PAGE_WIREFRAME.md` (read-only inputs).
- **Status:** pending — not yet opened.
- **Stop condition:** stops after writing findings to its owned file; does not edit the specification, wireframes, or decision log; does not implement contracts, providers, intelligence engines, or live integrations; leaves unresolved methodologies and ownership decisions open rather than resolving them.

### Tabs 7–9 — Reserved, not currently needed
No task assigned. Not to be opened unless the user identifies a genuine need.

## Future implementation sessions (not authorized now)

Once repository setup and implementation are explicitly authorized by the user, future coding sessions working on Bloom code must each use a **separate Git worktree** rather than sharing a working directory, to keep concurrent edits physically isolated. **This is a recorded requirement for that future state — no worktree is being created now.** Bloom currently has no Git repository initialized; that step itself requires explicit authorization, separate from this coordination document.

## Integration process

1. Tab 5 and Tab 6 each write findings only into their own owned file under `docs/reviews/`.
2. Each review file should separate **observable issues** (concrete, verifiable problems — e.g., a contradiction between spec and wireframe, a contrast ratio that fails a stated accessibility guideline) from **subjective proposals** (style/taste calls that need the user's approval, e.g., a preferred color swap).
3. Tab 4 reads both files once delivered, summarizes findings for the user, and — only with user direction — folds any approved changes into the authoritative documents and logs the decision in `docs/DECISIONS.md`. Tabs 5 and 6 never edit `DECISIONS.md` or the authoritative docs themselves.

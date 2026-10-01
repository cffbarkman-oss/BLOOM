# Codex migration handoff — 2026-10-01

The initial GitHub commit preserves 23 original files from the existing Bloom folder: CLAUDE.md, five core documents, two reviewer deliverables, VISUAL_CONCEPT.md, seven HTML sources and seven PNGs. A minimal .gitignore was added in the isolated import copy. The original local folder was not initialized or edited by the import.

## Previous roles

- Tab 4: coordinator, authoritative documents/decision log, visual sources and rendering; latest factual/visual/Assistant pass delivered.
- Tab 5: visual review; delivered and paused.
- Tab 6: interface/scenario review; delivered and paused.

These sessions shared one folder under file ownership rules; no historical Bloom Git worktrees existed. Future coding tasks should use isolated workspaces. All sessions reported paused for migration.

## Preserved review artifacts

SHA-256:

- `docs/reviews/TAB5_VISUAL_REVIEW.md`: `599dad714432514c29d08f9b08649e1ef228ef79dcedb32cb91ae7a5fd1c5e7b`
- `docs/reviews/TAB6_INTERFACE_REVIEW.md`: `ea71a9887510f7103d35ac01d738294153a019f04b52d2dfe388ad2b9411cbd0`

Both matched the reviewers' handoffs and coordinator's checks. They describe earlier mockups/specifications; later changes are recorded in DECISIONS.md. Do not confuse the reviewers' old statements that findings were unaddressed with the integrated state. PARALLEL_WORK.md still contains stale pending/not-opened entries; the migration preserves them as-is rather than rewriting prior coordination history silently.

## Last completed pass and open decisions

The completed pass corrected risk coverage to N/5 observed, kept UNKNOWN/Unavailable out of observed counts, separated attribution confidence from clean-history claims, corrected the contradictory 34% example to approximately 19%, and restored Wallet → Developer History → Bundle/Insider → Social ordering. It also specified and illustrated the Bloom Assistant and refined the proposed visual identity. See DECISIONS.md and TOKEN_PAGE_SPEC.md for exact scope.

Final visual/brand approval remains open. So do grading, premium policy, engine ownership, verification/history methodologies, sharing timing, roadmap detail and launch readiness. A mock prototype is not validated live intelligence. New Assistant images and expanded scenarios extend what the original reviews covered; no blanket approval of all later visuals is implied.

## Next migration steps

Review Codex guidance and configure a separate development environment for this static repository. Do not scaffold an app or request AstraSol credentials. Validate preserved documents/assets first. Feature work remains paused until current CONTROL evidence establishes genuine AstraSol waiting and Charles has approved a bounded Bloom task. Continuous dispatch and automatic review/fix loops are not yet configured merely because the repository exists.

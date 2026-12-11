> **Superseded in part, 7 Dec 2026 17:26 (owner decision):** AstraSol is a separate project and no longer the priority or an ownership boundary for Bark; Bark builds its own intelligence and uses AstraSol only through an approved interface, never on the v1 critical path. The "Bloom is secondary to AstraSol", isolation-as-priority and no-duplication statements below are retired. Active rules: root `AGENTS.md` / `CLAUDE.md` and `docs/bark/context/DECISIONS.md`. Kept as history.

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

## Workflow acceptance and future controller requirements

These are requirements for the later workflow implementation, not a claim that automation exists or permission to start it now.

1. Start cloud acceptance with the selected branch and full commit SHA, applicable instruction summary, file inventory and missing-access report. Inspect setup hooks before installation; do not copy Claude hooks, permissions or machine-specific settings blindly. Record baseline failures without silently repairing them. Archived diagnostic branches have their own historical bases and are not default feature queues.
2. Prove one bounded AstraSol task through implementation, relevant checks, independent code review, requested corrections and re-review of the latest commit. Record product/architecture questions separately for Charles. A review on an older revision is not approval of later changes. Initial merge requires Charles's approval through CONTROL; deployment is a separate authorization. Required CI/checks must be configured and verified before relying on them; repository instructions alone do not enforce a GitHub merge gate.
3. Use durable task states READY, IN_PROGRESS, REVIEW, BLOCKED_USER, BLOCKED_TECHNICAL, WAITING_DATA, DONE and DORMANT. Each task needs an owner, scope, acceptance/stop conditions, exact revision, blocker evidence, retry budget, last activity and next check time. One controller owns cross-project dispatch; prevent duplicate workers with leases or equivalent coordination and repeat-safe event handling. Set explicit usage/retry limits before unattended operation; stop and report exhausted limits rather than purchasing credits or retrying forever.
4. Any useful AstraSol implementation, diagnosis, review, correction or due data assessment takes priority. A blocked AstraSol task requires checking for other independent AstraSol work. Permit Bloom only when CONTROL records fresh waiting evidence, no useful AstraSol work and a next reassessment time. Unknown/stale status pauses Bloom. When AstraSol becomes actionable, stop new Bloom dispatch, preserve any in-progress work safely and return capacity to AstraSol without adding another feature. Workers cannot override this decision to clear their own blockers.
5. Test failed checks, conflicts, user decisions, stale priority state, returning AstraSol work, duplicate events, worker failure and usage exhaustion. Verify dispatch, review, fixes and scheduled wakeups with the Mac asleep/off before describing the workflow as unattended cloud automation. A cloud coding task or a local desktop timer alone does not establish that capability. FootballOS is not enrolled in this controller.

## Context continuity and retention

Claude conversations do not automatically become Codex conversation history. The private local archive preserves located transcripts and project memories; these repository documents carry the reviewed operational context available to cloud tasks. Before resuming a specific unfinished task, reconcile its original report and exact preserved revision, and extract any needed conversation-only decisions into a dated, reviewed handoff without publishing credentials or raw private chats. Preserve approved decisions separately from proposals and historical observations.

Keep original folders, linked worktrees, Claude histories and the private backup until cloud validation and the first AstraSol implementation/review loop pass. GitHub preserves uploaded commits and branches, not local worktree relationships, ignored configuration or the full transcript archive. The verified local backup is on the same Mac; it is not an independent off-device backup. Cleanup or deletion is a separate decision.

# Repository reconciliation and ownership

## Verified remote state

Repository: [cffbarkman-oss/BLOOM](https://github.com/cffbarkman-oss/BLOOM), private, not archived, default branch main. GitHub connector reports pull/push/admin capabilities, but this is not proof of local Git transport access or permission to merge.

| Reference | Observed commit | State |
| --- | --- | --- |
| main | a1eb2d0dbc6944dc354e11ae6f0d1438ecc1097f | Protected branch |
| docs/bloom-project-recovery-2026-10-19 | 0bb590d00f89e3e3a8db6b87b18c6898a38c9bea | [Draft PR #5](https://github.com/cffbarkman-oss/BLOOM/pull/5), open and unmerged, targets main |
| docs/bloom-owner-direction-2026-10-19 | bc5b78ff3dfe05310fe07b6fa82f98e83c4e1d07 | [Draft PR #6](https://github.com/cffbarkman-oss/BLOOM/pull/6), open and unmerged, targets #5 branch |
| codex/static-workflow-checks | 24f8a96146cd51db55b8adeef521e6419b5e48a0 | Ancestor of #6 head by compare result |
| migration/codex-handoff | e9f87e1c6dadd84e03c11362f0eeba7c2e640209 | Ancestor of #6 head by compare result |

Comparisons show #6 ahead of main by two commits, static-workflow-checks by three and migration/codex-handoff by six, with zero commits behind each. No divergent work was found among the five branches returned. Only #5/#6 were returned by the open-PR query. This is a timestamped remote observation, not proof that every unpushed cloud/local change has been inspected.

The complete #6 tree contains 39 blobs: instructions, documents, static HTML/PNG assets, a static-check script and workflow. No package.json or application source tree was present. Ten recovery reports are present in the committed tree; #6 includes later amendments while #5 preserves the original snapshot. No product-decisions directory or first-build package exists at this head. Newer local plans must be reconciled without replacing older snapshots.

## Recommended integration sequence

1. Refresh branch heads/PR state immediately before any write. Abort on unexpected movement until reconciled; do not force push.
2. Preserve the current local planning tree and archive. Start a new documentation branch from the refreshed #6 head, not main, so the recovery and owner-direction ancestry remain intact. Proposed name: docs/bloom-build-baseline-2026-10-23, subject to collision check.
3. Add the current product-decisions tree byte-for-byte plus a concise current instruction/supersession notice. Retain original recovery history, review artifacts, visual assets, scripts and all unrelated files. Add no application code or dependencies.
4. Prepare a dependent draft PR targeting the #6 branch. State its dependency clearly. Keep #5/#6 unchanged and unmerged; no automatic retarget, squash, review dismissal or merge.
5. Clone/check out the verified resulting commit into a separate local directory after native Git authentication works. Proposed path: /Users/charlesbarkman/Documents/Codex/BLOOM-build. It is a proposed destination, not an existing checkout. If it already exists when execution begins, inspect and reuse only when appropriate; never overwrite it.
6. Verify Git status, exact base, imported document hashes and remote persistence. Run existing repository checks after inspecting their scope. Future implementation branches derive from this synchronized baseline under explicit coding authorization.

The old /Users/charlesbarkman/Documents/Codex/BLOOM remains a preserved documentation mirror; do not initialize Git over it, move/delete it or treat its stale CLAUDE.md as the whole current product direction. GitHub connector operations can preserve documents if separately authorized, but do not fix the Mac's Git authentication. The 403 is not a reason to extract hidden credentials or copy another project's configuration.

## Existing task and recommended ownership

Bloom - WORKING (01a15396-0e3e-73da-aa5e-4201a6ed605d, durable host) is currently idle. Its latest owner instruction holds implementation and prohibits new work until explicit decisions are relayed. Its last saved report described a clean workspace, but no current remote shell inspection was performed. Idle status does not prove its worktree is clean. No message was sent and no hold was lifted.

Recommended ownership for the first local checkpoint: Bloom - Prompts remains product coordinator and, if explicitly authorized, the sole local implementation owner in the isolated checkout. Bloom - WORKING stays parked as historical context; it is not a parallel worker. Charles retains scope, spending and merge authority. Independent review is planned before acceptance, but no reviewer is appointed or dispatched by this package. If Charles prefers Bloom - WORKING as the implementation owner, explicitly hand off ownership and arrange local native-mobile validation; its cloud environment has not been verified for those tools.

No task may infer a lease over files from these recommendations. Record the selected owner and paths before edits. One author per interface/file, no simultaneous local/cloud implementation and no cross-chat messages without explicit user authorization.

## Instruction reconciliation

Fetched the current AGENTS.md, CLAUDE.md, FOUNDATION.md, DECISIONS.md, MIGRATION_HANDOFF.md and OWNER_DIRECTION_2026-10-19.md at #6. They retain older Solana-only/late-launchpad, research-only assistant and undecided free/paid statements. Later explicit owner decisions approve the eight-network product, Solana/Robinhood depth, B/community scope and permissioned AI actions. Prepare a dated precise supersession notice before coding, while preserving historical evidence.

Keep isolation, no duplicate AstraSol intelligence, truthful mock/missing-data labels, no spending/signing/live trading and explicit implementation authority. Earlier instructions reference fresh CONTROL priority; the current owner explicitly authorizes focused Bloom planning and rejects reduced quality while working on Bloom. Do not inspect/message CONTROL to satisfy an old dispatch workflow. Any future bounded build authorization should state its Bloom scope and priority boundary explicitly while preserving AstraSol separation. No product or authority conflict is silently resolved by modifying unrelated old files.

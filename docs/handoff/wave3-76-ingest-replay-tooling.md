# Wave 3 — 76: Ingest replay tooling

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`, starting
`3ae1306` (prompt 75); clean at entry. Coordinated same-session changes
used disjoint file ownership. No Git writes; the runner owns the single
commit (`Prompt: wave3-76`) and push.

## Steps completed

1. Added the offline `bark replay` / `bark-recon replay` command.
   Mandatory dry-run, exact inclusive slot checkpoints, four targets,
   explicit journal/source and live baseline, optional scratch parent,
   pinned registry and synthetic context. Reuse the prompt-25 pipeline
   and existing discovery, search and notification adapters. Every run
   creates a unique private scratch directory, keeps the native
   intermediate pipeline snapshot, and publishes private canonical JSON
   model and consistency report via synchronized temporary-file rename.
   Projection compares the actual native `pipeline-state.bin` from an
   exact matching source/window; the other three targets compare
   scope-bound independent synthetic host exports. A pure host encoding
   helper returns the matching export structure without writing.
   Neither successful nor failing runs write the live store or source.
2. Full-journal validation precedes window selection. Accept marked
   fixture envelopes only, retain exact decimal bigint quantities and
   confirmed/finalized tracks, normalize legacy identities, count
   physical/malformed/torn/duplicate/enriched/conflicting/out-of-window
   rows, reuse first-accepted merge and conflict paths from prompt 20.
   Report original byte digest and deterministic counts/hashes by
   chain/program/commitment/source, plus per-model partition diffs
   including unavailable baselines. Report runner gap, pending and
   decode-failure sidecars, unknown extent and ordering uncertainty.
   Missing inputs are unknown, not successful empty models.
3. Build gap review plans using the existing bounded stream planner
   and prompt-25 classification: inclusive unobserved/problem slot
   intervals and separate quarantine/unknown/disabled program plans.
   No fetches or checkpoint publication to live. The explicit RPC
   source branch refuses before opening a journal or contacting a
   provider (F4/Q09; prompt 25's admission restriction).
4. Offline synthetic tests cover local equality, mismatch, absent and
   wrong-scope baseline, corrupt rows, cross-window contradictions,
   duplicate batches, exact amounts, compatible enrichments, sidecars,
   huge plans, isolation/symlink refusal, model-specific context,
   quarantine and CLI flag contracts. Actual child-process chaos
   test pauses after first scratch snapshot rename and uses SIGKILL:
   no final report, live/source bytes unchanged, fresh rerun matches.
   No existing test weakened, skipped, deleted or given new expectations.
5. Added [operator runbook](../runbooks/replay.md), command catalog,
   generated CLI help/reference and harness. Recorded scratch storage as
   a review-required privacy group without retention default; recovery
   requires current host grants and no production exception.

## Files changed

- `packages/cli/src/{entry,replay-cmd,replay-journal,replay-models,replay}.ts`
  and four new `packages/cli/test/replay*.synthetic.test.ts` files.
- CLI workspace manifest, TypeScript references and root lockfile for
  existing internal API/search/notify workspaces only; added bin alias
  (existing `bark-recon` retained).
- `scripts/{commands-doc,cli-check}.mjs`, `docs/commands.json`,
  generated `docs/commands.md`, `docs/runbooks/replay.md`.
- `packages/compliance/src/privacy-inventory.ts`, `docs/privacy-data-map.md`.
- Generated README, architecture, claims, package index, project/map
  counts, frontier registry and handoff index; this handoff.

## Audit disposition and STOP notes

No original audit ID assigned or newly closed. Existing dispositions
in [findings](../audit/findings.json), [FIX-STATUS](../audit/FIX-STATUS.md),
[WAVE2-STATUS](../audit/WAVE2-STATUS.md), including F16 and F17, are
unchanged from `3ae1306`. Reuse of prompt-20 conflict and gap semantics
and prompt-25 checkpoint/decode behavior is not a new audit closure.
AUD-016/F17 (`571d010` KEEP) stays untouched. No protected files or
regions, money calculations, signing, transactions, external runtime
dependencies, keys or secrets changed.

No STOP condition for the requested offline synthetic replay. The
operator tool never needs to write the live store. No promotion or swap
switch is implemented: a future explicit atomic adoption protocol
requires Q08/Q05 qualification and is not a dry run. RPC provider and
real-data admission remain fail-closed; see [RPC branch](../../packages/cli/src/replay-cmd.ts)
and [context boundary](../../packages/cli/src/replay-models.ts),
[frontier TODO registry](../frontier-todos.md), and the corresponding
F4/F14 TODO tests in the CLI package. Source, live and context writers
must be stopped or provide coherent detached snapshots. Local hashes
do not prove provider completeness, authoritative finality or trust.
Only projection-derived search, R1-01 discovery and launch/stage
notification slices are supported; unrelated domain histories, grants,
ACKs and external delivery cannot be inferred. No production restore
or real-data retention policy is chosen. Code written, tests passing,
independent review and production readiness are separate states.

## Verification

Baseline from [prompt 75](wave3-75-product-analytics-events.md).
Focused replay tests: 36 registered / 34 pass / 2 TODO / 0 fail.
All earlier tests retained. Initial new chaos fixture incorrectly used
two distinct launch events for a single project; corrected fixture
identity (each launch represents its own synthetic project), not the
projection contract or assertions.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,650 / 3,517 / 133 / 0 | 3,686 / 3,551 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 52/52 | 52/52 |

Exact runner verify command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

**Final full verification: exit 0.** Node v22.23.5 / npm 10.9.9.
Install, build, typecheck, workspace and system suites, all 19 offline
E2E steps and all 52 aggregate gates passed. The 36 added registrations
are 34 passing tests and two explicit frontier TODOs; no prior test
changed. Secret scan, protected-regions, frontier boundary, audit
regressions, privacy inventory, OpenAPI and generated documentation
checks passed. Frontier registry: 284 markers; privacy inventory:
41 groups and 433 reviewed evidence files. The runner independently
re-verifies and owns the single commit/push.

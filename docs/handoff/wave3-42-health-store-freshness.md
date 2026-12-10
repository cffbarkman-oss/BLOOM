# Wave 3 — 42: Health, store freshness and recency

Date: 2026-12-04

Branch: `build/wave3-2026-12`, starting commit `c414511`, clean at
entry. Coordinated agents worked on disjoint runner/store, indexer,
and status tooling sections of this prompt only. The runner owns the
single commit and push (exact trailer `Prompt: wave3-42`); no Git writes
were attempted.

## Steps completed

1. **Regression first.** Read the round-4 finding evidence, previous
   status tables and finding-specific Git history, plus the handoffs for
   prompts 32 and 39. Prior observability had already made stopped and
   not-yet-observed states non-green, but had not implemented freshness
   policy or distinct indexer states. Added synthetic regressions using
   separate file handles, an in-process HTTP request fixture and a
   controlled scheduler clock/fetcher. On the pre-fix code, the original
   runner store suite's four new regressions failed, the server's three
   store/recency regressions failed, and the five targeted indexer
   regressions failed. Specifically, a running server retained an empty
   read view after a successful writer append, reported an observed
   missing journal as healthy, lacked independent recency fields, and
   accepted old success or unvalidated indexer observations. No new
   tests use network calls.
2. **AUD-169.** Compare a local event file's device/inode, size and
   nanosecond modification/change times before public store reads.
   Ordinary changed append-only files are re-read within a 16 MiB bound;
   check stable descriptor/path metadata and complete tail before
   publishing a separately decoded candidate. Maintain canonical
   dedupe, mint buckets, detached reads, corruption diagnostics and
   single writer ownership. Own acknowledged appends update the stamp
   without a journal-wide reload; writer recovery and initial loading
   retain the existing full-journal behavior. If a running reader
   cannot establish a consistent changed image (including missing,
   replaced, truncated, same-size changed, oversized, or incomplete
   journal), retain its last verified view and expose store
   `stale-unknown` with null health observations, not a fabricated
   empty/healthy store. Completed malformed rows remain degraded. The
   read path never repairs or writes the journal. No multi-writer,
   arbitrary rewrite detection or power-loss durability guarantee.
   Tests cover ordinary separate writer and writer reopen, torn tail
   recovery, completed corruption, oversized files, deletion,
   replacement, same-size edits, truncation and a deterministic append-during-refresh race.
3. **AUD-170.** Reference scheduler accepts positive safe integer
   `freshnessWindowMs`, default max(30,000 ms, 3 × polling interval).
   It reports this fixed policy independently of retry backoff and
   distinguishes terminal loop fault from orderly stop. Health's
   indexer component now distinguishes starting, stopped, failed, stale,
   unknown and ok. Ok requires a running scheduler, recorded successful
   cycle, no current error or consecutive failures, and a valid
   observation within the window; no inferred freshness from a
   missing adapter policy. Empty successful polls qualify; failed
   persistence and observed stale cycles do not. Aggregate status
   remains ok/degraded/unknown; reader-only mode still reports
   indexer null, without claiming knowledge of a separate writer.
   Preserve independent pipeline probes, history-gap degradation,
   and stable redacted error codes. Pinned boundary age, invalid
   policy/timestamps, startup, success, ageing, stop, terminal fault
   and observer failure.
4. **AUD-175.** Track last accepted persisted row time
   (`lastAppendedAt`, append order) separately from the monotonic
   maximum accepted event time (`newestEventTime`). They are event
   block times in Unix seconds, not inferred ingestion-clock times.
   The legacy `lastEventAt` field aliases newestEventTime. Compatible
   enrichment rows count as appends; unwritten identical duplicates
   do not. Reconstruct from durable history on reopen. Health projects
   a coherent store observation and omits stale observations. Updated
   exact response contract, OpenAPI, generated standalone client and
   API changelog, including the detected breaking-change digest and
   migration instructions. See [health](../health.md).
5. **Status truth.** Added the three fixed rows to
   [WAVE2-STATUS](../audit/WAVE2-STATUS.md), then used the prompt 39
   generator for [findings.json](../audit/findings.json) and
   [OPEN.md](../audit/OPEN.md). To avoid inventing a commit hash, the
   audit-status gate accepts an exact, unique runner Prompt trailer
   reference in wave-3 rows (before commit, only the single new next
   handoff absent from HEAD may be pending). The reference remains
   stable across the runner commit; historical hash validation remains.
   Added two script tests for this behavior. The 187-entry inventory
   now records 103 fixed, 44 open, 18 partial, 21 document-only and
   1 frontier. Local fixes and passing tests are not independent
   review or production qualification.

### Changed expectations

- Exact health response tests assert the new nullable recency and
  freshness-policy fields and use a valid policy on the healthy
  external adapter; absent indexer remains null.
- Indexer component expectations now distinguish stopped/failed/starting
  from the old coarse degraded/unknown states, and an observed stale
  success is non-green. Expanded the prior bad-time regression rather
  than removing its cases; aggregate, lag and redaction assertions
  remain.
- The audit-status script tests accept a validated exact prompt trailer
  in addition to existing commit hashes.
- No existing test skipped, deleted or weakened.

## Audit disposition

| ID | Status | Reason | Commit |
| --- | --- | --- | --- |
| AUD-169 | Fixed | Bounded read refresh of separate writer appends or explicit stale-unknown; separate handles, restart and error tests | `Prompt: wave3-42` |
| AUD-170 | Fixed | Distinct readiness observations and validated successful-cycle freshness window; deterministic scheduler and adapter regressions | `Prompt: wave3-42` |
| AUD-175 | Fixed | Append-order recency separate from maximum event time; backfill, replay and reopen tests | `Prompt: wave3-42` |

## Files changed

- `packages/runner/src/{store,scheduler}.ts`,
  `packages/runner/test/{store-freshness,scheduler-freshness}.synthetic.test.ts`.
- `packages/server/src/{health,server}.ts`,
  `packages/server/test/{health-contract,observability.synthetic,surface-contract.synthetic}.test.ts`.
- `packages/api/src/wire-legacy.ts`, generated
  `packages/api-client/src/generated.ts`, `docs/openapi.json`,
  `docs/api-changelog.md`.
- `docs/{health,observability,read-routes,server}.md`.
- `scripts/audit-status.mjs`, `scripts/audit-status.test.mjs`,
  `docs/audit/{WAVE2-STATUS.md,findings.json,OPEN.md}`.
- Regenerated count/package/status documentation
  (`README.md`, `docs/{architecture,claims,package-index,state-of-the-project}.md`,
  `docs/research/bark-map.md`), generated handoff index and this handoff.

No dependency or lockfile changes, UI, protected region, protected path,
frontier decision, or money-moving changes.

## Verification

Baseline from [prompt 41](wave3-41-frontier-boundary-gate.md).
The 15 new workspace registrations comprise seven store, two scheduler,
three indexer server and three store/recency server regressions. Static
source counts are regenerated, not the runtime totals.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 2,584 / 2,498 / 86 / 0 | 2,599 / 2,513 / 86 / 0 |
| System (included in workspace) | 44 / 44 / 0 / 0 | 44 / 44 / 0 / 0 |
| Audit-status script tests | 6 / 6 / 0 / 0 | 8 / 8 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate | 45/45 | 45/45 |

Exact full runner command (without the runner-owned fetch):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

The first full run reached the runtime suite and exposed two issues:
the stale guard masked the established directory-obstructed append
failure/retry path, and a same-size rewrite test assumed the filesystem
would always advance its timestamps between immediate writes. Preserved
the existing EISDIR/uncertain-write retry path for an originally absent
journal and made the changed-metadata fixture deterministic. No existing
test was changed to accommodate the retry. The affected runner/server
suite then passed 237 registrations / 231 pass / 6 TODO / 0 fail.

**Final full verification: exit 0.** On Node v22.23.5 / npm 10.9.9,
locked install, build, typecheck, all 2,599 workspace registrations
(2,513 pass, 86 TODO, zero fail/skip/cancel), all 44 system tests,
19/19 offline E2E steps and all 45 aggregate gates passed.
The protected-region gate validated 89 regions and 12 whole-path
protections; the frontier registry retained its 177 markers. Source
test declarations increased from 2,572 to 2,587, with the existing
12 extra runtime-loop registrations unchanged. `git diff --check`
passed. The runner independently verifies and records the commit.

## STOP notes and open frontier work

No STOP condition encountered in implementation. No new frontier stub
or TODO test required: all three fixes stay in the read/health boundary.
Existing [frontier TODO registry](../frontier-todos.md) and
[F13 independent review](../frontier/README.md#f13-independent-security-review)
remain open. The F17 KEEP decision (AUD-016, `571d010`) and the protected
market/keeper code remain untouched. The runner's post40 protection
manifest and protected-changes record are unchanged.

# Wave 4 — 120: Paper leaderboards and creator rankings

Date: 2026-12-07 (Stockholm). Starting HEAD da7b4c3 (S119), clean at entry.
Read the handoff, frontier and open audit registers, S13, S66, S71,
the paper account contract and owner vision. Runner owns the commit/push.
No Git writes, apps, frontier packages, on-chain operations, network
acquisition, real funds, keys, protected regions or financial calculations.

Disposition: pass-with-limitations — test-only ranking mechanics and read contracts implemented; public publication, qualified source coverage and moderation authority remain open.

## Steps and failing-first evidence

| Step | Implementation and tests |
| --- | --- |
| 1. Periods and privacy | PaperRecords whole local inventory; SyntheticPaperLeaderboard uses day/week/all-time, first distinct completed request count, opt-in by trusted current owner; opaque random handle. In packages/paper/test/leaderboard.synthetic.test.ts: “paper leaderboard is simulated and ranks only opted-in distinct local paper fills by period”; “current visibility revocation removes rows across periods and opt-in is pseudonymous”. Failing-first compiler TS2305 (class and period type absent). |
| 2. Anti-gaming | Same suite: “paper leaderboard ignores unfilled orders and replayed request IDs and excludes the end boundary”; “paper leaderboard cannot reset into a better ranking or concatenate a reset history”; “overlap produces private paper moderation hints, never public flags”; “paper moderation hints and rankings ignore future completed activity”; “paper leaderboard refuses an oversized whole local inventory rather than ranking a subset”. Same failing-first missing exports. Three distinct completed requests and multiple fill times; reset lineage retained. Holds potential duplicate activity out of test rankings, not an account ban or misconduct finding. S66 routing remains blocked below. |
| 3. Creator rankings | packages/community/test/creator-rankings.synthetic.test.ts: “creator rankings aggregate exclusively public observed project facts”; “creator rankings deterministically share tie ranks without identity or source leakage”; “creator rankings treat missing evidence and partial holder coverage as unavailable”; “creator rankings suppress a creator with an active restriction and reflect changed public status”; “creator rankings refuse duplicate project, canonical token and unapproved identity rows”; “creator rankings refuse malformed counts and preserve observed zero”; “creator ranking snapshot rejects accessors, inherited data and sparse project arrays”; identifier and evidence identity tests. Failing-first runtime missing creatorRankings export; contradictory evidence identity regression also red before correction. No money or private data fields. Complete source/method and observation boundary required for all comparisons. |
| 4. Separate labels and fail-closed profiles | Paper/creator tests inspect exact labels, rows and non-test denials; packages/api/test/ranking-docs.synthetic.test.ts: “ranking routes are closed read-only contracts with distinct provenance” (red on absent route auth); packages/server/test/rankings-http.synthetic.test.ts: “ranking transport refuses both unconfigured read lanes” (red on missing no-store), “ranking transport requires current host grants and accepts only closed reads”, “ranking transport shows only opted-in paper pseudonyms and current public observations”, “configured ranking reads remain unavailable outside the test profile”; “creator ranking transport cannot rank a cohort from the future” (red before timestamp guard). All ranking-data envelopes and nested rows labelled; ordinary standard errors have no ranking data. |
| 5. Read API, client, API docs | packages/api-client/test/rankings.synthetic.test.ts: “ranking client preserves separate provenance and closed reporting shapes”; “ranking client rejects missing provenance, private identities and economic fields” (failing-first TS2345 unknown operations). Integration test scope-rate-contract.synthetic.test.ts: “synthetic ranking routes require exact read scope and a current bound principal”; both new routes added to exhaustive OpenAPI GET, scope, status and quota matrices, actual local record/observed-fact fixture. See [ranking API](../rankings.md), [paper](../paper.md), [OpenAPI](../openapi.json), [API changelog](../api-changelog.md). |

## Files and existing assertions

- Paper: src/leaderboard.ts, leaderboard-access.ts, records.ts, index.ts;
  synthetic tests. Existing ledger and simulator calculations unchanged.
- Community: creator-rankings.ts, index.ts and synthetic tests; uses current
  compliance gate. No moderation action or private-content source called.
- API: wire-rankings.ts, route table, exports, budget inventory, tests;
  server ranking handler and dispatch, synthetic HTTP tests; standalone
  generated client and client tests. Internal paper workspace edge moved
  from server devDependency to dependency; lockfile generated with npm.
- Integration: seed-only fixture, OpenAPI client/route and scope/rate
  matrices; docs/surfaces.json, OpenAPI/route generation and Q05 hook
  coverage, API changelog, ranking and paper API docs.
- Privacy: one review-required inventory group for process-local
  visibility/handle association, explicit Q05 retention fixture row,
  reviewed data-map evidence, no durable consent or erasure adapter.
  Generated package, count, TODO, graph, handoff, route and compliance
  registers refreshed by their scripts.

Existing pinned route budget fixture adds two 60 per 60-second windows;
all prior route assertions remain. Exhaustive route scope/rate and
GET/response matrices now include the two added operations (182 to 184).
Existing generated-client response examples retain prior schemas and add
valid pseudonym/public creator ID patterns. Privacy fixture coverage
extends from 43 to 44 groups with an explicit unresolved Q05 row. The old creator-schema closure test asserted additionalProperties:false and forbidden fields on each Creator-named object. The new CreatorRankingsDto is a discriminated union; the same assertions now apply independently to its exactly two closed branches. All existing creator objects retain the original assertions.
No prior test is removed, skipped or weakened.

## Limitations and audit disposition

decision-needed: Q05 Which counsel-approved privacy, identity scope, publication and retention conditions apply to paper visibility and rankings, and to creator public-data rankings? Require an approved scoped policy, current identity/consent binding, privacy adapter (including withdrawal, export and deletion/restore), and independent G10 review. The existing unassigned public competition contract stays denied.

decision-needed: Q04 Which duplicate-account review grounds and eligibility consequence apply? Require approved paper-specific conduct/anti-gaming policy and evidence review; repeated local quote references are hints, not a person-level linkage or proof.

decision-needed: Q06 Who may review and adjudicate a paper ranking hint? Require paper target taxonomy, actor grants and an independent appeal/review workflow. S66 has only profile/post/token/launch targets; no fabricated social report, automatic restriction or staff export was added.

decision-needed: Q08 Which durable store and recovery/consent contract qualifies complete local lineage and visibility? Require qualified multi-writer persistence, replay fencing, erasure/withdrawal handling and independent recovery evidence. Current state is in process memory.

decision-needed: Q09 Which observed public sources and methodology establish complete launched-project and distinct holder-owner count cohorts, identity and moderation provenance? Need qualified complete observations, including launch/start/end counts, consistent method and comparable windows, not the largest-account subset; simulator calibration requires qualified F15 evidence.

blocked: Public paper competition remains unassigned. Require an explicit approved ranking policy (not inferred from Q12), calibrated simulation and evidence-backed criteria. Fixture thresholds do not grant activation.

blocked: Actual creator ranking observations are unavailable; existing holder projections are truncated. Require a qualified public cohort feed with complete counts and visibility/moderation binding.

blocked: S66 duplicate hint intake is unavailable until paper-specific authority and target taxonomy exist. Private host-only review hints are implemented.

No original audit ID assigned or closed; no F-item closed. F14-18 and
F15 remain pending; all previous audit and frontier dispositions retained.
Code/tests, independent review and production readiness are distinct.
Synthetic observations do not qualify a provider or a participant.

## Verification

Baseline from S119. Exact command, omitting fetch per read-only Git override:

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4278 / 4137 / 141 / 0 | 4307 / 4164 / 143 / 0 |
| System (included in workspace) | 87 / 87 / 0 / 0 | 88 / 88 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 73/73 | 73/73 |

Paper focused: 89 registered / 82 passed / 7 TODO / 0 failed.
Creator focused additions: 11 registered / 10 passed / 1 TODO / 0 failed.
Focused generated client and integration suite: 47/47. A new test title was shortened after a mnemonic-shape false positive; no scanner or assertion changed.
First full attempt: install/build/typecheck passed; workspace registered 4307, with one failure in the existing creator-schema closure assertion. Extended that test for the new two-branch ranking DTO as described above; all existing tests retained. Second full attempt: exit 0.

**Final full verification: exit 0.** Locked install, build and typecheck
passed. The workspace added 29 registrations (27 pass and 2 frontier
TODOs); all 4,307 registrations completed with 4,164 pass, 143 TODO,
zero failures, skips or cancellations. System: 88/88. Offline E2E: 19/19.
All 73 aggregate gates passed, including the secret scan, scope and
protected-region checks, privacy inventory (44 groups), Q05 hook coverage
and OpenAPI compatibility (184 routes). No opt-in command applies.
Runner independently re-verifies and commits the tree.

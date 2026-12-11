# Wave 3 — 81: Frontier status register

Date: 2026-12-05 (Stockholm). Branch `build/wave3-2026-12`, starting at
`12b23c3` (prompt 80), clean at entry. Runner commit reference:
`Prompt: wave3-81`. The runner owns the commit and push. No Git writes,
fetches, branch switches, keys, or network calls in tests.

## Steps completed

1. [frontier-status.mjs](../../scripts/frontier-status.mjs) uses read-only
   Git log with NUL-framed full commit identities, subjects and Git-parsed
   trailers (rather than matching arbitrary commit body text). Selects
   each prompt's latest reachable attempt in Git topological/newest-first
   order, not its latest successful attempt. Recognizes the five requested
   dispositions and the legacy STOP-RECORDED subject convention. Missing,
   ambiguous, or contradictory commit metadata records the hash in a STOP
   diagnostic and still processes remaining records. No green verification
   or absent evidence is interpreted as pass. Matches explicit handoff
   dispositions, blocker and decision-needed lines; rejects missing or
   duplicate dispositions, unknown Q IDs, mismatched records, and unknown
   assumption references.
2. Generated [STATUS.md](../frontier/STATUS.md) with the per-prompt result,
   gate, commit, disposition, blockers, Q questions, and assumption
   evidence, and all Q01–Q17 reverse-map rows. It distinguishes applicable
   from invoked assumptions; only a structured invocation record provides
   evidence of invocation. Unrecorded invocation is unknown. Reverse-map
   entries come from explicit blocker/decision lines and Q references in
   non-pass dispositions and explicit legacy STOP subject reasons, not from
   all prose mentions or assumption
   replacement decisions. Empty map cells are not question closures.
3. Added the `frontier-status` check and its separate selftest gate to the
   shared aggregate manifest, verification index and review inventory.
   `--write` records interpretable evidence and STOP diagnostics even on
   malformed inputs, but returns nonzero in that case; `--check` detects
   drift, validation problems and missing outputs without writing. Full
   Git history is required. Narrowly extended the existing handoff index
   to accept canonical Astra filenames and retain separate stable newest
   wave and Astra prompt references (no self-referential commit hash).
4. Added offline [synthetic history fixture](../../scripts/frontier-status.synthetic.json)
   and [18 status selftests](../../scripts/frontier-status.synthetic.test.mjs)
   covering all five results, legacy fallback, retries, Q reverse map,
   assumptions, malformed/missing/duplicate/conflicting trailers or
   dispositions, fenced examples, unknown IDs, STOP continuation, empty
   branch and write/check drift. Two additive handoff-index tests cover
   Astra filename validation, ordering, and stable references.

### Scope and runner integration

Only HEAD's reachable history and local handoffs/assumptions are inputs.
Round 1's separate ref `frontier/astra-2026-12` is **not** an ancestor
of this checkout, and the current branch contains no Astra handoffs or
ASSUMPTIONS.md. The actual generated table is therefore empty (unknown /
unavailable, not passed), with all seventeen question rows. It is
independent of which unrelated refs CI happens to have fetched.

Read-only inspection of the separate round-1 ref established the actual
trailer, STOP subject, disposition and applicable-assumptions formats.
If that history becomes reachable, missing results without STOP-RECORDED
at `fabb67e` (A01), `af93f8d` (A07), `6b47daa` (A11), `cafed1c`
(A15), and `7068cff` (A18) require explicit evidence; the first, third,
fourth and fifth also lack a formal disposition line. A07's handoff
records STOP but the commit lacks its required trailer/subject marker.
These external-to-HEAD records are not current branch results. No positive
verdict is inferred from the legacy prose, and the tool will record the
identities and fail closed if such records become reachable. The r2
runner must not fabricate replacements for old commits or amend history.

For r2, include one `Prompt: astra-<round><number>`, `Gate:` and
`Result:` trailer in each prompt commit and the explicit handoff
disposition and question lines. After the Astra prompt commit exists,
run `node scripts/frontier-status.mjs --write` and publish the generated
status in a separate non-Astra metadata commit, then run the branch's
final verification. T3 must run the status gate after that metadata commit,
not as a prerequisite to creating the Astra prompt commit. A commit
cannot record its own hash. Unmatched handoff: unknown status, gate
failure until the commit exists. Reconcile any round-1 handoff-index changes during the
r2 integration. No server logs or mutable foreign refs are required.

## Files changed

- `scripts/frontier-status.mjs`, `scripts/frontier-status.synthetic.json`,
  `scripts/frontier-status.synthetic.test.mjs`; generated `docs/frontier/STATUS.md`.
- `scripts/check-all.mjs`, `docs/verification.json`, generated
  `docs/verification.md`, generated `docs/review/attack-surface.md`;
  `docs/privacy-data-map.md` (reviewed nonstore documentation generator).
- `scripts/handoff-index.mjs`, `scripts/handoff-index.test.mjs`,
  generated `docs/handoff/INDEX.md`, this handoff.

All existing tests and expectations are unchanged. No packages,
apps, programs, protected paths/regions, audit approval ledgers,
dependencies, runtime behavior or money-moving logic changed. The
F17 KEEP decision remains untouched.

## Audit disposition and STOP notes

No audit finding was assigned to this metadata task; **zero new
closures** or new F16 deferrals. Prior dispositions, including
AUD-016/F17, remain in [audit OPEN](../audit/OPEN.md);
[frontier TODO registry](../frontier-todos.md) (286 markers) unchanged.
No STOP condition in reachable branch history. Round-1 external history
limitations are recorded above, without guessing or importing its data.
Code written and tests passing do not establish independent review or
production readiness.

## Verification

Baseline from [prompt 80](wave3-80-public-devnet-corpus.md).
Script selftests are separate from the workspace runtime suite; system
tests are included in the workspace count.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,686 / 3,551 / 135 / 0 | 3,686 / 3,551 / 135 / 0 |
| System (included in workspace) | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |
| Frontier status script selftests | 0 / 0 / 0 / 0 | 18 / 18 / 0 / 0 |
| Handoff index script selftests | 11 / 11 / 0 / 0 | 13 / 13 / 0 / 0 |

Exact runner command (fetch omitted per runner override):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

First full run: exit 1 at the secret-scan gate (136 s). Install,
build, typecheck, workspace/system tests and E2E passed. The scanner
flagged three ordinary text lines (one handoff, two new test labels)
as seed-shaped. Reworded them for clarity; no scanner, allowlist,
fixture data or test assertion changed. Focused secret scan and all
31 script selftests then passed.

**Final full verification: exit 0** (415 s; Node v22.23.5; npm 10.9.9).
Workspace: 3,686 registered, 3,551 pass, 135 TODO, 0 fail.
System: 76/76 pass. Neither suite skipped or cancelled tests.
Offline E2E: 19/19. Aggregate: all 56 gates passed (61 expanded CI
verification entries), including repeated unit/system tests, the
new status and selftest gates, protected-regions and frontier-boundary.
The runner independently re-verifies; it owns the final commit.

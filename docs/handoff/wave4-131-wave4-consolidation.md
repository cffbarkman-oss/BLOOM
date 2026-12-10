# Wave 4 prompt 131 — Sol round-3 consolidation

Date: 2026-12-07 (Stockholm). Parent `ca5bbe6f` on the runner-selected
continuation `frontier/round3b-2026-12`; clean on entry.
The runner owns the sole prompt commit and independent postcommit check.

Disposition: pass-with-limitations — the status history, risk-ordered review checklist, draft PR description and round-4 inputs are consolidated; execution records for S109 and S110 are unavailable.

## Steps and evidence

This change is documentation and deterministic regeneration of existing
inventories, not a product implementation or qualification assessment.
The three requested companion filenames required a narrow extension of
the existing handoff generator, with a failing-first regression below.
None of the new prose introduces runtime behavior or a policy selection.
A failing-first executable test of the accuracy of consolidation
prose, an absent runner record, a proposed human review or a draft PR is
not applicable. The historical and generated records remain the authorities.
The following existing gates and tests check their underlying contracts:

| Step | Deliverable | Verification |
| --- | --- | --- |
| 1 | [WAVE4-STATUS.md](WAVE4-STATUS.md), one row per planned S83–S131 prompt; historical limits, closures and findings | Read-only reachable Git history (prompt/result trailers), corresponding handoffs, [INDEX](INDEX.md), [OPEN](../audit/OPEN.md) and [R3-OPEN](../audit/R3-OPEN.md). `scripts/handoff-index.test.mjs`: “consecutive wave4 and Astra prompt commits mature the prior HEAD row before committing”; `scripts/audit-status.test.mjs`: “audit self references reject each row if its own referenced finding did not change”; `scripts/r3-audit-status.mjs --check`. No fabricated result for an absent record. |
| 2 | [WAVE4-REVIEW-CHECKLIST.md](WAVE4-REVIEW-CHECKLIST.md), human checks by risk and required evidence | `scripts/frontier-status.synthetic.test.mjs`: “skipped attempts stay visible in generated skip runs after a later retry”; `scripts/frontier-gates.mjs` validates the open gate register, `scripts/r3-audit-status.mjs --check` validates the findings register. The checklist is a request for review, not independent review evidence. |
| 3 | [PR-ROUND3.md](PR-ROUND3.md), draft description for T3 | Compared the canonical gate/signatory table, test/CI commands and decision register to the owner-supplied runner context; `scripts/verify-index.mjs --check`, `scripts/frontier-gates.mjs`, `scripts/recon-decisions.mjs --check`. N8 and N9 are decisions of limited scope; Q01–Q17 and N1–N7 remain unanswered. No hosted PR action. |
| 4 | Regenerated package/index, counts, TODO, audit, frontier, boundary and verification inventories using their generators | `scripts/project-docs.test.mjs`: “check mode rejects drift without writes”; `scripts/arch-graph.test.mjs`: “stale graph fails the offline check and regeneration preserves historical sections”; `scripts/handoff-index.test.mjs`, `scripts/frontier-status.synthetic.test.mjs`, and the existing aggregate gate manifest in `scripts/check-all.mjs`. New test `wave4 consolidation companions belong to S131 and require exact links` in `scripts/handoff-index.test.mjs`: failed first on the unrecognized WAVE4-STATUS filename, then passed with the narrow companion allowlist. It verifies exact owner links, wrong-owner and absent-owner rejection, and rejection of unrecognized names; companions do not create fictitious index rows. Existing assertions are unchanged. See execution below. |
| 5 | Round-4 priorities in the review checklist and status/PR cross-links | Compared outstanding review, qualification, evidence, policy and scope items against the source handoffs and registers. `scripts/audit-regressions.mjs`, `scripts/test-todos.mjs --check`, `scripts/r3-audit-status.mjs --check`; no new behavior to test. |

There were 46 committed Sol prompts before this change (16 pass, 30
pass-with-limitations). No reachable Sol STOP or skip record for this
range; two planned prompts lack a recorded result. An unrecorded attempt
is not a skip verdict or a passing check. S131 is a prospective runner
commit until the runner records its trailer, so no self-referencing hash
is asserted.

blocked: S109 — no reachable execution commit, handoff or skip record. A runner log with the recorded result, a validated matching commit/handoff or an independently verified replay and properly recorded outcome would supply the missing evidence.
blocked: S110 — no reachable execution commit, handoff or skip record. S111's note about earlier build artifacts does not establish the result. A runner log with the recorded result, a validated matching commit/handoff or an independently verified replay and properly recorded outcome would supply the missing evidence.

## Findings and remaining work

No AUD, F, G or R3 finding is newly closed, opened or reopened by this
consolidation. Current legacy audit inventory: 187 findings (164 fixed,
17 partial, 4 frontier, 2 open); unresolved 23. R3 plus F13 register:
73 findings (23 closed by model review, one reopened and 49 otherwise
unresolved); unresolved 50. Those are separate catalogs, and review
closure is not gate passage. See [OPEN](../audit/OPEN.md),
[R3-OPEN](../audit/R3-OPEN.md) and [GATES](../frontier/GATES.md) for
per-ID status. All G1–G11 remain open; no candidate selected.
The checklist routes next-round work to the remaining high-risk reviews,
unresolved evidence and scoped recon defects, TODOs, durability and
qualification, and the missing prompt records. The A39 independent review and A40 frontier consolidation are
still subsequent to this prompt. Inherited owner, evidence and
qualification limitations are recorded in WAVE4-STATUS and PR-ROUND3;
they are not new decisions made at this consolidation.

Files: the three consolidation companions, this handoff, generated
`docs/handoff/INDEX.md`, `docs/review/attack-surface.md`,
`scripts/handoff-index.mjs` and `scripts/handoff-index.test.mjs`.
Regenerated `docs/frontier/STATUS.md` and the other registered inventories
with their scripts; the remaining generated files are byte-identical.
No package, program, app, dependency, authorization or protected region
changes. No existing test expectation changed. No network capture,
mainnet, key, fund, signing or sending action.

## Verification

Baseline from S130 at the checked-out parent. The handoff change adds
one test registration in the separate documentation selftest gate, not
in the workspace runtime suite. Runtime counts are not source declaration counts
(70 workspaces, 4,309 declarations; 147 unit TODO declarations and five
other TODO declarations).

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4413 / 4266 / 147 / 0 | 4413 / 4266 / 147 / 0 |
| New documentation selftest (separate) | 0 / 0 / 0 / 0 | 1 / 1 / 0 / 0 |
| System (included in workspace) | 90 / 90 / 0 / 0 | 90 / 90 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 80/80 | 80/80 |

Exact check (base reference refreshed by runner; read-only Git):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

No item-specific opt-in run is required for this documentation change.
The runner performs the postcommit check outside this read-only worktree.

**Full verification: exit 0** (Node 22.23.5 / npm 10.9.9). Locked
install, build and typecheck passed. Workspace and system results match
the table, with zero skipped or cancelled tests. Offline E2E passed all
19 steps; all 80 aggregate gates passed, including the new companion
regression and unchanged scope, protection, audit and secret-scan gates.
The aggregate gate report is full mode, status passed, qualification
not evaluated. No hosted, live, or production qualification run.
The four consolidation documents also passed a local relative-link check
and their text passed the existing secret-shape scanner. All registers
were regenerated with their scripts; the runner owns the independent
postcommit check.

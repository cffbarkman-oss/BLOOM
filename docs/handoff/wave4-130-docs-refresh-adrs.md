# Wave 4 prompt 130 — Round-3 architecture and ADR refresh

Date: 2026-12-07 (Stockholm). Parent `1be16489`, clean on entry.
The runner owns the sole prompt commit and postcommit check.

Disposition: pass — six process ADRs, current architecture and state, and boundary and runner cross-links refreshed without changing code or approval status.

## Steps and evidence

All steps are documentation and deterministic regeneration of existing
inventories. No new behavior or source declarations are introduced, so
a failing-first runtime assertion is not applicable to the prose,
diagram or cross-links. Existing assertions are retained unchanged.
The generator drift checks already test the relevant failure modes.

1. **Round-3 ADRs** in `docs/adr/`, numbered 0009–0014. Source handoffs
   and original introducing commits are linked in each ADR. Regression
   evidence for the documented decisions:

   | ADR | Existing test and file |
   | --- | --- |
   | 0009 self-referencing registers | `scripts/handoff-index.test.mjs`: “consecutive wave4 and Astra prompt commits mature the prior HEAD row before committing”; `scripts/frontier-status.synthetic.test.mjs`: “synthetic runner commit preserves a pending STATUS without regeneration; later history requires the exact hash”; `scripts/audit-status.test.mjs`: “audit self references reject each row if its own referenced finding did not change”; `scripts/check-protected.synthetic.test.mjs`: “self approvals bind exact regional and whole-path changes before and after the runner commit”. |
   | 0010 recon owner-decision fence | `packages/frontier/test/decision.synthetic.test.ts`: “no profile selection or frontier flags release an unanswered recon decision” and “answered metadata without the expected decision id or independent release cannot authorize effects”; `scripts/recon-fence-sites.synthetic.test.mjs`: “recon fence inventory distinguishes test calls and unknown positional arguments”. |
   | 0011 per-package protections | `scripts/check-protected.synthetic.test.mjs`: “granular app, frontier and program protections require separate exact-digest approvals”; `scripts/check-commit-scope.synthetic.test.mjs`: “round3 checks all parents and rejects an intermediate violation” and “an independent named region grant still requires the exact audit and digest approval”. |
   | 0012 skip records | `scripts/skip-record.synthetic.test.mjs`: “historical skip retains unknowns and demands explicit unverified inference”; `scripts/frontier-status.synthetic.test.mjs`: “skipped attempts stay visible in generated skip runs after a later retry”; `scripts/handoff-index.test.mjs`: “a skip-only commit needs regeneration and a later retry preserves its skipped attempt”. |
   | 0013 recorded-corpus lane | `scripts/frontier/corpus-lane.recorded.test.mjs`: “A09b buy and sell retain provenance, unknown economic state and the full qualification deficit”; `scripts/frontier/recorded-inventory.synthetic.test.mjs`: “F2 inventory distinguishes missing, partial and manifest-verified empty directories”; recorded-fixture gate. |
   | 0014 author-split reviews | `scripts/r3-audit-status.mjs --check`, `scripts/frontier-gates.mjs`, findings reference checks and existing review reports. Reviewer independence and human sign-off cannot be asserted by a new executable test; the checks validate the existing recorded dispositions only. |

2. **Architecture:** `docs/architecture.md` adds a Mermaid diagram of
   recon contracts, isolated implementations, programs and app
   composition with import, edit, runtime, verification and review
   boundaries. The original sketch is marked historical. The generated
   manifest graph remains authoritative for actual workspace edges.
   `scripts/arch-graph.test.mjs`: “graph includes isolated workspace nodes, sorted direct edges and separate dependency fields” and
   “stale graph fails the offline check and regeneration preserves historical sections”.
   `scripts/check-frontier-boundary.synthetic.test.mjs`: “recon source and tests cannot import an implementation or an app”.
3. **State and inventories:** `docs/state-of-the-project.md` now
   distinguishes historical observations, source declaration counts,
   actual prior test results, round-3 work, review findings and gated
   qualification. The generated audit block is retained as the
   conservative earlier status inventory; current OPEN and R3-OPEN
   links route to their own records. Ran `project-docs.mjs --write`,
   `arch-graph.mjs --write`, `index.mjs`, `counts.mjs --write`,
   `frontier-todos.mjs --write`, `audit-status.mjs --write`,
   `r3-audit-status.mjs --write` and `frontier-gates.mjs --write`
   under `scripts/`. Generated data already current apart from handoff
   rollover. `scripts/project-docs.test.mjs`: “inventory preserves open residuals”
   and “check mode rejects drift without writes”;
   `scripts/package-sections.test.mjs`: “package sections cover the actual workspace inventory with source-linked APIs and constrained status words”.
4. **Cross-links:** `docs/frontier-boundary.md` and
   `docs/runbooks/runner-commit-protocol.md` link the ADRs, CI policy,
   evidence lanes and review inventory. Documented the continuation
   branch, exact skip-only protocol and stable provenance, and
   distinguished runtime decision metadata from N8/N9 approvals.
   Existing regression coverage in steps 1–2, including the handoff
   rollover and skip tests, checks the underlying contracts.
5. **Claims:** all changed documents distinguish code, tests, model
   review and production approval. No executable behavior to test
   failing-first; the review status and frontier-gate checks validate
   recorded evidence, not readiness. No change to tests, expectations,
   decisions, protections, assumptions, findings or gate statuses.

## Scope and residual status

No new blocked or decision-needed sub-item in this documentation task.
No AUD, F or G IDs closed or newly assigned. All existing open and
reopened findings, TODOs and G1–G11 retain their dispositions. Q01–Q17
and N1–N7 remain unanswered; N8 and N9 are recorded owner decisions
with limited test/review scope, not runtime authority. The unpublished
S101 corpus, incomplete native qualification and independent human,
external, counsel and owner approvals remain unavailable as described
in the linked source records. No evidence was added to those lanes.
No network capture, mainnet, key, fund, signing or sending action.
No package, program, app, dependency or protected-region changes.

Files: the six new ADRs, architecture, state, frontier boundary, runner
protocol, this handoff and generated handoff/status registers.
No manual edits to generated sections or tables.

## Verification

Baseline measured in S129. This docs-only change introduces no test
registrations; the after column records the full workspace test run,
not the smaller generated source count.

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4413 / 4266 / 147 / 0 | 4413 / 4266 / 147 / 0 |
| System (included in workspace) | 90 / 90 / 0 / 0 | 90 / 90 / 0 / 0 |
| Offline E2E | 19/19 | 19/19 |
| Aggregate gates | 80/80 | 80/80 |

Check command (runner refreshed base reference):

```sh
npm ci && npm run build && npm run typecheck && npm test && npm run test:system && node scripts/e2e.mjs && npm run check
```

No new scripts or opt-in runs required. The runner performs independent
postcommit verification after writing its commit.

**Full verification: exit 0** (Node 22.23.5, npm 10.9.9). Clean install,
build and typecheck passed. The workspace and system suites exactly
match the counts above, with zero skipped or cancelled tests. All 19
offline E2E steps and all 80 aggregate gates passed. The gate report
is full-mode passed, with qualification not evaluated.
The preliminary scanner flagged an ADR prose line as a word-run shape;
the line was clarified before the full run. No scanner rule or
allowlist changed. No hosted, live or production qualification run.

# A27 independent review of Sol recon and process gates

**G6 recon verdict — fail.** The two S88 discovery fixes hold. The process gates still depend on external scope authorization and incomplete coverage of transitive local imports. Capture and drift also fall short of the runner's read-permission contract.

**G11 recon verdict for AUD-006 and AUD-050 — pass-with-conditions (model review), decisions pending.** The fences hold for the unresolved decisions. Human G6 review, Charlie's assumption confirmation and Charlie's G11 release authorization remain outstanding. The separate S98 frontier verdict remains fail. [Gate definitions](../frontier/GATES.md) · [S98 review](R3-REVIEW-G11-frontier.md)

Reviewer **GPT-6.2-Astra**, reviewing GPT-6.2-Sol under the runner's author assignment. Review head `e0a9aee`. A21b-2 ended at prompt 79. This review covers S80–82 (`12b23c3`, `841d82c`, `53d5d3c`), S83–87 (`5119877`, `a7b56bd`, `2692bae`, `8853b84`, `5a3ce06`) and S88 (`a436d68`). A06c/A07c are relevant only for the current fence disposition. Their independent reviewer was Sol. All behavioral observations below use local synthetic inputs.

## Process gate evidence

| Gate | Model verdict | Evidence and limits |
| --- | --- | --- |
| S81/S83 STATUS, INDEX and protected approvals | pass-with-conditions (model review) | The existing temporary-Git tests reject an adjacent-only edit with a self approval before and after the synthetic commit. A later approval for an earlier change also fails. The digest check compares the introduction to every parent. STATUS compares the whole document against the two allowed representations at the introducing HEAD. Changing the prior row to pending or changing its text produces a stale-register error. An unrelated later commit ends the HEAD exception. INDEX checks the introducing entry and preserves skip attempts. |
| S84 reporter and matrix | pass-with-conditions (model review) | The mutation child requests TAP explicitly. The reporter selftests check literal invocations. CI selects the event revision after fetching the base, runs both Node 22 and 24 and retains the aggregate command on both. The reporter and reconciliation suites passed 31/31 on cached Node 24.22.1, including the mandatory mutation regression. See the handoff for full-suite results. |
| S85 commit scope | fail | Existing Git trailer tests reject a body impersonating a trailer and conflicting trailers. The component rejects a wave4 frontier-package edit, a mismatched subject, and an exception for another prompt or path. The source checks every parent. The successful exact-exception control also exposes a separate authorization dependency (001). Consistent subject/trailer strings establish classification only. |
| S86 package boundary | fail | The existing temporary workspace rejects both a direct export and a helper re-export of a frontier package inside recon. The scanner recognizes named, star and type-only exports. Its coverage ends at the ownership boundary described in 002. |
| S86 owner decisions | pass-with-conditions (model review) | The public entry reads the module-relative decision register. Every evaluator branch denies, including a matching recorded decision. The compiled synthetic child-process regression sets frontier flags and varies the profile across unset, empty, unsupported, production, test, devnet and localnet. Each Q/N call throws with the expected site and question. N8/N9's narrow owner approvals confer no runtime permission. |
| S87 skip records | pass-with-conditions (model review) | The extra-code case fails the exact changed-path test. Admission also requires a single parent, matching prompt, unique skipped result, a regular newly added blob and a matching base. Git parsing, immutable record validation, redaction controls and preservation of historical unknowns have separate synthetic tests. |

Gate evidence includes existing temporary Git histories, in-memory parent/path cases, temporary module trees and child environments. Three additional offline review cases passed. A temporary Git history supplied real parent diffs and parsed trailers for a wave4 frontier edit and a skip containing code. Each produced its expected refusal. A recon barrel re-export of @bark/frontier-gates produced one diagnostic at the export site. In a third case, replacing the older row’s hash with the valid introducing HEAD hash made STATUS stale. The boundary and scope findings below are static review findings or existing component evidence. No new end-to-end gate circumvention was executed. [Scope regressions](../../scripts/check-commit-scope.synthetic.test.mjs) · [Boundary regressions](../../scripts/check-frontier-boundary.synthetic.test.mjs) · [STATUS regressions](../../scripts/frontier-status.synthetic.test.mjs)

## Corpus and drift

S80 discovery permits only the devnet argument and pinned candidate IDs. The network operations reachable from discovery/capture are finalized signature listing and the two transaction views. S82 drift requests finalized account information from exact public cluster roots. On these paths the CLI reads public configuration, schemas, retained observations or the program inventory. There is no wallet discovery, keypair loader, signing primitive or transaction-submission method. Credential mode is omit and redirects are refused. Userinfo, query and fragment rejection are covered by the existing stubbed negative tests. Direct capture's path handling and cluster authorization need separate fixes.

The nested v2 transaction, v1 wrapper and manifest require recorded provenance. The fixture records the declared cluster, with no separate capture profile in the closed schema. Membership, digest and discriminator checks establish internal consistency. They cannot establish endpoint identity or economic parity. This checkout has no published corpus under `fixtures/recorded`. The drift inventory has no mainnet lookup row. Review evidence is offline and synthetic. No provider, deployment, G7/G8 evidence or funded outcome qualified. **S80 and S82 verdicts — fail** under the round-3 network and provenance requirements.

## Open findings

| Finding | Severity | Required evidence |
| --- | --- | --- |
| [R3-RECON-001](r3-repros/R3-RECON-001.synthetic.repro.md) | High | Bind prompt exceptions to independent runner authorization. Verify that a candidate's own policy and digest approval cannot authorize an unassigned file. |
| [R3-RECON-002](r3-repros/R3-RECON-002.synthetic.repro.md) | Medium | Cover transitively reachable local exports or reject unclassified local targets. Demonstrate rejection at the recon entry point. |
| [R3-RECON-003](r3-repros/R3-RECON-003.synthetic.repro.md) | Medium | Check canonical mainnet permission before capture and require a trusted devnet binding. Verify denied requests make zero transport calls. |
| [R3-RECON-004](r3-repros/R3-RECON-004.synthetic.repro.md) | Medium | Reject non-root direct capture URLs before transport. Preserve URL redaction and the valid public-root control. |
| [R3-RECON-005](r3-repros/R3-RECON-005.synthetic.repro.md) | Medium | Require canonical runner permission in addition to drift-specific admission when the inventory contains mainnet rows. Verify on stubs. |
| [R3-RECON-006](r3-repros/R3-RECON-006.synthetic.repro.md) | Low | Bind the recorded filename marker to writer, manifest and validator, with explicit handling for existing files. |

## S88 and G11 recon evidence

**S88 — pass-with-conditions (model review).** Both original JavaScript specifications from the F13 Markdown reports ran individually against the built workspace with the test profile. F13-RECON-001 passed for a populated and an empty page. The focused HTTP and projection tests also check filtered-empty results, detached row labels and refusal on inconsistent provenance. F13-RECON-002 passed for the accepted control and the cursor-unrepresentable ID. Additional tests cover scoped wire length, UTF-8/escaping, persisted-state replay and multipage rebuild. Both F13 recon findings are closed for their original synthetic regression contracts. The historical fix commits and status sources are preserved. [Original 001](f13-repros/F13-RECON-001.repro.md) · [Original 002](f13-repros/F13-RECON-002.repro.md)

For AUD-006, a missing or incomplete status moves the in-flight order to unknown reconciliation with replacement disabled. Later height alone cannot expire it. The expiration pass covers quoted and signed orders only. The order-state and file-store suites cover late finality and restoration. N1 still needs Charlie's definition of replacement evidence. The general recovery adapter limitation remains in R3-G11-001.

For AUD-050, the first operation of splitFee fences every profile other than explicit test. The regression exercises non-test refusal before invalid amounts can reach calculation. The divisible test vector characterizes existing arithmetic only. Q03 still needs Charlie's recipient rate basis and rounding decision. No candidate selected. [Fee regression](../../packages/launch/test/fee-basis.synthetic.test.ts) · [Reconciler](../../packages/execution/src/order-state.ts)

## 2026-12-06 — S100 scope note

The six R3-RECON rows are marked fixed pending independent review by Sol's S99 `e3099c9`. S100 is independent review of Astra A28–A30, not independent review of Sol-authored S99. No closure verdict was issued on those six rows; a different reviewer must review the S99 changes. The generated [R3-OPEN.md](R3-OPEN.md) preserves all six as unresolved.

## 2026-12-20 — Independent review verdicts for R3-RECON-001 to 006

Source: the bark-queue report `rev-r3-recon-fixes-independent` of 2026-12-15. A fresh Opus 5.5 session that wrote none of Sol's S99 fix `e3099c9d` reviewed that fix on `main` at `4bf83d3e`. This is same-model review, not an outside audit, human review or release approval. N1 to N3 below are the report's own item labels, not owner questions.

| Finding | Verdict | Tests that fail with the fix reverted |
| --- | --- | --- |
| [R3-RECON-001](r3-repros/R3-RECON-001.synthetic.repro.md) | closed as written; the report's residual N1 keeps it pending | five tests in `scripts/check-commit-scope.synthetic.test.mjs` at `4bf83d3e` |
| [R3-RECON-002](r3-repros/R3-RECON-002.synthetic.repro.md) | closed; file-only residual N2 | `scripts/check-frontier-boundary.synthetic.test.mjs:160` and `:185` |
| [R3-RECON-003](r3-repros/R3-RECON-003.synthetic.repro.md) | closed | `scripts/capture-tx.synthetic.test.mjs:233` |
| [R3-RECON-004](r3-repros/R3-RECON-004.synthetic.repro.md) | closed | `scripts/capture-tx.synthetic.test.mjs:249` |
| [R3-RECON-005](r3-repros/R3-RECON-005.synthetic.repro.md) | closed; file-only note N3 | `scripts/program-drift.synthetic.test.mjs:327` |
| [R3-RECON-006](r3-repros/R3-RECON-006.synthetic.repro.md) | closed | 10 of 12 in `scripts/recorded-corpus.synthetic.test.mjs`, among them `:139`, `:151` and `:161` |

[R3-FINDINGS.json](R3-FINDINGS.json) now records R3-RECON-002 to 006 as `closed (model review)` at commit `e3099c9d196f42746db8fd0ea431d1b3e4f61211`. Their titles, severities and file lists are not changed.

**Re-checked on `main` at `150f06a6` before recording.** `git diff 4bf83d3e 150f06a6` is empty for each reviewed fix and test file (002 to 006). Those are `scripts/check-frontier-boundary.mjs`, `capture-tx.mjs`, `check-recorded-fixtures.mjs`, `discover-tx.mjs`, `program-drift.mjs`, `recorded-corpus.mjs` and the four synthetic suites above. After `npm run build`, the four suites report 76 passing tests, 0 failing and 3 todo. Reverting each fix again fails the same tests: two for 002, one each for 003, 004 and 005, and 10 of 12 for 006. Each file was restored from `HEAD` after its run. The recording session wrote none of S99, yet its re-run adds no independence beyond the report.

**R3-RECON-001 stays `fixed (pending independent review)`.** The report closes the finding as written but names residual N1. CI runs gate 11 from the pull request's own checkout, so a pull request could rewrite the verifier and its pinned exceptions. `scripts/check-commit-scope.mjs` has also changed since `4bf83d3e`. The row closes when `gate-11d-trusted-verifier` merges, in a new dated note that cites both this report and that merge.

**G8 does not freeze these rows.** Owner decision G8 (8 Dec 2026) freezes the first FIX-STATUS table, pinned as `frozenFix` in `scripts/audit-status.mjs`. This register follows the closure rule in `scripts/r3-audit-status.mjs` instead: an exact 40-hex commit plus a `reviewStatus`. The merged reg-r3-s148-close and r3-close-g11-005-007 closures used that same rule.

**File-only residuals (score below 5).** N2 (2 x 2): the boundary scan does not follow an import URL held in a variable. N3 (1 x 4): drift silently drops mainnet pins it may not read, instead of listing them as not permitted. Neither reopens a finding. Nothing here clears any code for real funds; Bark stays on devnet and localnet.

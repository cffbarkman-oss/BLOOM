# A41 · Owner decisions and retained approvals

Date: 2026-12-06

Gate: G11 (decision record)
Disposition: pass-with-limitations — all 28 answers are recorded. The canonical recon register migration needs a scope grant.
Assumptions-invoked: none

Charlie via T3 supplied 26 numbered answers on 6 December 2026 at 22:26 CET and two earlier affirmative answers on 5 December at 18:32 CET. The [owner register](../frontier/owner/decisions.json) preserves both dates, the answers, rationale, question mappings and outstanding approvals. The [blocking questions](../frontier/BLOCKING-QUESTIONS.md) render from that register. N7 is item 17 and Q04 is item 18. Item 26 preserves interfaces and leaves the specific later initiative in Q17 open.

blocked: scope grant packages/frontier/src/decision.ts (G11 decision record). The strict recon parser requires exactly 26 Q/N rows and date-only answered records. A coordinated schema migration requires a runner grant for this parser.
blocked: scope grant packages/frontier/test/gate.test.ts (G11 decision record). This test deep-compares the entire canonical JSON to 26 unanswered rows with null provenance. Grant this file to migrate that assertion to the authenticated owner record and retain refusal coverage.
blocked: scope grant packages/frontier/test/decision.synthetic.test.ts (G11 decision record). The packaging test also compares the parsed canonical record to an all-unanswered fixture. Grant this file for the matching strict packaging assertion. Until those three changes land together, docs/frontier/decisions.json remains the legacy recon fence input.

The scoped decision IDs in [assumptions.json](../frontier/assumptions.json) bind test, localnet and devnet strategy inputs to specific owner records. Q03 retains a synthetic sheet and Q06 retains unassigned payment roles. The generated assumption register preserves historical IDs for earlier handoffs. Frontier packages, app guards and frontier scripts cite the current IDs. Refusal sites still throw. Tests cover retained approvals and all eight product directions.

The [gate register](../frontier/gates.json) carries the N7 review policy and records the external review state separately from the open gate disposition. G2–G5, G7, G8, G10 and G11 money items are pending external reviewer. Sol’s planned post-rebase review and Astra together can supply at most one reviewer. Closure requires a second independent reviewer from another model family and qualified named humans for fund-moving, authority and recovery boundaries.

| Earlier work | A41 handling |
| --- | --- |
| A07b stopped at the ambiguous sell revert. A07c implemented the scanner verdict and kept the offline integration assertion pending. | The web sell-risk reference panel displays high severity and the scanner’s unattributed wording. The panel test consumes the classifier output. The resolution ledger records the N9 fix pending independent review. S147 owns the separate offline integration assertion. |

The UI evidence is a synthetic test-profile example independent of any selected project. The risk panel preserves unknown sellability for missing data. No new seed, network observation, signer, transaction or qualification evidence. The decision record and review requirements are documentary evidence.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 4220 / 4081 / 139 / 0 | 4222 / 4083 / 139 / 0 |
| System | 82 / 82 / 0 / 0 | 82 / 82 / 0 / 0 |
| Offline end-to-end steps | 19 / 19 / 0 / 0 | 19 / 19 / 0 / 0 |

The baseline comes from the S117 handoff. Two new subtests exercise the refusal APIs and rendered N9 risk panel. The existing guard test now supplies DECISION-Q01-CURVE-R and DECISION-Q08-FRONTIER-PACKAGES in place of ASSUME-Q01-CONFIG-A and ASSUME-Q08-ACID-STORE. Its assertions on refusal, test scope and allowed rehearsal profiles are unchanged. The original workspace seam test caught a widened requireDecision signature. The final implementation resolves the scoped ID to its question at the call site and passes the original declaration digest assertion.

During verification, the secret scanner flagged an intermediate protected-directory SHA-256 for the E2E package. Its remaining test-profile guard references were migrated to the scoped IDs and the protected digest was recomputed. The tree and history scan passed with the existing scanner and allowlist.

Files include the owner and assumption registers, the blocking-question generator, gate and status generators, frontend reference panel, guarded frontier callers, protected-change rows, privacy and review inventories, and the [AUD-044 resolution](../audit/R4-RESOLUTIONS-ASTRA.json). All 28 recorded answer strings were checked against the supplied relay. G11 remains pending external reviewer.

The full pre-commit command exited 0 on Node 22.23.5, including all 73 aggregate checks. The runner owns post-commit verification.

Gates to register after rebase — check the generated blocking questions against the owner register with `node scripts/frontier/blocking-questions.mjs`. The workspace tests run the approval fences and N9 rendering checks. Runner commit: self.

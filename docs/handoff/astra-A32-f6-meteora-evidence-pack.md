# A32 · Meteora recorded instruction evidence

Date: 2026-12-06

Disposition: pass-with-limitations — compared all 711 recorded target instructions. The research brief and independent ABI sign-off are outstanding.
Gate: G7 (binding stays open)
assumptions-invoked: None

| Previous A08b limitation | A32 result |
| --- | --- |
| BR-2026-12-01-016 unavailable for source review | The owner-authorized full text is still absent. The two MIT SDK archive, notice and full IDL checks passed. The brief's licence analysis and potential conflicts with the report remain unreviewed. |
| Independent deployment and layout binding outstanding | S93 reproduced the account reads. A32 adds an offline comparison of later recorded transactions and a signature-by-signature replay checklist for a different reviewer. G7 remains open. |

## Steps and evidence

1. Checked the designated brief path. The source comparison uses the two pinned MIT SDKs and A08b's canonical on-chain IDL projections. The drift monitor fixture exercises a synthetic legacy format.
2. Verified the held S101 manifest byte digests and validated both manifests and all 318 wrapper/fixture pairs. Joined the recorded outer and inner coordinates to the corresponding account lists, counted positions including duplicates, then compared each prefix and count with both declarations for that program.
3. Extended the [F6 IDL comparison](../frontier/F6-METEORA-IDL-DIFF.md) with all 78 IDL names and one undeclared prefix per program. Of 701 DAMM v2 and 10 DBC occurrences, 353 match both declarations, 358 match neither. Seventy named instructions across the two unions were unobserved. The checklist identifies the exact manifests, account triples, RPC encodings, coordinates and reconciliation totals.
4. Production code, planners, guards and tests have no changes. The analysis used recorded third-party finalized devnet data offline, with recorded=true and synthetic=false. Zero qualifying executions. No fresh transaction, funded key, signing, program clone or localnet run. No assumptions or random seeds were needed.

blocked: brief not supplied — supply the owner-authorized BR-2026-12-01-016 at the designated path to compare its licence facts, permitted IDL sources and conflicts.
blocked: G7 ABI binding — a different reviewer must reproduce the recorded transaction comparison and establish deployment-specific dispatch, argument encodings, privileges, account layouts, vault ownership and effects. The checklist specifies the reads and drift conditions.
decision-needed: N5 Who will the owner designate as the human G7 reviewer?

## Verification

The evidence report and this handoff contain aggregate observations. The raw S101 records remain in the restricted temporary hold under the capture's existing admission and retention terms. The assumption-register generator and its output record the offline scope. The handoff index and frontier status are generated.

| Suite | Before (registered / passed / TODO / failed) | After |
| --- | --- | --- |
| Workspace runtime | 3979 / 3845 / 134 / 0 | 3979 / 3845 / 134 / 0 |
| System | 76 / 76 / 0 / 0 | 76 / 76 / 0 / 0 |

Focused checks passed for the two MIT archives, four retained IDL excerpts, 318 held Meteora records and both recorded/synthetic IDL diff tests. Only the recorded data contributed to the instruction tables. The runner owns the commit and post-commit verification.

The full pre-commit verification passed on Node 22.23.5, including install, build, typecheck, workspace and system suites, 19/19 end-to-end steps and the aggregate repository check. A separate offline tally verified all 80 report rows against their manifest-bound records.
